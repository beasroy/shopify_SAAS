/**
 * Shopify expiring offline access tokens.
 *
 * Shopify is retiring permanent offline access tokens:
 *
 *   Jan  1, 2027 - public apps still issuing them are delisted and blocked
 *                  from new installs.
 *   Jan 15, 2027 - merchants see a warning in their admin.
 *   Apr  1, 2027 - the Admin API returns 403 for any non-expiring token.
 *
 * An expiring token is a pair: a short-lived `access_token` plus a
 * `refresh_token` that is good for 90 days. Refreshing returns a NEW refresh
 * token with a new 90-day window, so the pair has to be rotated and persisted
 * on every refresh - holding on to the old refresh token loses the store.
 *
 * Everything that talks to the Admin API should get its token from
 * `getValidShopifyToken(brand)` rather than reading
 * `brand.shopifyAccount.shopifyAccessToken` directly.
 *
 * Concurrency: parallels-api and three PM2 workers all share one Mongo, and
 * their crons overlap. Two processes refreshing the same store at once would
 * leave one of them holding a token that has already been replaced, so every
 * mutation here runs under a per-shop Redis lock and re-reads the brand after
 * taking it.
 */

import axios from 'axios';
import { config } from 'dotenv';
import { connection as redis } from '../config/redis.js';
import Brand from '../models/Brands.js';
import { isUsableToken } from './tokenUtils.js';

config();

// Refresh this far ahead of expiry, so a request never races the deadline.
const REFRESH_SKEW_MS = 5 * 60 * 1000;

// How long a refresh may hold the lock before we assume the holder died.
const LOCK_TTL_SECONDS = 30;
// How long to wait for another process's refresh before giving up.
const LOCK_WAIT_MS = 20 * 1000;
const LOCK_POLL_MS = 250;

const TOKEN_EXCHANGE_GRANT = 'urn:ietf:params:oauth:grant-type:token-exchange';
const OFFLINE_TOKEN_TYPE = 'urn:shopify:params:oauth:token-type:offline-access-token';

/**
 * The refresh token is dead (expired, revoked, already replaced, or the app was
 * uninstalled). Nothing retryable - the merchant has to reauthorise.
 */
export class ShopifyReauthRequired extends Error {
  constructor(shopName, detail) {
    super(`Shopify re-authorisation required for ${shopName}: ${detail}`);
    this.name = 'ShopifyReauthRequired';
    this.shopName = shopName;
  }
}

const clientId = () => process.env.SHOPIFY_CLIENT_ID;
const clientSecret = () => process.env.SHOPIFY_CLIENT_SECRET;

const cleanShop = (shopName) =>
  String(shopName || '').replace(/^https?:\/\//, '').replace(/\/$/, '');

/** Redis lock that waits for the current holder instead of failing immediately. */
async function withShopLock(shopName, fn) {
  const key = `lock:shopify-token:${cleanShop(shopName)}`;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + LOCK_WAIT_MS;

  let held = false;
  while (Date.now() < deadline) {
    const res = await redis.set(key, token, 'EX', LOCK_TTL_SECONDS, 'NX');
    if (res === 'OK') {
      held = true;
      break;
    }
    await new Promise((r) => setTimeout(r, LOCK_POLL_MS));
  }

  // Couldn't get the lock. The holder has almost certainly just written a fresh
  // token, so let the caller re-read rather than refreshing concurrently.
  if (!held) return { acquired: false, result: undefined };

  try {
    return { acquired: true, result: await fn() };
  } finally {
    // Only delete the lock if we still own it - a slow refresh may have let the
    // TTL lapse and another process may now hold it.
    try {
      await redis.eval(
        `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`,
        1,
        key,
        token,
      );
    } catch (err) {
      console.error(`[shopifyTokens] failed to release lock for ${shopName}:`, err.message);
    }
  }
}

/**
 * Shape a Shopify token response into the shopifyAccount fields we persist.
 * Plain keys, for building or assigning a shopifyAccount object (OAuth callbacks).
 *
 * A response with no refresh_token means Shopify issued a legacy permanent
 * token - it is recorded as such rather than silently looking migrated.
 */
export function shopifyTokenFields(data) {
  const now = Date.now();
  const seconds = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

  const expiresIn = seconds(data.expires_in);
  const refreshExpiresIn = seconds(data.refresh_token_expires_in);

  // Every field is written, nulls included: a half-updated set would leave a
  // stale refresh token sitting next to a brand-new access token.
  return {
    shopifyAccessToken: data.access_token,
    shopifyRefreshToken: data.refresh_token || null,
    accessTokenExpiresAt: expiresIn === null ? null : new Date(now + expiresIn * 1000),
    refreshTokenExpiresAt:
      refreshExpiresIn === null ? null : new Date(now + refreshExpiresIn * 1000),
    tokenType: data.refresh_token ? 'expiring' : 'permanent',
    needsReauth: false,
    tokenUpdatedAt: new Date(now),
  };
}

/** Same fields, dotted for a partial $set that leaves the rest of the subdoc alone. */
function toTokenFields(data) {
  return Object.fromEntries(
    Object.entries(shopifyTokenFields(data)).map(([k, v]) => [`shopifyAccount.${k}`, v]),
  );
}

/** Persist with dotted paths - a whole-subdocument $set would drop primaryDomain. */
async function persistTokenFields(brandId, fields, brandDoc) {
  if (!fields || Object.keys(fields).length === 0) return;
  await Brand.updateOne({ _id: brandId }, { $set: fields });

  // Keep the caller's in-memory copy in step, so code that already holds the
  // brand object sees the new token.
  if (brandDoc?.shopifyAccount) {
    for (const [path, value] of Object.entries(fields)) {
      brandDoc.shopifyAccount[path.replace('shopifyAccount.', '')] = value;
    }
  }
}

function isTransient(error) {
  if (!error.response) return true; // network error / timeout
  const status = error.response.status;
  return status === 429 || status >= 500;
}

async function postTokenRequest(shopName, body, { attempts = 3 } = {}) {
  const url = `https://${cleanShop(shopName)}/admin/oauth/access_token`;
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await axios.post(url, body, { timeout: 30000 });
      return response.data;
    } catch (error) {
      lastError = error;
      if (!isTransient(error) || attempt === attempts) throw error;
      await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)));
    }
  }
  throw lastError;
}

/**
 * Exchange a legacy permanent offline token for an expiring pair.
 *
 * Server-to-server: no merchant session needed. On success Shopify permanently
 * invalidates the old token, so the new pair must be stored immediately.
 *
 * Returns the token response, or null if Shopify refused the subject token -
 * which means it was not an offline token issued to this app (typically pasted
 * in by hand from a merchant's own custom app) and only a fresh install fixes it.
 */
async function exchangePermanentToken(shopName, permanentToken) {
  try {
    return await postTokenRequest(shopName, {
      client_id: clientId(),
      client_secret: clientSecret(),
      grant_type: TOKEN_EXCHANGE_GRANT,
      subject_token: permanentToken,
      subject_token_type: OFFLINE_TOKEN_TYPE,
      requested_token_type: OFFLINE_TOKEN_TYPE,
      expiring: 1,
    });
  } catch (error) {
    const code = error.response?.data?.error;
    if (code === 'invalid_subject_token' || code === 'invalid_requested_token_type') {
      console.warn(`[shopifyTokens] ${shopName}: cannot upgrade stored token (${code})`);
      return null;
    }
    throw error;
  }
}

/** Trade the refresh token for a new pair. */
async function refreshToken(shopName, currentRefreshToken) {
  try {
    return await postTokenRequest(shopName, {
      client_id: clientId(),
      client_secret: clientSecret(),
      grant_type: 'refresh_token',
      refresh_token: currentRefreshToken,
    });
  } catch (error) {
    // 401 invalid_request means the refresh token is gone for good.
    if (error.response?.status === 401) {
      throw new ShopifyReauthRequired(
        shopName,
        error.response?.data?.error_description || 'refresh token is no longer active',
      );
    }
    throw error;
  }
}

/**
 * Return a usable Admin API access token for a brand, refreshing or upgrading
 * the stored one when necessary.
 *
 * @param {object} brand  A Brand document (or lean object) with shopifyAccount.
 * @param {object} [opts]
 * @param {boolean} [opts.forceRefresh]  Refresh even if the token looks current.
 *        Use after a 403 that says the token is non-expiring.
 * @returns {Promise<string|null>} the token, or null if the brand has no
 *        Shopify connection at all.
 * @throws {ShopifyReauthRequired} when only a merchant reinstall can fix it.
 */
export async function getValidShopifyToken(brand, { forceRefresh = false } = {}) {
  const account = brand?.shopifyAccount;
  if (!account || !isUsableToken(account.shopifyAccessToken)) return null;

  const shopName = account.shopName;
  if (!shopName) return account.shopifyAccessToken;

  // Shopify refused to upgrade this one before; nothing we can do server-side.
  if (account.tokenType === 'unmigratable') return account.shopifyAccessToken;

  const hasRefreshToken = isUsableToken(account.shopifyRefreshToken);
  const expiresAt = account.accessTokenExpiresAt
    ? new Date(account.accessTokenExpiresAt).getTime()
    : null;
  const expiringSoon = expiresAt !== null && expiresAt - Date.now() <= REFRESH_SKEW_MS;

  // Still a permanent token: fine until April 1 2027, upgrade it now.
  const needsUpgrade = !hasRefreshToken;
  const needsRefresh = hasRefreshToken && (forceRefresh || expiringSoon || expiresAt === null);

  if (!needsUpgrade && !needsRefresh) return account.shopifyAccessToken;

  if (!clientId() || !clientSecret()) {
    console.error('[shopifyTokens] SHOPIFY_CLIENT_ID/SECRET missing; using stored token as-is');
    return account.shopifyAccessToken;
  }

  const { acquired, result } = await withShopLock(shopName, async () => {
    // Another process may have refreshed while we waited for the lock.
    const fresh = await Brand.findById(brand._id).select('shopifyAccount').lean();
    const current = fresh?.shopifyAccount;
    if (!current || !isUsableToken(current.shopifyAccessToken)) return null;

    const currentExpiry = current.accessTokenExpiresAt
      ? new Date(current.accessTokenExpiresAt).getTime()
      : null;
    const stillGood =
      isUsableToken(current.shopifyRefreshToken) &&
      currentExpiry !== null &&
      currentExpiry - Date.now() > REFRESH_SKEW_MS;

    if (stillGood && !forceRefresh) {
      // Someone else refreshed while we waited. Adopt their token, write nothing.
      if (brand?.shopifyAccount) {
        brand.shopifyAccount.shopifyAccessToken = current.shopifyAccessToken;
        brand.shopifyAccount.shopifyRefreshToken = current.shopifyRefreshToken;
        brand.shopifyAccount.accessTokenExpiresAt = current.accessTokenExpiresAt;
        brand.shopifyAccount.refreshTokenExpiresAt = current.refreshTokenExpiresAt;
      }
      return current.shopifyAccessToken;
    }

    let data;
    if (isUsableToken(current.shopifyRefreshToken)) {
      data = await refreshToken(shopName, current.shopifyRefreshToken);
    } else {
      data = await exchangePermanentToken(shopName, current.shopifyAccessToken);
      if (!data) {
        await persistTokenFields(
          brand._id,
          { 'shopifyAccount.tokenType': 'unmigratable' },
          brand,
        );
        return current.shopifyAccessToken;
      }
    }

    await persistTokenFields(brand._id, toTokenFields(data), brand);
    console.log(`[shopifyTokens] ${shopName}: token ${isUsableToken(current.shopifyRefreshToken) ? 'refreshed' : 'upgraded to expiring'}`);
    return data.access_token;
  }).catch(async (error) => {
    if (error instanceof ShopifyReauthRequired) {
      await Brand.updateOne(
        { _id: brand._id },
        { $set: { 'shopifyAccount.needsReauth': true } },
      ).catch(() => {});
    }
    throw error;
  });

  // Lock was busy: whoever held it has just written a new token, so re-read.
  if (!acquired) {
    const fresh = await Brand.findById(brand._id).select('shopifyAccount').lean();
    return fresh?.shopifyAccount?.shopifyAccessToken || account.shopifyAccessToken;
  }

  return result;
}

// --- brand-setup hand-off -------------------------------------------------
//
// The brand-setup OAuth callback has no brand to write to yet: it redirects to
// the frontend with the access token in the query string, and the brand is
// created later when the user submits the form. The refresh token must NOT go
// through the browser, so the full bundle is parked here under the shop domain
// and claimed server-side when the brand is saved.

const PENDING_TTL_SECONDS = 30 * 60;
const pendingKey = (shopName) => `shopify:pending-token:${cleanShop(shopName)}`;

/** Park a freshly issued token bundle for the brand-setup form to claim. */
export async function stashPendingTokens(shopName, data) {
  if (!data?.refresh_token) return; // nothing worth parking
  try {
    await redis.set(
      pendingKey(shopName),
      JSON.stringify(shopifyTokenFields(data)),
      'EX',
      PENDING_TTL_SECONDS,
    );
  } catch (error) {
    console.error(`[shopifyTokens] could not stash tokens for ${shopName}:`, error.message);
  }
}

/**
 * Claim the parked bundle for a shop, if its access token matches the one being
 * saved. Returns the shopifyAccount fields to merge, or null.
 */
export async function claimPendingTokens(shopName, accessToken) {
  if (!shopName || !isUsableToken(accessToken)) return null;
  const key = pendingKey(shopName);
  try {
    const raw = await redis.get(key);
    if (!raw) return null;

    const fields = JSON.parse(raw);
    // Only attach the refresh token to the access token it was issued with.
    if (fields.shopifyAccessToken !== accessToken) return null;

    await redis.del(key);
    // JSON round-trip turns the dates into strings; mongoose casts them back.
    return fields;
  } catch (error) {
    console.error(`[shopifyTokens] could not claim tokens for ${shopName}:`, error.message);
    return null;
  }
}

/**
 * True if an Admin API error is Shopify rejecting a non-expiring token.
 * Match on the phrase, not the whole string - a missing-scope 403 looks similar.
 */
export function isNonExpiringTokenRejection(error) {
  if (error?.response?.status !== 403) return false;
  const body = error.response.data;
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? '');
  return text.includes('Non-expiring access tokens are no longer accepted');
}

/**
 * Run a Shopify call, and if it fails because the token was non-expiring,
 * upgrade the token and run it once more.
 *
 * @param {object} brand
 * @param {(token: string) => Promise<any>} fn  receives the access token
 */
export async function withShopifyToken(brand, fn) {
  const token = await getValidShopifyToken(brand);
  if (!token) throw new Error('Access token is missing or invalid.');

  try {
    return await fn(token);
  } catch (error) {
    if (!isNonExpiringTokenRejection(error)) throw error;
    console.warn(
      `[shopifyTokens] ${brand?.shopifyAccount?.shopName}: non-expiring token rejected, upgrading`,
    );
    const upgraded = await getValidShopifyToken(brand, { forceRefresh: true });
    if (!upgraded) throw error;
    return fn(upgraded);
  }
}
