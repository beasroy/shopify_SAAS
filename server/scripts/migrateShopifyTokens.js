/**
 * Migrate stored Shopify permanent offline tokens to expiring token pairs.
 *
 * Shopify stops accepting non-expiring offline tokens on the Admin API on
 * April 1 2027. New installs already get expiring tokens (see the OAuth
 * callbacks in controller/auth.js), and getValidShopifyToken upgrades a legacy
 * token the first time it is used - this script does the whole estate at once
 * so nothing is left waiting for a brand to happen to be touched.
 *
 * On a successful exchange Shopify PERMANENTLY INVALIDATES the old token, so
 * the new pair is written before moving on. If a write ever fails, re-running
 * the script within 7 days replays the same exchange and returns the same pair.
 *
 * Safe to run repeatedly: brands already on expiring tokens are skipped.
 *
 * Usage:
 *   node scripts/migrateShopifyTokens.js --dry-run    # report only, no writes
 *   node scripts/migrateShopifyTokens.js              # migrate
 *   node scripts/migrateShopifyTokens.js --brand <id> # one brand
 */

import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import Brand from '../models/Brands.js';
import { getValidShopifyToken, ShopifyReauthRequired } from '../utils/shopifyTokens.js';
import { isUsableToken } from '../utils/tokenUtils.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, '..', '.env') });

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const brandFlag = args.indexOf('--brand');
const ONLY_BRAND = brandFlag !== -1 ? args[brandFlag + 1] : null;

// Shopify rate-limits the OAuth endpoint; stay well clear of it.
const DELAY_BETWEEN_SHOPS_MS = 500;

const mask = (t) => (isUsableToken(t) ? `${t.slice(0, 8)}…${t.slice(-4)}` : '(none)');

async function main() {
  if (!process.env.SHOPIFY_CLIENT_ID || !process.env.SHOPIFY_CLIENT_SECRET) {
    console.error('SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET are not set. Aborting.');
    process.exit(1);
  }

  await connectDB();

  const query = {
    'shopifyAccount.shopName': { $exists: true, $ne: null },
    'shopifyAccount.shopifyAccessToken': { $exists: true, $ne: null },
  };
  if (ONLY_BRAND) query._id = new mongoose.Types.ObjectId(ONLY_BRAND);

  const brands = await Brand.find(query).select('name shopifyAccount');

  console.log(`\n${DRY_RUN ? '[DRY RUN] ' : ''}Found ${brands.length} brand(s) with a Shopify token.\n`);

  const summary = {
    migrated: [],
    alreadyExpiring: [],
    unmigratable: [],
    needsReauth: [],
    failed: [],
    skipped: [],
  };

  for (const brand of brands) {
    const account = brand.shopifyAccount;
    const label = `${brand.name} (${account.shopName})`;

    if (!isUsableToken(account.shopifyAccessToken)) {
      summary.skipped.push(`${label} - token field present but unusable`);
      continue;
    }
    if (account.tokenType === 'unmigratable') {
      summary.unmigratable.push(`${label} - previously refused by Shopify`);
      continue;
    }
    if (isUsableToken(account.shopifyRefreshToken)) {
      summary.alreadyExpiring.push(label);
      continue;
    }

    if (DRY_RUN) {
      console.log(`  would migrate  ${label}  token=${mask(account.shopifyAccessToken)}`);
      summary.migrated.push(label);
      continue;
    }

    try {
      process.stdout.write(`  migrating  ${label} … `);
      const before = account.shopifyAccessToken;

      // Does the exchange, persists the pair, and marks the brand unmigratable
      // if Shopify refuses the subject token.
      await getValidShopifyToken(brand);

      const after = await Brand.findById(brand._id).select('shopifyAccount').lean();
      const acct = after?.shopifyAccount;

      if (acct?.tokenType === 'unmigratable') {
        console.log('REFUSED');
        summary.unmigratable.push(`${label} - Shopify would not exchange this token`);
      } else if (isUsableToken(acct?.shopifyRefreshToken) && acct.shopifyAccessToken !== before) {
        const days = acct.refreshTokenExpiresAt
          ? Math.round((new Date(acct.refreshTokenExpiresAt) - Date.now()) / 86400000)
          : '?';
        console.log(`ok  (refresh token good for ${days} days)`);
        summary.migrated.push(label);
      } else {
        console.log('NO CHANGE');
        summary.failed.push(`${label} - exchange returned nothing usable`);
      }
    } catch (error) {
      if (error instanceof ShopifyReauthRequired) {
        console.log('NEEDS REAUTH');
        summary.needsReauth.push(`${label} - ${error.message}`);
      } else {
        const detail = error.response?.data
          ? JSON.stringify(error.response.data)
          : error.message;
        console.log('FAILED');
        summary.failed.push(`${label} - ${detail}`);
      }
    }

    await new Promise((r) => setTimeout(r, DELAY_BETWEEN_SHOPS_MS));
  }

  const line = (title, items) => {
    if (!items.length) return;
    console.log(`\n${title} (${items.length})`);
    for (const i of items) console.log(`  - ${i}`);
  };

  console.log(`\n${'='.repeat(60)}`);
  console.log(DRY_RUN ? 'DRY RUN SUMMARY' : 'MIGRATION SUMMARY');
  console.log('='.repeat(60));
  console.log(`  migrated:         ${summary.migrated.length}`);
  console.log(`  already expiring: ${summary.alreadyExpiring.length}`);
  console.log(`  unmigratable:     ${summary.unmigratable.length}`);
  console.log(`  needs reauth:     ${summary.needsReauth.length}`);
  console.log(`  failed:           ${summary.failed.length}`);
  console.log(`  skipped:          ${summary.skipped.length}`);

  line('Unmigratable - these need a fresh install by the merchant', summary.unmigratable);
  line('Needs reauth - refresh token is dead', summary.needsReauth);
  line('Failed - transient, safe to re-run this script', summary.failed);
  line('Skipped', summary.skipped);

  if (!DRY_RUN && (summary.unmigratable.length || summary.needsReauth.length)) {
    console.log(
      '\nThe "unmigratable" and "needs reauth" brands keep working until April 1 2027\n' +
      'but cannot be fixed server-side - each merchant has to reinstall or reconnect\n' +
      'the app. Re-running this script will not change them.',
    );
  }

  console.log('');
  await mongoose.connection.close();
  process.exit(summary.failed.length ? 1 : 0);
}

main().catch(async (error) => {
  console.error('\nMigration aborted:', error);
  await mongoose.connection.close().catch(() => {});
  process.exit(1);
});
