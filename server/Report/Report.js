import { config } from "dotenv";
import Brand from "../models/Brands.js";
import moment from "moment-timezone";
import axios from "axios";
import logger from "../utils/logger.js";
import { GoogleAdsApi } from "google-ads-api";
import AdMetrics from "../models/AdMetrics.js";
// import {
//   ORDERS_QUERY,

import { 
  ORDERS_QUERY, 

  makeGraphQLRequest,
  convertGraphQLOrderToRESTFormat,
  calculateGrossSalesAndTaxes,
  calculateRefundAmount,
  storeOrderData,
  processOrderForDay
} from './MonthlyReportGraphQL.js';
import Product from '../models/Product.js';
import { SALES_CAMPAIGN_OBJECTIVES } from './metaObjectives.js';
import { getValidShopifyToken } from '../utils/shopifyTokens.js';



config();

export const fetchTotalSales = async (brandId) => {
  try {
    console.log('Fetching yesterday\'s orders using GraphQL...');
    const brand = await Brand.findById(brandId);
    if (!brand) throw new Error('Brand not found.');
    const access_token = await getValidShopifyToken(brand);
    if (!access_token) throw new Error('Access token is missing or invalid.');
    const shopName = brand.shopifyAccount?.shopName;
    if (!shopName) throw new Error('Shop name is missing or invalid.');

    // Ensure shopName doesn't have protocol
    const cleanShopName = shopName.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const apiVersion = '2024-04';

    // Get store timezone and data
    let shopData;
    try {
      const shopResponse = await axios.get(
        `https://${cleanShopName}/admin/api/${apiVersion}/shop.json`,
        {
          headers: {
            'X-Shopify-Access-Token': access_token,
          },
          timeout: 30000,
        }
      );
      shopData = shopResponse.data.shop;
    } catch (error) {
      console.error('Error fetching shop data:', error);
      throw new Error(`Failed to connect to Shopify: ${error.message}`);
    }

    const storeTimezone = shopData.iana_timezone || 'UTC';

    // Calculate yesterday range in store's timezone
    const yesterday = moment.tz(storeTimezone).subtract(1, 'days');
    const startOfYesterday = yesterday.clone().startOf('day');
    const endOfYesterday = yesterday.clone().endOf('day');

    // Prepare sales map for yesterday
    const dateStr = yesterday.format('YYYY-MM-DD');
    // Same accumulator shape processOrderForDay fills for the monthly report,
    // so the daily cron and a monthly re-run produce identical day documents.
    const dailySalesMap = {
      [dateStr]: {
        date: dateStr,
        grossSales: 0,
        totalTaxes: 0,
        discountAmount: 0,
        subtotalPrice: 0,
        totalPrice: 0,
        refundAmount: 0,
        orderCount: 0,
        cancelledOrderCount: 0,
        codOrderCount: 0,
        prepaidOrderCount: 0,
        orders: []
      }
    };

    // Calculate time range ONCE outside the loop to ensure consistency
    // Use exclusive end boundary to prevent overlap: startTime inclusive, endTime exclusive
    const startTime = startOfYesterday.clone().utc().toISOString();
    const endTime = endOfYesterday.clone().add(1, 'day').startOf('day').utc().toISOString();
    const queryString = `created_at:>=${startTime} AND created_at:<${endTime}`;

    console.log(`📅 Fetching orders for ${dateStr} (${storeTimezone}): ${startTime} to ${endTime}`);

    // Fetch orders using GraphQL with pagination
    let hasNextPage = true;
    let cursor = null;
    const seenOrderIds = new Set();
    let pageCount = 0;
    let totalOrdersFetched = 0;

    /**
     * One order-processing path for both the first attempt and the retry. The
     * two used to carry separate copies of the arithmetic, which is how they
     * drifted from the monthly report. Delegating to processOrderForDay means
     * the nightly run and a monthly re-run of the same date agree on every
     * figure, the per-order breakdown included.
     */
    const processEdges = async (edges) => {
      for (const edge of edges) {
        const graphQLOrder = edge.node;
        const orderId = Number.parseInt(graphQLOrder.legacyResourceId, 10);

        if (seenOrderIds.has(orderId)) {
          console.log(`⚠️  Duplicate order detected: ${orderId}. Skipping.`);
          continue;
        }
        seenOrderIds.add(orderId);
        totalOrdersFetched++;

        // processOrderForDay guards test orders too; this keeps the log line.
        if (graphQLOrder.test) {
          console.log(`⏭️  Skipping test order: ${orderId}`);
          continue;
        }

        const order = convertGraphQLOrderToRESTFormat(graphQLOrder);

        // The query is bounded, but an order landing on another date would be
        // dropped by processOrderForDay for want of an accumulator key, so
        // report it rather than lose it silently.
        const orderDate = moment.tz(order.created_at, storeTimezone).format('YYYY-MM-DD');
        if (orderDate !== dateStr) {
          console.log(`⚠️  Order ${orderId} created on ${orderDate} (expected ${dateStr}) - skipping.`);
          continue;
        }

        try {
          await processOrderForDay(order, dailySalesMap, storeTimezone, brandId);
        } catch (error) {
          console.error(`Error processing order ${order.id}:`, error);
        }
      }
    };

    while (hasNextPage) {
      pageCount++;
      const variables = {
        first: 50,
        after: cursor,
        query: queryString, // Use the same query string for all pages
      };

      try {
        const data = await makeGraphQLRequest(cleanShopName, access_token, ORDERS_QUERY, variables);

        if (!data?.orders?.edges || data.orders.edges.length === 0) {
          console.log(`✅ Completed fetching orders. Total pages: ${pageCount}, Total orders: ${totalOrdersFetched}`);
          break;
        }

        await processEdges(data.orders.edges);

        // Check pagination
        hasNextPage = data.orders.pageInfo.hasNextPage;
        cursor = data.orders.pageInfo.endCursor;

        console.log(`📄 Page ${pageCount}: Fetched ${data.orders.edges.length} orders, hasNextPage: ${hasNextPage}`);

        // Rate limiting - wait between requests
        await new Promise((resolve) => setTimeout(resolve, 500));

      } catch (error) {
        console.error(`❌ Error fetching orders via GraphQL (Page ${pageCount}):`, error.message);

        // If we have a cursor and it's not the first page, try to continue with retry logic
        if (cursor && pageCount > 1) {
          console.log(`🔄 Retrying page ${pageCount} with cursor...`);
          await new Promise((resolve) => setTimeout(resolve, 2000)); // Wait longer before retry

          // Retry once before giving up
          try {
            const retryVariables = {
              first: 50,
              after: cursor,
              query: queryString,
            };
            const retryData = await makeGraphQLRequest(cleanShopName, access_token, ORDERS_QUERY, retryVariables);

            if (retryData?.orders?.edges && retryData.orders.edges.length > 0) {
              console.log(`✅ Retry successful for page ${pageCount}`);

              await processEdges(retryData.orders.edges);

              // Update pagination after successful retry
              hasNextPage = retryData.orders.pageInfo.hasNextPage;
              cursor = retryData.orders.pageInfo.endCursor;
              await new Promise((resolve) => setTimeout(resolve, 500));
              continue;
            }
          } catch (retryError) {
            console.error(`❌ Retry also failed for page ${pageCount}:`, retryError.message);
          }
        }

        // If retry failed or it's the first page, throw the error
        throw error;
      }
    }
    console.log(dailySalesMap[dateStr]);
    console.log(`✅ Completed fetching orders for ${dateStr}. Total unique orders processed: ${seenOrderIds.size}, Orders counted: ${dailySalesMap[dateStr].orderCount}`);


    const day = dailySalesMap[dateStr];

    // Total sales: totalPrice - refundAmount, the same expression the monthly
    // report uses, now fed by the same accumulator.
    return [{
      grossSales: day.grossSales,
      totalSales: day.totalPrice - day.refundAmount,
      refundAmount: day.refundAmount,
      orderCount: day.orderCount,
      cancelledOrderCount: day.cancelledOrderCount,
      codOrderCount: day.codOrderCount,
      prepaidOrderCount: day.prepaidOrderCount,
      orders: day.orders,
      date: day.date,
    }];
  } catch (error) {
    console.error('Error in fetchTotalSales:', error);
    throw error;
  }
};

/**
 * Yesterday's Meta figures. Campaign level rather than account level, so the
 * same call yields both the all-campaign total and the Sales-objective subset
 * the dashboard's "Meta: Sales campaigns only" toggle reads. Account-level
 * insights carry no campaign_id, which is why that toggle used to read zero
 * for every day this job wrote.
 *
 * @param {string} dateStr Optional YYYY-MM-DD. Pass the store-timezone date the
 *   Shopify side used, so both halves of the row describe the same day.
 */
export const fetchFBAdReport = async (brandId, dateStr) => {
  try {
    const brand = await Brand.findById(brandId).lean();
    if (!brand) {
      return {
        success: false,
        message: 'Brand not found.',
      };
    }

    const accessToken = brand.fbAccessToken;
    if (!accessToken) {
      return {
        success: false,
        message: 'No Facebook accesstoken found for this brand.',
        data: [],
      };
    }
    const adAccountIds = brand.fbAdAccounts;
    if (!adAccountIds || adAccountIds.length === 0) {
      return {
        success: false,
        message: 'No Facebook Ads accounts found for this brand.',
        data: [],
      };
    }

    const day = dateStr || moment().subtract(1, 'days').format('YYYY-MM-DD');

    // Objective -> is this a "Sales" campaign, as Ads Manager's Objective
    // filter means it. Resolved from the campaign nodes directly, once per id.
    const campaignObjectiveCache = new Map();

    const resolveCampaignObjectives = async (campaignIds) => {
      const unknown = [...new Set(campaignIds)].filter(id => id && !campaignObjectiveCache.has(id));
      if (unknown.length === 0) return;

      for (let i = 0; i < unknown.length; i += 50) {
        const slice = unknown.slice(i, i + 50);
        try {
          const { data } = await axios.get('https://graph.facebook.com/v22.0/', {
            params: { ids: slice.join(','), fields: 'objective', access_token: accessToken }
          });
          for (const id of slice) {
            campaignObjectiveCache.set(id, data?.[id]?.objective ?? null);
          }
        } catch (error) {
          // A failed lookup must not fail the night's run. Unresolved ids are
          // left out of the sales subset rather than guessed into it; the
          // all-campaign totals are unaffected.
          console.warn(`Could not resolve objectives for ${slice.length} campaigns:`, error.response?.data?.error?.message || error.message);
          for (const id of slice) {
            if (!campaignObjectiveCache.has(id)) campaignObjectiveCache.set(id, null);
          }
        }
      }
    };

    // Meta caps a batch at 50 requests.
    const results = [];
    let unresolvedCampaignSpend = 0;

    for (let offset = 0; offset < adAccountIds.length; offset += 50) {
      const slice = adAccountIds.slice(offset, offset + 50);
      const batchRequests = slice.map((accountId) => ({
        method: 'GET',
        relative_url: `${accountId}/insights?level=campaign&fields=campaign_id,spend,action_values&time_range={"since":"${day}","until":"${day}"}&limit=500`,
      }));

      const response = await axios.post(
        `https://graph.facebook.com/v22.0/`,
        { batch: batchRequests },
        {
          headers: { 'Content-Type': 'application/json' },
          params: { access_token: accessToken },
        }
      );

      const parsed = response.data.map((res, index) => {
        const accountId = slice[index];
        if (res.code !== 200) {
          console.error(`Error for account ${accountId} on ${day}:`, res.body);
          return { accountId, rows: [] };
        }
        try {
          const result = JSON.parse(res.body);
          return { accountId, rows: Array.isArray(result.data) ? result.data : [] };
        } catch (parseError) {
          console.error(`Error parsing response for account ${accountId}:`, parseError.message);
          return { accountId, rows: [] };
        }
      });

      await resolveCampaignObjectives(parsed.flatMap(entry => entry.rows.map(row => row.campaign_id)));

      for (const { accountId, rows } of parsed) {
        let spend = 0, revenue = 0, salesSpend = 0, salesRevenue = 0;

        for (const row of rows) {
          const rowSpend = Number.parseFloat(row.spend) || 0;
          const rowRevenue = Number.parseFloat(
            row.action_values?.find(action => action.action_type === 'purchase')?.value
          ) || 0;

          spend += rowSpend;
          revenue += rowRevenue;

          const objective = campaignObjectiveCache.get(row.campaign_id);
          if (objective === null || objective === undefined) {
            unresolvedCampaignSpend += rowSpend;
          } else if (SALES_CAMPAIGN_OBJECTIVES.has(objective)) {
            salesSpend += rowSpend;
            salesRevenue += rowRevenue;
          }
        }

        results.push({
          adAccountId: accountId,
          date: day,
          spend: spend.toFixed(2),
          revenue: revenue.toFixed(2),
          salesSpend: salesSpend.toFixed(2),
          salesRevenue: salesRevenue.toFixed(2),
        });
      }
    }

    if (unresolvedCampaignSpend > 0) {
      console.warn(`${unresolvedCampaignSpend.toFixed(2)} of spend on ${day} is from campaigns whose objective could not be resolved; left out of the sales-campaign totals.`);
    }

    return { success: true, data: results };

  } catch (error) {
    console.error('Error fetching Facebook Ad Account data:', error);
    return {
      success: false,
      message: 'An error occurred while fetching Facebook Ad Account data.',
      error: error.message,
    };
  }
};


const client = new GoogleAdsApi({
  client_id: process.env.GOOGLE_CLIENT_ID,
  client_secret: process.env.GOOGLE_CLIENT_SECRET,
  developer_token: process.env.GOOGLE_AD_DEVELOPER_TOKEN,
});
/**
 * @param {string} dateStr Optional YYYY-MM-DD, so Google covers the same
 *   store-timezone day as the Shopify and Meta halves of the row.
 */
export const getGoogleAdData = async (brandId, dateStr) => {
  try {
    const brand = await Brand.findById(brandId).lean();

    if (!brand) {
      return {
        success: false,
        message: 'Brand not found.',
      };
    }

    const refreshToken = brand.googleAdsRefreshToken;
    if (!refreshToken) {
      return {
        success: false,
        message: 'No Google refreshtoken found for this brand.',
        data: [],
      };
    }

    // Check if brand has Google Ad accounts
    if (!brand.googleAdAccount || brand.googleAdAccount.length === 0) {
      return {
        success: false,
        message: 'No Google Ads accounts found for this brand.',
        data: [],
      };
    }



    const startDate = dateStr || moment().subtract(1, 'days').startOf('day').format('YYYY-MM-DD');
    const endDate = dateStr || moment().subtract(1, 'days').endOf('day').format('YYYY-MM-DD');

    let totalSpendAll = 0;
    let totalConversionsValueAll = 0;
    let accountResults = [];

    // Process each client ID
    for (const adAccount of brand.googleAdAccount) {
      const adAccountId = adAccount.clientId;
      const managerId = adAccount.managerId;

      try {
        const customer = client.Customer({
          customer_id: adAccountId,
          refresh_token: refreshToken,
          login_customer_id: managerId,
        });

        // 1) Fetch total spend for yesterday
        const spendReport = await customer.report({
          entity: "customer",
          attributes: ["customer.descriptive_name"],
          metrics: ["metrics.cost_micros"],
          from_date: startDate,
          to_date: endDate,
        });

        let accountSpend = 0;
        let accountName = "";
        for (const row of spendReport) {
          accountName = row.customer?.descriptive_name || `Account ${adAccountId}`;
          const costMicros = row.metrics.cost_micros || 0;
          const spend = costMicros / 1_000_000;
          accountSpend += spend;
        }

        // 2) Fetch all conversion rows for yesterday and filter purchase in JS
        let accountPurchaseValue = 0;
        try {
          const conversionReport = await customer.report({
            entity: "customer",
            attributes: [
              "customer.descriptive_name",
              "segments.date",
              "segments.conversion_action",
              "segments.conversion_action_category",
              "segments.conversion_action_name",
            ],
            metrics: [
              "metrics.conversions_value",
              "metrics.conversions",
            ],
            from_date: startDate,
            to_date: endDate,
          });

          for (const row of conversionReport) {
            const category = row.segments?.conversion_action_category;
            const name = (row.segments?.conversion_action_name || "").toLowerCase();
            const value = row.metrics?.conversions_value || 0;

            // category 4 = PURCHASE in Google Ads enum
            // also check name includes 'purchase' as a safety net
            const isPurchase =
              category === 4 ||
              category === "PURCHASE" ||
              name.includes("purchase");

            if (isPurchase) {
              accountPurchaseValue += value;
            }
          }
        } catch (convErr) {
          console.warn(
            `Failed to fetch conversion report for ${adAccountId} (${startDate} → ${endDate}). Purchase conversions value will be 0.`,
            convErr?.message || convErr
          );
        }

        const accountRoas = accountSpend > 0 ? (accountPurchaseValue / accountSpend).toFixed(2) : "0";
        const accountSales = accountPurchaseValue || 0;

        // Add this account's data to the total
        totalSpendAll += accountSpend;
        totalConversionsValueAll += accountPurchaseValue;


        // Store individual account data
        accountResults.push({
          accountId: adAccountId,
          accountName,
          googleSpend: accountSpend.toFixed(2),
          googleRoas: accountRoas,
          googleSales: accountSales.toFixed(2),
        });
      } catch (error) {
        console.error(`Error fetching data for account ${adAccountId}:`, error);
        accountResults.push({
          accountId: adAccountId,
          error: error.message || 'Failed to fetch data',
        });
      }
    }

    // Calculate aggregated metrics across all accounts
    const consolidatedRoas = totalSpendAll > 0 ? (totalConversionsValueAll / totalSpendAll).toFixed(2) : "0";
    const consolidatedSales = totalConversionsValueAll || 0;

    const result = {
      // Consolidated results
      googleSpend: totalSpendAll.toFixed(2),
      googleRoas: consolidatedRoas,
      googleSales: consolidatedSales.toFixed(2),
      // Individual account results
      accounts: accountResults,
      // Date range for reference
      dateRange: {
        startDate,
        endDate
      }
    };


    return {
      success: true,
      data: result,
    };
  } catch (e) {
    console.error('Error getting Google Ad data:', e);
    return {
      success: false,
      message: 'An error occurred while fetching Google Ad data.',
    };
  }
};


export const addReportData = async (brandId) => {
  try {
    // Shopify first: it resolves "yesterday" in the STORE's timezone, and that
    // date then drives the ad-platform calls and the row's own date. Previously
    // each half worked out yesterday for itself from the server clock, so a
    // store ahead of or behind the server could have its sales filed against a
    // different day from its spend.
    const salesData = await fetchTotalSales(brandId);

    if (!salesData || salesData.length === 0) {
      throw new Error('No sales data returned from fetchTotalSales');
    }

    const {
      totalSales,
      refundAmount,
      orders = [],
      codOrderCount = 0,
      prepaidOrderCount = 0,
      date: dateStr,
    } = salesData[0];

    const fbDataResult = await fetchFBAdReport(brandId, dateStr);
    const fbData = fbDataResult.data ? fbDataResult.data : [];

    const googleDataResult = await getGoogleAdData(brandId, dateStr);
    const googleData = googleDataResult.data && typeof googleDataResult.data === 'object' && !Array.isArray(googleDataResult.data)
      ? googleDataResult.data
      : { googleSpend: '0', googleRoas: '0', googleSales: '0' };

    // Initialize totals
    let totalMetaSpend = 0;
    let totalMetaRevenue = 0;
    let totalMetaSalesSpend = 0;
    let totalMetaSalesRevenue = 0;

    fbData.forEach(account => {
      if (account && typeof account === 'object') {
        totalMetaSpend += parseFloat(account.spend) || 0;
        totalMetaRevenue += parseFloat(account.revenue) || 0;
        totalMetaSalesSpend += parseFloat(account.salesSpend) || 0;
        totalMetaSalesRevenue += parseFloat(account.salesRevenue) || 0;
      }
    });

    // Calculate metrics
    const metaSpend = parseFloat(totalMetaSpend.toFixed(2));
    const metaRevenue = parseFloat(totalMetaRevenue.toFixed(2));
    const googleSpend = parseFloat(googleData.googleSpend) || 0;
    const googleROAS = parseFloat(googleData.googleRoas) || 0;
    const totalSpend = metaSpend + googleSpend;

    const googleSales = parseFloat(googleData.googleSales) || 0;
    const adSales = metaRevenue + googleSales; // Total sales from ads
    const grossROI = totalSpend > 0 ? adSales / totalSpend : 0;

    const entry = {
      brandId,
      // UTC midnight, as the monthly path stores it. This used to be
      // moment().subtract(1, 'days').toDate(), a timestamp with a time of day,
      // which never matched the unique index on { brandId, date } against a
      // monthly re-run of the same date — so the day ended up stored twice.
      date: new Date(dateStr),
      metaSpend,
      metaRevenue,
      metaSalesSpend: parseFloat(totalMetaSalesSpend.toFixed(2)),
      metaSalesRevenue: parseFloat(totalMetaSalesRevenue.toFixed(2)),
      googleSpend,
      googleROAS,
      googleSales,
      totalSales,
      refundAmount,
      orders: Array.isArray(orders) ? orders : [],
      codOrderCount: Number.parseInt(codOrderCount, 10) || 0,
      prepaidOrderCount: Number.parseInt(prepaidOrderCount, 10) || 0,
      totalSpend: totalSpend.toFixed(2),
      grossROI: grossROI.toFixed(2),
    };

    // Upsert rather than insert: a re-run of the night's job now corrects the
    // day in place instead of failing on the unique index.
    const metricsEntry = await AdMetrics.findOneAndUpdate(
      { brandId, date: entry.date },
      { $set: entry },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    console.log(`Metrics entry saved for ${dateStr}: ${entry.orders.length} orders recorded`);

    return {
      success: true,
      message: 'Metrics saved successfully.',
      data: metricsEntry,
    };
  } catch (error) {
    console.error('Error calculating and saving metrics:', error);
    return {
      success: false,
      message: 'An error occurred while calculating and saving metrics.',
      error: error.message,
    };
  }
};



export const calculateMetricsForAllBrands = async () => {
  try {
    const brands = await Brand.find({});
    logger.info(`Found ${brands.length} brands for metrics calculation.`);

    const metricsPromises = brands.map(async (brand) => {
      const brandIdString = brand._id.toString();
      logger.info(`\n=== Processing brand: ${brandIdString} ===`);

      try {
        const result = await addReportData(brandIdString);

        if (result.success) {
          logger.info(`Successfully processed brand ${brandIdString}`);
          return {
            brandId: brandIdString,
            status: 'success',
            message: result.message
          };
        } else {
          logger.warn(`Failed to process brand ${brandIdString}: ${result.message}`);
          return {
            brandId: brandIdString,
            status: 'failed',
            error: result.message
          };
        }

      } catch (error) {
        logger.error(`Error processing brand ${brandIdString}: ${error.message}`);
        return {
          brandId: brandIdString,
          status: 'error',
          error: error.message
        };
      }
    });



    const settledResults = await Promise.allSettled(metricsPromises);

    const summary = settledResults.reduce((acc, result) => {
      if (result.status === 'fulfilled') {
        const value = result.value;
        acc[value.status] = (acc[value.status] || 0) + 1;
      } else {
        acc.rejected = (acc.rejected || 0) + 1;
      }
      return acc;
    }, {});

    logger.info("Metrics calculation summary:", summary);

    return {
      success: true,
      summary,
      details: settledResults
    };


  } catch (error) {
    logger.error('Error processing metrics for all brands:', error);
    return {
      success: false,
      error: error.message
    };
  }
};




async function fetchShopifyProducts(shopName, accessToken) {
  console.log(`Fetching Shopify products for==> ${shopName}`);
  const url = `https://${shopName}/admin/api/2024-01/graphql.json`;

  //  Calculate Date Range
  const now = new Date();

  // Yesterday (End Date) - Setting to end of day yesterday
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  yesterday.setHours(23, 59, 59, 999);

  // 3 Years / 36 months Ago (Start Date)
  const threeYearsAgo = new Date(now);
  threeYearsAgo.setMonth(now.getMonth() - 36);
  threeYearsAgo.setHours(0, 0, 0, 0);

  // Convert to ISO strings for Shopify
  const startDate = threeYearsAgo.toISOString();
  const endDate = yesterday.toISOString();
  // const { startDate, endDate } = getYesterdayRangeUTC();

  let products = [];
  let hasNextPage = true;
  let cursor = null;

  while (hasNextPage) {
    try {
      const response = await axios.post(
        url,
        {
          query: `
          query getProducts($cursor: String, $queryString: String!) {
            products(first: 100, after: $cursor, query: $queryString) {
              pageInfo {
                hasNextPage
                endCursor
              }
              edges {
                node {
                  id
                  createdAt
                  collections(first: 50) {
                    edges {
                      node {
                        id
                      }
                    }
                  }
                }
              }
            }
          }
        `,
          variables: {
            cursor,
            queryString: `created_at:>='${startDate}' created_at:<='${endDate}'`
          }
        },
        {
          headers: {
            'X-Shopify-Access-Token': accessToken,
            'Content-Type': 'application/json'
          }
        }
      );

      // if (response.data.errors) {
      //   console.error('GraphQL Errors:', response.data.errors);
      //   throw new Error(response.data.errors.map(e => e.message).join(', '));
      // }

      if (response.data.errors?.length) {
        console.warn('GraphQL Errors:', response.data.errors);
      }

      const data = response.data.data.products;

      products.push(...data.edges.map(e => e.node));

      hasNextPage = data.pageInfo.hasNextPage;
      cursor = data.pageInfo.endCursor;
      console.log(`Fetched ${products.length} products so far...`);

    } catch (error) {
      console.error('Error fetching Shopify products:', error);

      throw error;
    }
  }

  return products;
}

export async function syncAllBrandProducts() {
  const brands = await Brand.find({
    'shopifyAccount.shopName': { $exists: true },
    'shopifyAccount.shopifyAccessToken': { $exists: true }
  });

  for (const brand of brands) {
    try {
      const accessToken = await getValidShopifyToken(brand);
      if (!accessToken) {
        console.warn(`Skipping ${brand.name}: no usable Shopify token`);
        continue;
      }

      const products = await fetchShopifyProducts(
        brand.shopifyAccount.shopName,
        accessToken
      );

      const bulkOps = [];

      for (const product of products) {
        const productId = product.id.split('/').pop();

        // for (const col of product.collections.edges) {
        // Extractinf aLL collection IDs into an array
        const allCollectionIds = product.collections?.edges?.map(col =>
          col.node.id.split('/').pop()
        ) || [];

        bulkOps.push({
          updateOne: {
            filter: {
              brandId: brand._id,
              productId
            },
            update: {
              $setOnInsert: {
                brandId: brand._id,
                productId,
                createdAt: new Date(product.createdAt)
              },
              $set: {
                collectionIds: allCollectionIds
              },
            },
            upsert: true
          }
        });
        // }

        // Write in batches of 1000 to avoid memory issues
        if (bulkOps.length >= 1000) {
          await Product.bulkWrite(bulkOps, { ordered: false });
          bulkOps.length = 0;
        }
      }


      // Write any remaining operations
      if (bulkOps.length > 0) {
        await Product.bulkWrite(bulkOps, { ordered: false });
      }


      console.log(` Sync complete for ${brand.name} - ${products.length} products processed`);
    } catch (err) {
      console.error(`sync failed for ${brand.name}`, err.message);
    }
  }
  console.log('All brands products synced successfully');
}




// export const PRODUCTS_QUERY = `
// query Products($first: Int!, $after: String) {
//   products(first: $first, after: $after) {
//     pageInfo {
//       hasNextPage
//       endCursor
//     }
//     edges {
//       node {
//         id
//         legacyResourceId
//         title
//         handle
//         descriptionHtml
//         vendor
//         productType
//         tags
//         status
//         publishedAt
//         createdAt
//         updatedAt

//         seo {
//           title
//           description
//         }

//         featuredImage {
//           url
//           altText
//         }

//         images(first: 20) {
//           edges {
//             node {
//               url
//               altText
//             }
//           }
//         }

//         variants(first: 100) {
//           edges {
//             node {
//               id
//               legacyResourceId
//               title
//               price
//               compareAtPrice
//               sku
//               barcode
//               inventoryQuantity
//               weight
//               weightUnit
//               position
//             }
//           }
//         }
//       }
//     }
//   }
// }
// `;

// export const makeShopifyGraphQLRequest = async (
//   shop,
//   accessToken,
//   query,
//   variables
// ) => {
//   const response = await axios.post(
//     `https://${shop}/admin/api/2024-04/graphql.json`,
//     { query, variables },
//     {
//       headers: {
//         "X-Shopify-Access-Token": accessToken,
//         "Content-Type": "application/json",
//       },
//       timeout: 30000,
//     }
//   );

//   if (response.data.errors) {
//     throw new Error(JSON.stringify(response.data.errors));
//   }

//   return response.data.data;
// };


// export const syncBrandProductsGraphQL = async (brandId) => {
//   try {
//     const brand = await Brand.findById(brandId).lean();
//     if (!brand) throw new Error("Brand not found");

//     const { shopName, shopifyAccessToken } = brand.shopifyAccount || {};
//     if (!shopName || !shopifyAccessToken) {
//       throw new Error("Missing Shopify credentials");
//     }

//     const shop = shopName.replace(/^https?:\/\//, "").replace(/\/$/, "");

//     let hasNextPage = true;
//     let cursor = null;
//     let totalSynced = 0;

//     while (hasNextPage) {
//       const data = await makeShopifyGraphQLRequest(
//         shop,
//         shopifyAccessToken,
//         PRODUCTS_QUERY,
//         {
//           first: 50,
//           after: cursor,
//         }
//       );

//       const products = data.products.edges;

//       for (const { node: p } of products) {
//         const variants = p.variants.edges.map(({ node: v }) => ({
//           shopifyVariantId: String(v.legacyResourceId),
//           title: v.title,
//           price: Number(v.price),
//           compareAtPrice: Number(v.compareAtPrice) || null,
//           sku: v.sku,
//           barcode: v.barcode,
//           inventoryQuantity: v.inventoryQuantity,
//           weight: v.weight,
//           weightUnit: v.weightUnit,
//           position: v.position,
//         }));

//         const prices = variants.map(v => v.price).filter(Boolean);
//         const comparePrices = variants.map(v => v.compareAtPrice).filter(Boolean);

//         await Product.updateOne(
//           {
//             brandId,
//             shopifyProductId: String(p.legacyResourceId),
//           },
//           {
//             $set: {
//               brandId,
//               shopifyProductId: String(p.legacyResourceId),
//               title: p.title,
//               handle: p.handle,
//               descriptionHtml: p.descriptionHtml,
//               vendor: p.vendor,
//               productType: p.productType,
//               tags: p.tags,
//               status: p.status,

//               images: p.images.edges.map(({ node: img }) => ({
//                 src: img.url,
//                 altText: img.altText,
//               })),

//               featuredImage: p.featuredImage?.url || null,
//               variants,

//               price: prices.length ? Math.min(...prices) : null,
//               compareAtPrice: comparePrices.length ? Math.max(...comparePrices) : null,

//               seo: {
//                 title: p.seo?.title || p.title,
//                 description: p.seo?.description || "",
//               },

//               publishedAt: p.publishedAt ? new Date(p.publishedAt) : null,
//               shopifyCreatedAt: new Date(p.createdAt),
//               shopifyUpdatedAt: new Date(p.updatedAt),
//               lastSyncedAt: new Date(),
//             },
//           },
//           { upsert: true }
//         );

//         totalSynced++;
//       }

//       hasNextPage = data.products.pageInfo.hasNextPage;
//       cursor = data.products.pageInfo.endCursor;

//       // Shopify GraphQL cost throttling safety
//       await new Promise(res => setTimeout(res, 300));
//     }

//     return {
//       success: true,
//       totalSynced,
//     };
//   } catch (error) {
//     console.error("GraphQL product sync failed:", error);
//     return {
//       success: false,
//       error: error.message,
//     };
//   }
// };


// export const syncProductsForAllBrandsGraphQL = async () => {
//   const brands = await Brand.find({});
//   const jobs = brands.map(b =>
//     syncBrandProductsGraphQL(b._id.toString())
//   );
//   return Promise.allSettled(jobs);
// };


// export const syncAllBrandsProducts = async () => {
//   try {
//     // 1. Fetch all brands that have shopify credentials
//     const brands = await Brand.find({
//       'shopifyAccount.shopifyAccessToken': { $exists: true, $ne: '' }
//     });

//     logger.info(`Starting product sync for ${brands.length} brands.`);

//     // 2. Map brands to sync promises
//     const syncPromises = brands.map(async (brand) => {
//       const brandId = brand._id.toString();
//       logger.info(`Syncing products for brand: ${brand.name} (${brandId})`);

//       try {
//         const result = await syncShopifyProducts(brandId);
//         return {
//           brandId,
//           brandName: brand.name,
//           status: 'success',
//           message: result.message
//         };
//       } catch (error) {
//         logger.error(`Failed sync for ${brand.name}: ${error.message}`);
//         return {
//           brandId,
//           brandName: brand.name,
//           status: 'failed',
//           error: error.message
//         };
//       }
//     });

//     // 3. Execute all and summarize
//     const settledResults = await Promise.allSettled(syncPromises);

//     const summary = settledResults.reduce((acc, result) => {
//       if (result.status === 'fulfilled') {
//         const val = result.value;
//         acc[val.status] = (acc[val.status] || 0) + 1;
//       } else {
//         acc.error = (acc.error || 0) + 1;
//       }
//       return acc;
//     }, { success: 0, failed: 0, error: 0 });

//     logger.info("Product Sync Summary:", summary);

//     return {
//       success: true,
//       summary,
//       details: settledResults.map(r => r.status === 'fulfilled' ? r.value : r.reason)
//     };

//   } catch (error) {
//     logger.error('Critical error in global product sync:', error);
//     return { success: false, error: error.message };
//   }
// };




