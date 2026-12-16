
import { getValidShopifyToken } from '../utils/shopifyTokens.js';
import Shopify from 'shopify-api-node'
import Brand from '../models/Brands.js';
import AdMetrics from '../models/AdMetrics.js';
import Customer from '../models/Customer.js';
import moment from 'moment-timezone';
import axios from 'axios';
import XLSX from 'xlsx';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  ORDERS_QUERY,
  makeGraphQLRequest,
  convertGraphQLOrderToRESTFormat,
  calculateRefundAmount,
  calculateGrossSalesAndTaxes,
  getRefundAmountFromGraphQL,
} from '../Report/MonthlyReportGraphQL.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const calculateMonthlyAOV = async (brandId, startDate, endDate) => {
  try {
    if (!brandId || !startDate || !endDate) {
      throw new Error('Missing required parameters: brandId, startDate, and endDate are required');
    }

    // Validate date formats
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(startDate) || !dateRegex.test(endDate)) {
      throw new Error('Invalid date format. Please use YYYY-MM-DD format');
    }

    console.log(`Calculating Monthly AOV (Fast) for brand ${brandId} from ${startDate} to ${endDate}`);

    // Get brand to access Shopify credentials
    const brand = await Brand.findById(brandId);
    if (!brand) {
      throw new Error('Brand not found.');
    }

    const access_token = await getValidShopifyToken(brand);
    if (!access_token) {
      throw new Error('Access token is missing or invalid.');
    }

    const shopName = brand.shopifyAccount?.shopName;
    if (!shopName) {
      throw new Error('Shop name is missing or invalid.');
    }

    const shopify = new Shopify({
      shopName: shopName,
      accessToken: access_token,
      apiVersion: '2024-04'
    });

    // Get store timezone
    let shopData;
    try {
      shopData = await shopify.shop.get();
    } catch (shopError) {
      if (shopError.statusCode === 404) {
        const shopifyFallback = new Shopify({
          shopName: shopName,
          accessToken: access_token,
          apiVersion: '2024-01'
        });
        shopData = await shopifyFallback.shop.get();
      } else {
        throw shopError;
      }
    }

    const storeTimezone = shopData.iana_timezone || 'UTC';

    // Convert dates to moment objects
    const startMoment = moment.tz(startDate, storeTimezone).startOf('day');
    const endMoment = moment.tz(endDate, storeTimezone).endOf('day');

    // Get today's date in store timezone
    const today = moment.tz(storeTimezone).startOf('day');
    const yesterday = today.clone().subtract(1, 'day').endOf('day');

    // Determine date range for AdMetrics (up to yesterday)
    const adMetricsEndDate = moment.min(yesterday, endMoment);

    // Fetch AdMetrics data for revenue (up to yesterday - already calculated and cached)
    const adMetrics = await AdMetrics.find({
      brandId,
      date: {
        $gte: startMoment.toDate(),
        $lte: adMetricsEndDate.toDate()
      }
    }).sort({ date: 1 });

    // Check if we need to fetch today's data from Shopify
    const needsTodayData = endMoment.isSameOrAfter(today);

    // Fetch order counts, today's sales, and item counts from Shopify
    const orderCountsByMonth = new Map();
    const todaySalesByMonth = new Map(); // For today's revenue if needed
    const totalItemsByMonth = new Map(); // Total items ordered per month
    let currentDate = startMoment.clone();

    // Process in chunks to avoid API limits
    const CHUNK_SIZE_DAYS = 30;

    while (currentDate.isSameOrBefore(endMoment)) {
      const chunkEnd = moment.min(currentDate.clone().add(CHUNK_SIZE_DAYS - 1, 'days'), endMoment);
      const startTime = currentDate.clone().startOf('day').tz(storeTimezone).utc().format();
      const endTime = chunkEnd.clone().endOf('day').tz(storeTimezone).utc().format();

      try {
        // Fetch orders with minimal fields - count and get today's sales
        let pageInfo = null;

        do {
          const params = {
            limit: 250,
            // Fetch line_items for item count calculation, and total_price/refunds for today's sales
            fields: needsTodayData && currentDate.isSameOrAfter(today, 'day')
              ? 'id,created_at,test,total_price,refunds,line_items'
              : 'id,created_at,test,line_items', // Include line_items for item counting
            status: 'any'
          };

          if (pageInfo) {
            params.page_info = pageInfo;
          } else {
            params.created_at_min = startTime;
            params.created_at_max = endTime;
          }

          const orders = await shopify.order.list(params);

          if (!orders || orders.length === 0) break;

          // Process orders
          for (const order of orders) {
            if (!order.test) {
              const orderDate = moment.tz(order.created_at, storeTimezone);
              const monthKey = orderDate.format('YYYY-MM');

              // Count orders
              if (!orderCountsByMonth.has(monthKey)) {
                orderCountsByMonth.set(monthKey, 0);
              }
              orderCountsByMonth.set(monthKey, orderCountsByMonth.get(monthKey) + 1);

              // Calculate total items in this order
              let orderItems = 0;
              if (order.line_items && Array.isArray(order.line_items)) {
                orderItems = order.line_items.reduce((sum, item) => {
                  return sum + Number(item.quantity || 0);
                }, 0);
              }

              // Add to total items count for the month
              if (!totalItemsByMonth.has(monthKey)) {
                totalItemsByMonth.set(monthKey, 0);
              }
              totalItemsByMonth.set(monthKey, totalItemsByMonth.get(monthKey) + orderItems);

              // Calculate today's sales if needed
              if (needsTodayData && orderDate.isSameOrAfter(today, 'day')) {
                let orderTotal = Number(order.total_price || 0);

                // Subtract refunds if any
                if (order.refunds && Array.isArray(order.refunds) && order.refunds.length > 0) {
                  let refundAmount = 0;
                  for (const refund of order.refunds) {
                    if (refund.refund_line_items) {
                      refundAmount += refund.refund_line_items.reduce((sum, item) => {
                        return sum + Number(item.subtotal || 0) + Number(item.total_tax || 0);
                      }, 0);
                    }
                    if (refund.order_adjustments) {
                      refundAmount -= refund.order_adjustments.reduce((sum, adj) => {
                        return sum + Number(adj.amount || 0);
                      }, 0);
                    }
                  }
                  orderTotal -= refundAmount;
                }

                if (!todaySalesByMonth.has(monthKey)) {
                  todaySalesByMonth.set(monthKey, 0);
                }
                todaySalesByMonth.set(monthKey, todaySalesByMonth.get(monthKey) + orderTotal);
              }
            }
          }

          // Parse pagination
          const linkHeader = orders.headers?.link;
          if (linkHeader) {
            const match = linkHeader.match(/<[^>]*page_info=([^&>]*)[^>]*>; rel="next"/);
            pageInfo = match ? match[1] : null;
          } else {
            pageInfo = null;
          }

          await new Promise(resolve => setTimeout(resolve, 300)); // Rate limiting
        } while (pageInfo);

      } catch (error) {
        console.error(`Error fetching order data for chunk ${startTime} to ${endTime}:`, error.message);
        // Continue with next chunk
      }

      currentDate = chunkEnd.clone().add(1, 'day');
      await new Promise(resolve => setTimeout(resolve, 500)); // Rate limiting between chunks
    }

    // Group AdMetrics by month and aggregate revenue (up to yesterday)
    const monthlyData = new Map();

    adMetrics.forEach(metric => {
      const metricDate = moment.tz(metric.date, storeTimezone);
      const monthKey = metricDate.format('YYYY-MM');

      if (!monthlyData.has(monthKey)) {
        monthlyData.set(monthKey, {
          month: monthKey,
          totalRevenue: 0,
          orderCount: 0,
          totalItems: 0
        });
      }

      const monthData = monthlyData.get(monthKey);
      // totalSales already has refunds deducted in AdMetrics
      monthData.totalRevenue += Number(metric.totalSales) || 0;
    });

    // Add today's sales data if needed (from Shopify)
    todaySalesByMonth.forEach((revenue, monthKey) => {
      if (!monthlyData.has(monthKey)) {
        monthlyData.set(monthKey, {
          month: monthKey,
          totalRevenue: 0,
          orderCount: 0,
          totalItems: 0
        });
      }
      monthlyData.get(monthKey).totalRevenue += revenue;
    });

    // Add order counts and total items from Shopify (includes today)
    orderCountsByMonth.forEach((count, monthKey) => {
      if (!monthlyData.has(monthKey)) {
        monthlyData.set(monthKey, {
          month: monthKey,
          totalRevenue: 0,
          orderCount: 0,
          totalItems: 0
        });
      }
      monthlyData.get(monthKey).orderCount = count;
    });

    // Add total items count from Shopify
    totalItemsByMonth.forEach((items, monthKey) => {
      if (!monthlyData.has(monthKey)) {
        monthlyData.set(monthKey, {
          month: monthKey,
          totalRevenue: 0,
          orderCount: 0,
          totalItems: 0
        });
      }
      monthlyData.get(monthKey).totalItems = items;
    });

    // Calculate AOV and Average Items Per Order for each month and format response
    const monthlyAOV = Array.from(monthlyData.entries())
      .map(([monthKey, monthData]) => {
        const { totalRevenue, orderCount, totalItems } = monthData;

        // Calculate AOV: Total Revenue ÷ Number of Orders
        const aov = orderCount > 0 ? totalRevenue / orderCount : 0;

        // Calculate Average Items Per Order: Total Items ÷ Number of Orders
        const averageItemsPerOrder = orderCount > 0 ? totalItems / orderCount : 0;

        return {
          month: monthKey,
          monthName: moment(monthKey + '-01').format('MMM-YYYY'),
          totalRevenue: Number(totalRevenue.toFixed(2)),
          orderCount: orderCount,
          totalItems: totalItems,
          aov: Math.round(aov),
          averageItemsPerOrder: Math.round(averageItemsPerOrder)
        };
      })
      .sort((a, b) => a.month.localeCompare(b.month));

    console.log(`✅ Calculated Monthly AOV (Fast) for ${monthlyAOV.length} month(s)`);

    return monthlyAOV;

  } catch (error) {
    console.error('❌ Error calculating Monthly AOV (Fast):', {
      error: error.message,
      stack: error.stack,
      brandId: brandId,
      startDate: startDate,
      endDate: endDate
    });
    throw new Error(`Failed to calculate Monthly AOV: ${error.message}`);
  }
};

export const getAov = async (req, res) => {
  try {
    const { brandId } = req.params;
    const { startDate, endDate } = req.body;

    const aov = await calculateMonthlyAOV(brandId, startDate, endDate);
    res.status(200).json({ success: true, data: aov });
  } catch (error) {
    console.error('Error fetching AOV:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

export const getMonthlyPaymentOrders = async (req, res) => {
  try {
    const { brandId } = req.params;
    const { startDate, endDate } = req.body;

    if (!brandId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        error: 'Missing required parameters: brandId, startDate, and endDate are required'
      });
    }

    // Validate date formats
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(startDate) || !dateRegex.test(endDate)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid date format. Please use YYYY-MM-DD format'
      });
    }

    console.log(`📊 Fetching monthly payment orders for brand ${brandId} from ${startDate} to ${endDate}`);

    // Get brand to access Shopify credentials
    const brand = await Brand.findById(brandId);
    if (!brand) {
      return res.status(404).json({ success: false, error: 'Brand not found' });
    }

    const access_token = await getValidShopifyToken(brand);
    if (!access_token) {
      return res.status(400).json({ success: false, error: 'Access token is missing or invalid' });
    }

    const shopName = brand.shopifyAccount?.shopName;
    if (!shopName) {
      return res.status(400).json({ success: false, error: 'Shop name is missing or invalid' });
    }

    // Get store timezone
    const cleanShopName = shopName.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const apiVersion = '2024-04';

    let shopData;
    try {
      const shopResponse = await axios.get(
        `https://${cleanShopName}/admin/api/${apiVersion}/shop.json`,
        {
          headers: { 'X-Shopify-Access-Token': access_token },
          timeout: 30000,
        }
      );
      shopData = shopResponse.data.shop;
    } catch (error) {
      return res.status(500).json({
        success: false,
        error: `Failed to fetch shop data: ${error.message}`
      });
    }

    const storeTimezone = shopData.iana_timezone || 'UTC';

    // Convert dates to moment objects
    const startMoment = moment.tz(startDate, storeTimezone).startOf('day');
    const endMoment = moment.tz(endDate, storeTimezone).endOf('day');

    // Get today's date in store timezone
    const today = moment.tz(storeTimezone).startOf('day');
    const yesterday = today.clone().subtract(1, 'day').endOf('day');

    // Determine date range for AdMetrics (up to yesterday)
    const adMetricsEndDate = moment.min(yesterday, endMoment);

    // Fetch AdMetrics data for COD/prepaid counts (up to yesterday)
    const adMetrics = await AdMetrics.find({
      brandId,
      date: {
        $gte: startMoment.toDate(),
        $lte: adMetricsEndDate.toDate()
      }
    }).sort({ date: 1 });

    // Group AdMetrics by month and aggregate COD/prepaid counts
    const monthlyData = new Map();

    adMetrics.forEach(metric => {
      const metricDate = moment.tz(metric.date, storeTimezone);
      const monthKey = metricDate.format('YYYY-MM');

      if (!monthlyData.has(monthKey)) {
        monthlyData.set(monthKey, {
          month: monthKey,
          codOrderCount: 0,
          prepaidOrderCount: 0
        });
      }

      const monthData = monthlyData.get(monthKey);
      monthData.codOrderCount += Number(metric.codOrderCount) || 0;
      monthData.prepaidOrderCount += Number(metric.prepaidOrderCount) || 0;
    });

    // Fetch today's payment gateway data using GraphQL if needed
    const needsTodayData = endMoment.isSameOrAfter(today);

    if (needsTodayData) {
      console.log('🔄 Fetching today\'s payment gateway data using GraphQL...');
      try {
        const startTimeISO = today.clone().startOf('day').utc().toISOString();
        const endTimeISO = endMoment.clone().add(1, 'day').startOf('day').utc().toISOString();

        // Use a simplified GraphQL query just for payment gateways
        const PAYMENT_GATEWAY_QUERY = `
          query getOrders($first: Int!, $after: String, $query: String!) {
            orders(first: $first, after: $after, query: $query) {
              pageInfo {
                hasNextPage
                endCursor
              }
              edges {
                node {
                  id
                  legacyResourceId
                  createdAt
                  test
                  cancelledAt
                  paymentGatewayNames
                }
              }
            }
          }
        `;

        let hasNextPage = true;
        let cursor = null;
        const queryString = `created_at:>=${startTimeISO} AND created_at:<${endTimeISO}`;

        while (hasNextPage) {
          const variables = {
            first: 50,
            after: cursor,
            query: queryString,
          };

          const data = await makeGraphQLRequest(cleanShopName, access_token, PAYMENT_GATEWAY_QUERY, variables);

          if (!data?.orders?.edges || data.orders.edges.length === 0) {
            break;
          }

          // Process orders for payment gateway tracking
          for (const edge of data.orders.edges) {
            const order = edge.node;

            // Skip test orders
            if (order.test) {
              continue;
            }

            const orderDate = moment.tz(order.createdAt, storeTimezone);
            const monthKey = orderDate.format('YYYY-MM');

            // Skip cancelled orders for COD/prepaid count
            if (order.cancelledAt) {
              continue;
            }

            // Track COD and prepaid orders
            const paymentGateways = order.paymentGatewayNames || [];
            const isCOD = paymentGateways.some(gateway =>
              gateway && (gateway.toLowerCase().includes('cod') ||
                gateway.toLowerCase().includes('cash_on_delivery'))
              || gateway.toLowerCase().includes('cash on delivery'))
              ;
            const isPrepaid = !isCOD && paymentGateways.length > 0;

            if (!monthlyData.has(monthKey)) {
              monthlyData.set(monthKey, {
                month: monthKey,
                codOrderCount: 0,
                prepaidOrderCount: 0
              });
            }

            if (isCOD) {
              monthlyData.get(monthKey).codOrderCount += 1;
            } else if (isPrepaid) {
              monthlyData.get(monthKey).prepaidOrderCount += 1;
            }
          }

          hasNextPage = data.orders.pageInfo.hasNextPage;
          cursor = data.orders.pageInfo.endCursor;
          await new Promise(resolve => setTimeout(resolve, 500)); // Rate limiting
        }

        console.log('✅ Payment gateway data fetched successfully');
      } catch (error) {
        console.error('⚠️ Error fetching payment gateway data:', error.message);
        // Continue with historical data from AdMetrics
      }
    }

    // Format response
    const monthlyPaymentOrders = Array.from(monthlyData.entries())
      .map(([monthKey, monthData]) => ({
        month: monthKey,
        monthName: moment(monthKey + '-01').format('MMM-YYYY'),
        codOrderCount: monthData.codOrderCount,
        prepaidOrderCount: monthData.prepaidOrderCount,
        totalOrderCount: monthData.codOrderCount + monthData.prepaidOrderCount
      }))
      .sort((a, b) => a.month.localeCompare(b.month));

    console.log(`✅ Fetched payment orders for ${monthlyPaymentOrders.length} month(s)`);

    res.status(200).json({
      success: true,
      data: monthlyPaymentOrders
    });

  } catch (error) {
    console.error('❌ Error fetching monthly payment orders:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
};

// Get total revenue for D2C calculator
export const getTotalRevenue = async (req, res) => {
  try {
    const { brandId } = req.params;
    const { startDate, endDate } = req.body;

    if (!brandId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        error: 'Missing required parameters: brandId, startDate, and endDate are required'
      });
    }

    // Validate date formats
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(startDate) || !dateRegex.test(endDate)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid date format. Please use YYYY-MM-DD format'
      });
    }

    const brand = await Brand.findById(brandId);
    if (!brand) {
      return res.status(404).json({ success: false, error: 'Brand not found.' });
    }

    const access_token = await getValidShopifyToken(brand);
    if (!access_token) {
      return res.status(403).json({
        success: false,
        error: 'Access token is missing or invalid.'
      });
    }

    const shopName = brand.shopifyAccount?.shopName;
    if (!shopName) {
      return res.status(403).json({
        success: false,
        error: 'Shop name is missing or invalid.'
      });
    }

    const shopify = new Shopify({
      shopName: shopName,
      accessToken: access_token,
      apiVersion: '2024-04'
    });

    // Get store timezone
    let shopData;
    try {
      shopData = await shopify.shop.get();
    } catch (shopError) {
      if (shopError.statusCode === 404) {
        const shopifyFallback = new Shopify({
          shopName: shopName,
          accessToken: access_token,
          apiVersion: '2024-01'
        });
        shopData = await shopifyFallback.shop.get();
      } else {
        throw shopError;
      }
    }

    const storeTimezone = shopData.iana_timezone || 'UTC';
    const startMoment = moment.tz(startDate, storeTimezone).startOf('day');
    const endMoment = moment.tz(endDate, storeTimezone).endOf('day');

    // Fetch AdMetrics data for revenue (up to yesterday - already calculated and cached)
    const today = moment.tz(storeTimezone).startOf('day');
    const yesterday = today.clone().subtract(1, 'day').endOf('day');
    const adMetricsEndDate = moment.min(yesterday, endMoment);

    const adMetrics = await AdMetrics.find({
      brandId,
      date: {
        $gte: startMoment.toDate(),
        $lte: adMetricsEndDate.toDate()
      }
    }).sort({ date: 1 });

    // Calculate total revenue from AdMetrics (up to yesterday)
    let totalRevenue = 0;
    adMetrics.forEach(metric => {
      // totalSales already has refunds deducted in AdMetrics
      totalRevenue += Number(metric.totalSales) || 0;
    });

    // If end date includes today, fetch today's sales from Shopify
    if (endMoment.isSameOrAfter(today)) {
      const startTime = today.clone().startOf('day').tz(storeTimezone).utc().format();
      const endTime = endMoment.clone().endOf('day').tz(storeTimezone).utc().format();

      let pageInfo = null;
      do {
        const params = {
          limit: 250,
          fields: 'id,created_at,test,total_price,refunds',
          status: 'any',
          created_at_min: startTime,
          created_at_max: endTime
        };

        if (pageInfo) {
          params.page_info = pageInfo;
          delete params.created_at_min;
          delete params.created_at_max;
        }

        const orders = await shopify.order.list(params);

        if (!orders || orders.length === 0) break;

        // Process orders
        for (const order of orders) {
          if (!order.test) {
            let orderTotal = Number(order.total_price || 0);

            // Subtract refunds if any
            if (order.refunds && Array.isArray(order.refunds) && order.refunds.length > 0) {
              let refundAmount = 0;
              for (const refund of order.refunds) {
                if (refund.refund_line_items) {
                  refundAmount += refund.refund_line_items.reduce((sum, item) => {
                    return sum + Number(item.subtotal || 0) + Number(item.total_tax || 0);
                  }, 0);
                }
                if (refund.order_adjustments) {
                  refundAmount -= refund.order_adjustments.reduce((sum, adj) => {
                    return sum + Number(adj.amount || 0);
                  }, 0);
                }
              }
              orderTotal -= refundAmount;
            }

            totalRevenue += orderTotal;
          }
        }

        // Parse pagination
        const linkHeader = orders.headers?.link;
        if (linkHeader) {
          const match = linkHeader.match(/<[^>]*page_info=([^&>]*)[^>]*>; rel="next"/);
          pageInfo = match ? match[1] : null;
        } else {
          pageInfo = null;
        }

        await new Promise(resolve => setTimeout(resolve, 300)); // Rate limiting
      } while (pageInfo);
    }

    res.status(200).json({
      success: true,
      data: {
        totalRevenue: Number(totalRevenue.toFixed(2)),
        currency: shopData.currency || 'USD'
      }
    });
  } catch (error) {
    console.error('Error fetching total revenue:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * Test endpoint to fetch and inspect GraphQL order data
 */
export const testGraphQLOrders = async (req, res) => {
  try {
    const { brandId } = req.params;
    const { startDate, endDate, limit = 5 } = req.query; // limit defaults to 5 orders for detailed response

    if (!brandId) {
      return res.status(400).json({ success: false, error: 'Brand ID is required' });
    }

    // Get brand to access Shopify credentials
    const brand = await Brand.findById(brandId);
    if (!brand) {
      return res.status(404).json({ success: false, error: 'Brand not found' });
    }

    const access_token = await getValidShopifyToken(brand);
    if (!access_token) {
      return res.status(400).json({ success: false, error: 'Access token is missing or invalid' });
    }

    const shopName = brand.shopifyAccount?.shopName;
    if (!shopName) {
      return res.status(400).json({ success: false, error: 'Shop name is missing or invalid' });
    }

    // Get store timezone from Shopify API
    const cleanShopName = shopName.replace(/^https?:\/\//, '').replace(/\/$/, '');
    let storeTimezone = 'UTC';
    try {
      const shopResponse = await axios.get(
        `https://${cleanShopName}/admin/api/2024-04/shop.json`,
        {
          headers: { 'X-Shopify-Access-Token': access_token },
          timeout: 30000,
        }
      );
      storeTimezone = shopResponse.data.shop.iana_timezone || 'UTC';
    } catch (error) {
      console.warn('⚠️  Could not fetch store timezone, using UTC:', error.message);
    }

    // Build query string using store timezone
    let queryString = '';
    let startTime, endTime;
    let expectedStartDate, expectedEndDate; // For post-fetch validation
    
    if (startDate && endDate) {
      // Convert dates to store timezone, then to UTC for API query
      const startMoment = moment.tz(startDate, storeTimezone);
      const endMoment = moment.tz(endDate, storeTimezone);
      expectedStartDate = startMoment.format('YYYY-MM-DD');
      expectedEndDate = endMoment.format('YYYY-MM-DD');
      startTime = startMoment.clone().startOf('day').utc().toISOString();
      // Use start of next day (exclusive) instead of end of current day (inclusive) to avoid boundary overlap
      endTime = endMoment.clone().add(1, 'day').startOf('day').utc().toISOString();

      queryString = `created_at:>=${startTime} AND created_at:<${endTime}`;
    } else {
      // Default to last 7 days if no dates provided
      const endMoment = moment.tz(storeTimezone).endOf('day');
      const startMoment = moment.tz(storeTimezone).subtract(7, 'days').startOf('day');
      expectedStartDate = startMoment.format('YYYY-MM-DD');
      expectedEndDate = endMoment.format('YYYY-MM-DD');
      startTime = startMoment.utc().toISOString();
      endTime = endMoment.clone().add(1, 'day').startOf('day').utc().toISOString();
      queryString = `created_at:>=${startTime} AND created_at:<${endTime}`;
    }

    console.log('🧪 Testing GraphQL Orders Query:', {
      brandId,
      shopName,
      storeTimezone,
      startDate: startDate || 'last 7 days',
      endDate: endDate || 'today',
      queryString,
      limit: Number.parseInt(limit, 10)
    });

    // Fetch all orders with pagination to calculate totals
    let allOrders = [];
    let hasNextPage = true;
    let after = null;
    let totalSales = 0;
    let totalRefunds = 0;
    let allOrdersCount = 0;
    let testOrdersCount = 0;
    let cancelledOrdersCount = 0;
    let activeOrdersCount = 0;
    const orderDetails = []; // For debugging

    while (hasNextPage) {
      const variables = {
        first: 250, // Fetch in batches of 250 (Shopify's max)
        after: after,
        query: queryString,
      };

      const data = await makeGraphQLRequest(shopName, access_token, ORDERS_QUERY, variables);
      const orders = data?.orders?.edges?.map(edge => edge.node) || [];
      
      // Calculate totals from all orders and categorize them
      for (const order of orders) {
        // Parse order date in store timezone for validation
        const orderDateMoment = moment.utc(order.createdAt).tz(storeTimezone);
        const orderDateStr = orderDateMoment.format('YYYY-MM-DD');
        const isCancelled = !!order.cancelledAt;
        const isTest = !!order.test;
        
        // Validate order is within the expected date range (post-fetch filtering)
        // This ensures we don't count orders that GraphQL incorrectly included
        const isInDateRange = orderDateStr >= expectedStartDate && orderDateStr <= expectedEndDate;
        
        // Track order details for debugging
        orderDetails.push({
          id: order.legacyResourceId,
          createdAt: order.createdAt,
          orderDate: orderDateStr,
          expectedDateRange: `${expectedStartDate} to ${expectedEndDate}`,
          isInDateRange,
          isTest,
          isCancelled,
          totalPrice: order.totalPriceSet?.shopMoney?.amount || '0'
        });

        // Skip orders outside the date range
        if (!isInDateRange) {
          console.log(`⚠️  Order ${order.legacyResourceId} (${orderDateStr}) is outside date range (${expectedStartDate} to ${expectedEndDate}). Skipping.`);
          continue;
        }

        if (isTest) {
          testOrdersCount++;
          continue; // Skip test orders
        }

        allOrdersCount++;
        
        if (isCancelled) {
          cancelledOrdersCount++;
        } else {
          activeOrdersCount++;
        }
        
        // Add order total to sales
        const orderTotal = Number(order.totalPriceSet?.shopMoney?.amount || 0);
        totalSales += orderTotal;
        
        // Calculate refunds for this order using MonthlyReportGraphQL.js
        // Convert GraphQL order to REST format first
        const restOrder = convertGraphQLOrderToRESTFormat(order);
        // Calculate refund amount (returns { refundAmount, refundCount })
        const { refundAmount } = calculateRefundAmount(restOrder);
        totalRefunds += refundAmount;
      }

      // Collect orders for detailed response (up to limit, filtered by date range)
      if (allOrders.length < Number.parseInt(limit, 10)) {
        const remainingSlots = Number.parseInt(limit, 10) - allOrders.length;
        // Filter orders by date range before adding to response
        const filteredOrders = orders.filter(order => {
          const orderDateMoment = moment.utc(order.createdAt).tz(storeTimezone);
          const orderDateStr = orderDateMoment.format('YYYY-MM-DD');
          return orderDateStr >= expectedStartDate && orderDateStr <= expectedEndDate;
        });
        allOrders.push(...filteredOrders.slice(0, remainingSlots));
      }

      // Check pagination
      hasNextPage = data?.orders?.pageInfo?.hasNextPage || false;
      after = data?.orders?.pageInfo?.endCursor || null;
    }

    // Log order breakdown for debugging
    console.log('📊 Order Breakdown:', {
      totalOrders: allOrdersCount,
      activeOrders: activeOrdersCount,
      cancelledOrders: cancelledOrdersCount,
      testOrders: testOrdersCount,
      storeTimezone,
      orderDetails: orderDetails.slice(0, 20) // Log first 20 for debugging
    });

    res.json({
      success: true,
      data: {
        query: queryString,
        storeTimezone,
        dateRange: {
          startDate: startDate || 'last 7 days',
          endDate: endDate || 'today',
          expectedStartDate,
          expectedEndDate,
          startTime,
          endTime
        },
        orderCounts: {
          total: allOrdersCount,
          active: activeOrdersCount,
          cancelled: cancelledOrdersCount,
          test: testOrdersCount
        },
        totals: {
          totalSales: totalSales.toFixed(2),
          totalRefunds: totalRefunds.toFixed(2),
          netSales: (totalSales - totalRefunds).toFixed(2),
          currency: allOrders[0]?.totalPriceSet?.shopMoney?.currencyCode || 'USD'
        },
        // Return limited orders for detailed inspection
        ordersCount: allOrders.length,
        orders: allOrders,
        // Also return first order in detail for easier inspection
        firstOrderDetail: allOrders[0] || null,
        // Debug: Show all order details (first 50)
        debug: {
          orderDetails: orderDetails.slice(0, 50)
        }
      }
    });

  } catch (error) {
    console.error('❌ Error testing GraphQL orders:', error);
    res.status(500).json({
      success: false,
      error: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
};

/**
 * GraphQL query to fetch customers with addresses and order counts
 */
const CUSTOMERS_QUERY = `
  query getCustomers($first: Int!, $after: String, $query: String) {
    customers(first: $first, after: $after, query: $query) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          id
          legacyResourceId
          firstName
          lastName
          email
          phone
          numberOfOrders
          defaultAddress {
            id
            address1
            address2
            city
            country
            provinceCode
            zip
            countryCode
          }
        }
      }
    }
  }
`;


/**
 * Fetch and sync customers from Shopify to database
 */
export const syncCustomers = async (req, res) => {
  try {
    const { brandId } = req.params;
    const { query } = req.query; // Optional query filter for customers

    if (!brandId) {
      return res.status(400).json({ success: false, error: 'Brand ID is required' });
    }

    // Get brand to access Shopify credentials
    const brand = await Brand.findById(brandId);
    if (!brand) {
      return res.status(404).json({ success: false, error: 'Brand not found' });
    }

    const access_token = await getValidShopifyToken(brand);
    if (!access_token) {
      return res.status(400).json({ success: false, error: 'Access token is missing or invalid' });
    }

    const shopName = brand.shopifyAccount?.shopName;
    if (!shopName) {
      return res.status(400).json({ success: false, error: 'Shop name is missing or invalid' });
    }

    console.log('🔄 Syncing customers from Shopify for brand:', brandId);

    let hasNextPage = true;
    let cursor = null;
    let totalSynced = 0;
    let totalUpdated = 0;
    let totalCreated = 0;
    let totalDuplicates = 0;
    let pageCount = 0;

    // Pagination loop - fetches ALL customers by iterating through all pages
    while (hasNextPage) {
      pageCount++;
      const variables = {
        first: 200, // Fetch 200 customers per request (increased from 50 for better performance)
        after: cursor,
        ...(query && { query }), // Only include query if provided
      };

      console.log(`📄 Fetching page ${pageCount}${cursor ? ` (cursor: ${cursor.substring(0, 20)}...)` : ' (first page)'}`);

      const data = await makeGraphQLRequest(shopName, access_token, CUSTOMERS_QUERY, variables);

      if (!data?.customers?.edges || data.customers.edges.length === 0) {
        console.log('✅ No more customers to fetch');
        break;
      }

      console.log(`📦 Processing ${data.customers.edges.length} customers from this page...`);

      // Prepare all customer data first
      const customersToProcess = [];
      const shopifyCustomerIds = [];

      for (const edge of data.customers.edges) {
        const customerNode = edge.node;

        // Extract customer ID (remove 'gid://shopify/Customer/' prefix)
        const shopifyCustomerId = customerNode.legacyResourceId?.toString() ||
          customerNode.id?.split('/').pop() ||
          null;

        if (!shopifyCustomerId) {
          console.warn('⚠️ Skipping customer without ID:', customerNode);
          continue;
        }

        shopifyCustomerIds.push(shopifyCustomerId);

        // Use defaultAddress directly - it's the simplest and most reliable approach
        const defaultAddress = customerNode.defaultAddress || null;

        // Extract email and phone (using deprecated fields as they're still available)
        const email = customerNode.email || '';
        const phone = customerNode.phone || '';

        // Prepare customer data
        const customerData = {
          brandId: brand._id,
          shopifyCustomerId: shopifyCustomerId,
          firstName: customerNode.firstName || '',
          lastName: customerNode.lastName || '',
          email: email,
          phone: phone,
          addressLine1: defaultAddress?.address1 || '',
          addressLine2: defaultAddress?.address2 || '',
          city: defaultAddress?.city || '',
          country: defaultAddress?.country || '',
          state: defaultAddress?.provinceCode || '',
          pin: defaultAddress?.zip || '',
          totalOrders: customerNode.numberOfOrders || 0,
          defaultAddressId: defaultAddress?.id || null,
        };

        customersToProcess.push(customerData);
      }

      // Bulk find existing customers (single query instead of N queries)
      const existingCustomers = await Customer.find({
        brandId: brand._id,
        shopifyCustomerId: { $in: shopifyCustomerIds }
      }).lean();

      // Create a map of existing customers for quick lookup
      const existingCustomersMap = new Map();
      existingCustomers.forEach(customer => {
        existingCustomersMap.set(customer.shopifyCustomerId.toString(), customer);
      });

      // Separate customers into updates and inserts
      const customersToUpdate = [];
      const customersToInsert = [];

      for (const customerData of customersToProcess) {
        const existingCustomer = existingCustomersMap.get(customerData.shopifyCustomerId);

        if (existingCustomer) {
          // Customer exists - prepare update operation
          customersToUpdate.push({
            filter: {
              brandId: brand._id,
              shopifyCustomerId: customerData.shopifyCustomerId
            },
            update: {
              $set: {
                firstName: customerData.firstName,
                lastName: customerData.lastName,
                email: customerData.email,
                phone: customerData.phone,
                addressLine1: customerData.addressLine1,
                addressLine2: customerData.addressLine2,
                city: customerData.city,
                country: customerData.country,
                state: customerData.state,
                pin: customerData.pin,
                totalOrders: customerData.totalOrders,
                defaultAddressId: customerData.defaultAddressId,
                updatedAt: new Date()
              }
            }
          });
        } else {
          // New customer - prepare insert operation
          customersToInsert.push(customerData);
        }
      }

      // Execute bulk update operations
      if (customersToUpdate.length > 0) {
        try {
          const updateResult = await Customer.bulkWrite(
            customersToUpdate.map(op => ({
              updateOne: op
            })),
            { ordered: false } // Continue even if some operations fail
          );
          totalUpdated += updateResult.modifiedCount || customersToUpdate.length;
        } catch (error) {
          console.error('⚠️ Error in bulk update:', error.message);
          // Fallback to individual updates if bulk fails
          for (const op of customersToUpdate) {
            try {
              await Customer.updateOne(op.filter, op.update);
              totalUpdated++;
            } catch (err) {
              console.warn(`⚠️ Failed to update customer ${op.filter.shopifyCustomerId}:`, err.message);
            }
          }
        }
      }

      // Execute bulk insert operations
      if (customersToInsert.length > 0) {
        try {
          await Customer.insertMany(customersToInsert, {
            ordered: false, // Continue even if some inserts fail (duplicates)
            rawResult: false
          });
          totalCreated += customersToInsert.length;
        } catch (error) {
          // Handle partial failures (duplicates)
          if (error.writeErrors) {
            const duplicateErrors = error.writeErrors.filter(e => e.code === 11000);
            totalDuplicates += duplicateErrors.length;
            const successfulInserts = customersToInsert.length - duplicateErrors.length;
            totalCreated += successfulInserts;

            // Try to update the duplicates
            for (const writeError of duplicateErrors) {
              const failedCustomer = customersToInsert[writeError.index];
              try {
                await Customer.updateOne(
                  {
                    brandId: brand._id,
                    shopifyCustomerId: failedCustomer.shopifyCustomerId
                  },
                  {
                    $set: {
                      firstName: failedCustomer.firstName,
                      lastName: failedCustomer.lastName,
                      email: failedCustomer.email,
                      phone: failedCustomer.phone,
                      addressLine1: failedCustomer.addressLine1,
                      addressLine2: failedCustomer.addressLine2,
                      city: failedCustomer.city,
                      country: failedCustomer.country,
                      state: failedCustomer.state,
                      pin: failedCustomer.pin,
                      totalOrders: failedCustomer.totalOrders,
                      defaultAddressId: failedCustomer.defaultAddressId,
                      updatedAt: new Date()
                    }
                  }
                );
                totalUpdated++;
              } catch (updateErr) {
                console.warn(`⚠️ Failed to update duplicate customer ${failedCustomer.shopifyCustomerId}:`, updateErr.message);
              }
            }
          } else {
            throw error;
          }
        }
      }

      totalSynced += customersToProcess.length;

      // Update pagination info for next iteration
      hasNextPage = data.customers.pageInfo?.hasNextPage || false;
      cursor = data.customers.pageInfo?.endCursor || null;

      console.log(`✅ Page ${pageCount} completed. Progress: ${totalSynced} customers synced so far${hasNextPage ? ` (more pages to fetch...)` : ' (all pages fetched)'}`);

      // Rate limiting - wait 500ms between requests to avoid hitting Shopify rate limits
      if (hasNextPage) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }

    console.log(`✅ Customer sync completed: ${totalSynced} total customers, ${totalCreated} created, ${totalUpdated} updated, ${totalDuplicates} duplicates detected across ${pageCount} page(s)`);

    res.status(200).json({
      success: true,
      message: 'Customers synced successfully',
      data: {
        totalSynced,
        totalCreated,
        totalUpdated,
        totalDuplicates,
        brandId
      }
    });

  } catch (error) {
    console.error('❌ Error syncing customers:', error);
    res.status(500).json({
      success: false,
      error: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
};

/**
 * Get all customers for a brand
 */
export const getCustomers = async (req, res) => {
  try {
    const { brandId } = req.params;
    const { page = 1, limit = 50, search } = req.query;

    if (!brandId) {
      return res.status(400).json({ success: false, error: 'Brand ID is required' });
    }

    // Build query
    const query = { brandId };

    // Add search functionality
    if (search) {
      query.$or = [
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { phone: { $regex: search, $options: 'i' } }
      ];
    }

    // Calculate pagination
    const skip = (Number.parseInt(page, 10) - 1) * Number.parseInt(limit, 10);
    const limitNum = Number.parseInt(limit, 10);

    // Fetch customers
    const customers = await Customer.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean();

    // Get total count
    const total = await Customer.countDocuments(query);

    res.status(200).json({
      success: true,
      data: {
        customers,
        pagination: {
          page: Number.parseInt(page, 10),
          limit: limitNum,
          total,
          totalPages: Math.ceil(total / limitNum)
        }
      }
    });

  } catch (error) {
    console.error('❌ Error fetching customers:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
};

/**
 * Delete all customers for a brand
 */
export const deleteCustomersByBrand = async (req, res) => {
  try {
    const { brandId } = req.params;

    if (!brandId) {
      return res.status(400).json({ success: false, error: 'Brand ID is required' });
    }

    // Verify brand exists
    const brand = await Brand.findById(brandId);
    if (!brand) {
      return res.status(404).json({ success: false, error: 'Brand not found' });
    }

    console.log(`🗑️ Deleting all customers for brand: ${brand.name} (${brandId})`);

    // Count customers before deletion
    const customerCount = await Customer.countDocuments({ brandId });

    if (customerCount === 0) {
      return res.status(200).json({
        success: true,
        message: 'No customers found for this brand',
        data: {
          brandId,
          brandName: brand.name,
          deletedCount: 0
        }
      });
    }

    // Delete all customers for this brand
    const deleteResult = await Customer.deleteMany({ brandId });

    console.log(`✅ Deleted ${deleteResult.deletedCount} customers for brand "${brand.name}"`);

    res.status(200).json({
      success: true,
      message: `Successfully deleted ${deleteResult.deletedCount} customer(s) for brand "${brand.name}"`,
      data: {
        brandId,
        brandName: brand.name,
        deletedCount: deleteResult.deletedCount
      }
    });

  } catch (error) {
    console.error('❌ Error deleting customers:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
};

/**
 * Export customers to Excel file
 */
export const exportCustomersToExcel = async (req, res) => {
  try {
    const { brandId } = req.params;

    if (!brandId) {
      return res.status(400).json({ success: false, error: 'Brand ID is required' });
    }

    // Get brand to get brand name
    const brand = await Brand.findById(brandId);
    if (!brand) {
      return res.status(404).json({ success: false, error: 'Brand not found' });
    }

    // Get all customers for this brand
    const customers = await Customer.find({ brandId })
      .sort({ createdAt: -1 })
      .lean();

    if (!customers || customers.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No customers found for this brand'
      });
    }

    // Prepare Excel data with all columns properly formatted
    const excelData = customers.map(customer => {
      return {
        'Shopify Customer ID': customer.shopifyCustomerId || '',
        'First Name': customer.firstName || '',
        'Last Name': customer.lastName || '',
        'Email': customer.email || '',
        'Phone': customer.phone || '',
        'Address Line 1': customer.addressLine1 || '',
        'Address Line 2': customer.addressLine2 || '',
        'City': customer.city || '',
        'State': customer.state || '',
        'Country': customer.country || '',
        'PIN': customer.pin || '',
        'Total Orders': customer.totalOrders || 0,
        'Created At': customer.createdAt ? moment(customer.createdAt).format('YYYY-MM-DD HH:mm:ss') : '',
        'Updated At': customer.updatedAt ? moment(customer.updatedAt).format('YYYY-MM-DD HH:mm:ss') : ''
      };
    });

    // Create workbook and worksheet
    const workbook = XLSX.utils.book_new();

    // Create worksheet with explicit options to preserve all columns
    const worksheet = XLSX.utils.json_to_sheet(excelData, {
      header: [
        'Shopify Customer ID',
        'First Name',
        'Last Name',
        'Email',
        'Phone',
        'Address Line 1',
        'Address Line 2',
        'City',
        'State',
        'Country',
        'PIN',
        'Total Orders',
        'Created At',
        'Updated At'
      ],
      skipHeader: false
    });

    // Set column widths for better readability
    worksheet['!cols'] = [
      { wch: 20 }, // Shopify Customer ID
      { wch: 15 }, // First Name
      { wch: 15 }, // Last Name
      { wch: 30 }, // Email
      { wch: 15 }, // Phone
      { wch: 30 }, // Address Line 1
      { wch: 30 }, // Address Line 2
      { wch: 20 }, // City
      { wch: 15 }, // State
      { wch: 15 }, // Country
      { wch: 10 }, // PIN
      { wch: 12 }, // Total Orders
      { wch: 20 }, // Created At
      { wch: 20 }  // Updated At
    ];

    // Add worksheet to workbook
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Customers');

    // Generate unique file name
    const brandName = brand.name || 'Brand';
    const sanitizedBrandName = brandName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
    const fileName = `${sanitizedBrandName}_customers_${moment().format('YYYY-MM-DD')}.xlsx`;

    // Create exports directory if it doesn't exist
    const exportsDir = path.join(__dirname, '../public/exports');
    if (!fs.existsSync(exportsDir)) {
      fs.mkdirSync(exportsDir, { recursive: true });
    }

    // Generate full file path
    const filePath = path.join(exportsDir, fileName);

    // Write Excel file to disk
    XLSX.writeFile(workbook, filePath);

    // Generate download URL (adjust based on your server configuration)
    const baseUrl = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
    const downloadUrl = `${baseUrl}/exports/${fileName}`;

    console.log(`✅ Excel export completed: ${customers.length} customers exported for brand "${brandName}"`);
    console.log(`📥 File saved to: ${filePath}`);
    console.log(`🔗 Download URL: ${downloadUrl}`);

    // Schedule file deletion after 24 hours (optional)
    setTimeout(() => {
      if (fs.existsSync(filePath)) {
        fs.unlink(filePath, (err) => {
          if (err) {
            console.error(`❌ Error deleting file ${fileName}:`, err);
          } else {
            console.log(`🗑️ Auto-deleted expired file: ${fileName}`);
          }
        });
      }
    }, 24 * 60 * 60 * 1000); // 24 hours

    // Return success response with download URL
    res.status(200).json({
      success: true,
      message: `Successfully exported ${customers.length} customers`,
      downloadUrl: downloadUrl,
      fileName: fileName,
      expiresIn: '24 hours',
      totalCustomers: customers.length
    });

  } catch (error) {
    console.error('❌ Error exporting customers to Excel:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
};


export const getFullRefundDetails = async (req, res) => {
  try {
    const brandId = req.params.brandId;
    const { refundId } = req.body;

    if (!brandId || !refundId) {
      return res.status(400).json({ success: false, error: 'Brand ID and refund ID are required' });
    }

    // Get brand to access Shopify credentials
    const brand = await Brand.findById(brandId);
    if (!brand) {
      return res.status(404).json({ success: false, error: 'Brand not found' });
    }

    const access_token = await getValidShopifyToken(brand);
    if (!access_token) {
      return res.status(400).json({ success: false, error: 'Shopify access token is missing' });
    }

    const shopName = brand.shopifyAccount?.shopName;
    if (!shopName) {
      return res.status(400).json({ success: false, error: 'Shop name is missing' });
    }

    // Format refund ID to GID format if needed
    let formattedRefundId = refundId;
    if (!refundId.startsWith('gid://shopify/Refund/')) {
      formattedRefundId = `gid://shopify/Refund/${refundId}`;
    }

    // GraphQL query to fetch all refund fields
    const REFUND_QUERY = `
      query getRefundDetails($refundId: ID!) {
        refund(id: $refundId) {
          id
          createdAt
          updatedAt
          note
          totalRefundedSet {
            shopMoney {
              amount
              currencyCode
            }
            presentmentMoney {
              amount
              currencyCode
            }
          }
          order {
            id
            legacyResourceId
            name
            createdAt
            totalPriceSet {
              shopMoney {
                amount
                currencyCode
              }
            }
          }
          refundLineItems(first: 250) {
            edges {
              node {
                id
                quantity
                restockType
                subtotalSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                  presentmentMoney {
                    amount
                    currencyCode
                  }
                }
                totalTaxSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                  presentmentMoney {
                    amount
                    currencyCode
                  }
                }
                lineItem {
                  id
                  title
                  quantity
                  variant {
                    id
                    title
                    sku
                    price
                  }
                  product {
                    id
                    title
                  }
                }
              }
            }
          }
          refundShippingLines(first: 100) {
            edges {
              node {
                id
                subtotalAmountSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                  presentmentMoney {
                    amount
                    currencyCode
                  }
                }
                taxAmountSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                  presentmentMoney {
                    amount
                    currencyCode
                  }
                }
                shippingLine {
                  id
                  title
                  originalPriceSet {
                    shopMoney {
                      amount
                      currencyCode
                    }
                  }
                }
              }
            }
          }
          duties{
            amountSet {
              shopMoney {
                amount
                currencyCode
              }
              presentmentMoney {
                amount
                currencyCode
              }
            }
            originalDuty{
              countryCodeOfOrigin
              harmonizedSystemCode
              price{
                shopMoney {
                  amount
                  currencyCode
                }
                presentmentMoney {
                  amount
                  currencyCode
                }
              }
              taxLines{
                priceSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                  presentmentMoney {
                    amount
                    currencyCode
                  }
                }
                channelLiable
                title
                rate
                ratePercentage
                source
              }
            }
          }
          orderAdjustments(first: 100) {
            edges {
              node {
                id
                amountSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                  presentmentMoney {
                    amount
                    currencyCode
                  }
                }
                reason
                taxAmountSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                  presentmentMoney {
                    amount
                    currencyCode
                  }
                }
              }
            }
          }
          transactions(first: 100) {
            edges {
              node {
                id
                amountSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                  presentmentMoney {
                    amount
                    currencyCode
                  }
                }
                status
                gateway
                kind
                processedAt
                test
                parentTransaction {
                  id
                }
              }
            }
          }
        }
      }
    `;

    const variables = {
      refundId: formattedRefundId,
    };

    // Make GraphQL request
    const data = await makeGraphQLRequest(shopName, access_token, REFUND_QUERY, variables);

    if (!data?.refund) {
      return res.status(404).json({ 
        success: false, 
        error: 'Refund not found' 
      });
    }

    return res.status(200).json({
      success: true,
      data: data.refund,
    });

  } catch (error) {
    console.error('❌ Error fetching refund details:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to fetch refund details',
    });
  }
};

export const calculateMonthlyReturningCustomers = async (brandId, startDate, endDate) => {
  try {
    if (!brandId || !startDate || !endDate) {
      throw new Error('brandId, startDate and endDate are required');
    }

    const brand = await Brand.findById(brandId);
    if (!brand) throw new Error('Brand not found');

    const shopName = brand.shopifyAccount.shopName;
    const accessToken = await getValidShopifyToken(brand);
    const apiVersion = '2024-04';
    const storeTimezone = 'Asia/Kolkata';

    const startMoment = moment.tz(startDate, storeTimezone).startOf('month');
    const endMoment = moment.tz(endDate, storeTimezone).endOf('month');

    // Store orders by month with customer info
    const monthlyOrders = new Map();

    // Debug counters
    let totalOrdersFetched = 0;
    let testOrdersSkipped = 0;
    let cancelledOrdersSkipped = 0;
    let voidedOrdersSkipped = 0;
    let invalidFinancialStatusSkipped = 0;
    let guestOrdersSkipped = 0;
    let validOrdersProcessed = 0;
    const financialStatusCounts = new Map();

    let hasNextPage = true;
    let cursor = null;

    console.log('Fetching orders in date range...');

    // Valid financial statuses that represent actual purchases
    const validStatuses = ['PAID', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED', 'AUTHORIZED'];

    while (hasNextPage) {
      const queryString = `created_at:>='${startMoment.toISOString()}' created_at:<='${endMoment.toISOString()}'`;

      const query = `
        query ($cursor: String) {
          orders(
            first: 250,
            after: $cursor,
            query: "${queryString}"
          ) {
            edges {
              node {
                id
                name
                createdAt
                test
                cancelledAt
                displayFinancialStatus
                customer {
                  id
                  email
                  createdAt
                }
              }
            }
            pageInfo {
              hasNextPage
              endCursor
            }
          }
        }
      `;

      const variables = { cursor };

      const response = await fetch(`https://${shopName}/admin/api/${apiVersion}/graphql.json`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': accessToken,
        },
        body: JSON.stringify({ query, variables }),
      });

      if (!response.ok) {
        throw new Error(`GraphQL request failed: ${response.status} ${response.statusText}`);
      }

      const result = await response.json();

      if (result.errors) {
        throw new Error(`GraphQL errors: ${JSON.stringify(result.errors)}`);
      }

      const orders = result.data.orders.edges;
      totalOrdersFetched += orders.length;

      for (const { node: order } of orders) {
        const status = order.displayFinancialStatus || 'NULL';
        financialStatusCounts.set(status, (financialStatusCounts.get(status) || 0) + 1);

        // Skip test orders
        if (order.test) {
          testOrdersSkipped++;
          continue;
        }

        // Skip cancelled orders
        if (order.cancelledAt) {
          cancelledOrdersSkipped++;
          continue;
        }

        // Skip voided orders
        if (order.displayFinancialStatus === 'VOIDED') {
          voidedOrdersSkipped++;
          continue;
        }

        // Skip orders with invalid financial status
        if (!validStatuses.includes(order.displayFinancialStatus)) {
          invalidFinancialStatusSkipped++;
          continue;
        }

        // Skip if NO customer info at all
        if (!order.customer?.id && !order.customer?.email) {
          guestOrdersSkipped++;
          continue;
        }

        // Handle missing createdAt gracefully
        if (!order.customer?.createdAt) {
          console.warn(`Customer missing createdAt: ${order.customer?.id || order.customer?.email}`);
          continue;
        }

        validOrdersProcessed++;

        const orderDate = moment.tz(order.createdAt, storeTimezone);
        const monthKey = orderDate.format('YYYY-MM');

        // Initialize month if needed
        if (!monthlyOrders.has(monthKey)) {
          monthlyOrders.set(monthKey, []);
        }

        // Use ID or email as customer identifier
        const customerId = order.customer.id || `email:${order.customer.email}`;

        // Store order with customer info
        monthlyOrders.get(monthKey).push({
          customerId: customerId,
          customerEmail: order.customer.email,
          customerCreatedAt: moment.tz(order.customer.createdAt, storeTimezone),
          orderCreatedAt: orderDate,
          orderId: order.id,
          orderName: order.name,
          financialStatus: order.displayFinancialStatus
        });
      }

      if (totalOrdersFetched % 500 === 0) {
        console.log(`Processed ${totalOrdersFetched} orders...`);
      }

      hasNextPage = result.data.orders.pageInfo.hasNextPage;
      cursor = result.data.orders.pageInfo.endCursor;

      if (hasNextPage) {
        await new Promise(r => setTimeout(r, 500));
      }
    }


    console.log('\nFinancial Status Distribution:');
    for (const [status, count] of financialStatusCounts.entries()) {
      console.log(`  ${status}: ${count}`);
    }

    // Step 2: Calculate returning customer percentage for each month
    const sortedMonths = Array.from(monthlyOrders.keys()).sort();
    const result = [];

    for (const monthKey of sortedMonths) {
      const orders = monthlyOrders.get(monthKey);
      const monthStart = moment.tz(monthKey + '-01', storeTimezone).startOf('month');

      // Get unique customers for this month
      const uniqueCustomers = new Map();

      for (const order of orders) {
        if (!uniqueCustomers.has(order.customerId)) {
          uniqueCustomers.set(order.customerId, order);
        }
      }

      let returningCount = 0;
      let newCount = 0;
      const returningCustomerDetails = [];
      const newCustomerDetails = [];

      for (const [customerId, orderInfo] of uniqueCustomers) {
        // A returning customer is one whose account was created BEFORE this month started
        // This means they had made at least one purchase in a previous period
        const isReturning = orderInfo.customerCreatedAt.isBefore(monthStart);

        if (isReturning) {
          returningCount++;
          returningCustomerDetails.push({
            customerId,
            customerCreatedAt: orderInfo.customerCreatedAt.format('YYYY-MM-DD'),
            firstOrderDate: orderInfo.customerCreatedAt.format('YYYY-MM-DD')
          });
        } else {
          newCount++;
          newCustomerDetails.push({
            customerId,
            customerCreatedAt: orderInfo.customerCreatedAt.format('YYYY-MM-DD')
          });
        }
      }

      const totalCustomers = uniqueCustomers.size;
      const returningPercentage = totalCustomers > 0
        ? ((returningCount / totalCustomers) * 100).toFixed(2)
        : 0;

      const monthResult = {
        month: monthKey,
        monthName: moment.tz(monthKey + '-01', storeTimezone).format('MMM YYYY'),
        totalCustomers: totalCustomers,
        returningCustomers: returningCount,
        newCustomers: newCount,
        returningCustomerPercentage: parseFloat(returningPercentage)
      };

      result.push(monthResult);
    }

    return result;

  } catch (error) {
    console.error('calculateMonthlyReturningCustomers failed:', error.message);
    throw error;
  }
};

export const getMonthlyReturnedCustomers = async (req, res) => {
  try {
    const { brandId } = req.params;
    const { startDate, endDate } = req.body;
    const data = await calculateMonthlyReturningCustomers(brandId, startDate, endDate);

    res.status(200).json({
      success: true,
      data
    });
  } catch (error) {
    console.error('Error fetching monthly purchased products:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * Live Shopify sales breakdown for one brand + one date.
 * Calls Shopify GraphQL directly (does not read/write AdMetrics DB).
 *
 * POST /api/shopify/sales-breakdown/:brandId
 * Body: { date: "YYYY-MM-DD" }
 */
export const getLiveSalesBreakdown = async (req, res) => {
  try {
    const { brandId } = req.params;
    const date = req.body?.date || req.query?.date;

    if (!brandId || !date) {
      return res.status(400).json({
        success: false,
        error: 'brandId and date (YYYY-MM-DD) are required',
      });
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid date format. Use YYYY-MM-DD',
      });
    }

    const brand = await Brand.findById(brandId);
    if (!brand) {
      return res.status(404).json({ success: false, error: 'Brand not found' });
    }

    const shopName = brand.shopifyAccount?.shopName;
    const accessToken = await getValidShopifyToken(brand);
    if (!shopName || !accessToken) {
      return res.status(400).json({
        success: false,
        error: 'Shopify is not connected for this brand',
      });
    }

    const storeTimezone = 'Asia/Kolkata';
    const dayStart = moment.tz(date, storeTimezone).startOf('day');
    const dayEnd = moment.tz(date, storeTimezone).endOf('day');
    const queryString = `created_at:>='${dayStart.toISOString()}' created_at:<='${dayEnd.toISOString()}'`;

    const cleanShopName = shopName.replace(/^https?:\/\//, '').replace(/\/$/, '');

    let hasNextPage = true;
    let cursor = null;
    const seenOrderIds = new Set();
    const orderBreakdown = [];

    let grossSales = 0;
    let discountAmount = 0;
    let totalPrice = 0;
    let refundAmount = 0;
    let totalTaxes = 0;
    let orderCount = 0;
    let cancelledOrderCount = 0;
    let skippedTestOrders = 0;

    while (hasNextPage) {
      const data = await makeGraphQLRequest(cleanShopName, accessToken, ORDERS_QUERY, {
        first: 50,
        after: cursor,
        query: queryString,
      });

      const edges = data?.orders?.edges || [];
      if (edges.length === 0) break;

      for (const edge of edges) {
        const graphQLOrder = edge.node;
        const orderId = Number.parseInt(graphQLOrder.legacyResourceId, 10);

        if (seenOrderIds.has(orderId)) continue;
        seenOrderIds.add(orderId);

        if (graphQLOrder.test) {
          skippedTestOrders++;
          continue;
        }

        const order = convertGraphQLOrderToRESTFormat(graphQLOrder);
        const orderDate = moment.tz(order.created_at, storeTimezone).format('YYYY-MM-DD');
        if (orderDate !== date) continue;

        const hasRefunds = Array.isArray(order.refunds) && order.refunds.length > 0;
        const { grossSales: orderGross, totalTaxes: orderTaxes } =
          calculateGrossSalesAndTaxes(order, hasRefunds);
        const { refundAmount: orderRefund, refundCount } = calculateRefundAmount(order);

        let orderTotalPrice = Number(order.total_price || 0);
        if (!order.taxes_included) {
          orderTotalPrice += orderTaxes;
        }

        const orderDiscount = Number(order.total_discounts || 0);
        const orderTotalSales = orderTotalPrice - orderRefund;

        const refundDetails = (order.refunds || []).map((refund) => {
          const { totalReturn } = getRefundAmountFromGraphQL(refund);
          const refundSubtotal = (refund.refund_line_items || []).reduce(
            (sum, item) => sum + Number(item.subtotal || 0),
            0,
          );
          const refundShipping = (refund.refund_shipping_lines || []).reduce(
            (sum, line) => sum + Number(line.amount || 0) + Number(line.tax || 0),
            0,
          );
          return {
            refundSubtotal: Number(refundSubtotal.toFixed(2)),
            refundShipping: Number(refundShipping.toFixed(2)),
            totalReturn: Number(totalReturn.toFixed(2)),
            formula: 'refund = refund_line_items.subtotal + refund_shipping (amount + tax)',
          };
        });

        grossSales += orderGross;
        discountAmount += orderDiscount;
        totalPrice += orderTotalPrice;
        refundAmount += orderRefund;
        totalTaxes += orderTaxes;

        if (order.cancelled_at) cancelledOrderCount++;
        else orderCount++;

        orderBreakdown.push({
          orderId: String(order.id),
          orderName: order.name || null,
          cancelled: Boolean(order.cancelled_at),
          grossSales: Number(orderGross.toFixed(2)),
          discountAmount: Number(orderDiscount.toFixed(2)),
          totalPrice: Number(orderTotalPrice.toFixed(2)),
          refundAmount: Number(orderRefund.toFixed(2)),
          refundCount,
          totalSales: Number(orderTotalSales.toFixed(2)),
          taxesIncluded: Boolean(order.taxes_included),
          totalTaxes: Number(orderTaxes.toFixed(2)),
          refundDetails,
        });
      }

      hasNextPage = data.orders.pageInfo?.hasNextPage || false;
      cursor = data.orders.pageInfo?.endCursor || null;
      if (hasNextPage) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }

    const totalSales = totalPrice - refundAmount;

    return res.status(200).json({
      success: true,
      source: 'shopify_graphql_live',
      brandId,
      date,
      timezone: storeTimezone,
      totals: {
        grossSales: Number(grossSales.toFixed(2)),
        discountAmount: Number(discountAmount.toFixed(2)),
        totalPrice: Number(totalPrice.toFixed(2)),
        refundAmount: Number(refundAmount.toFixed(2)),
        totalSales: Number(totalSales.toFixed(2)),
        totalTaxes: Number(totalTaxes.toFixed(2)),
        orderCount,
        cancelledOrderCount,
        skippedTestOrders,
      },
      formulas: {
        grossSales:
          'Sum of line items: (unitPrice × qty) − item taxes (taxes excluded when order has refunds). Fallback: subtotal_price + total_discounts',
        discountAmount: 'Sum of order.total_discounts (Shopify totalDiscountsSet)',
        totalPrice:
          'Sum of order.total_price; if taxes_included=false, add calculated totalTaxes',
        refundAmount:
          'Per refund: refund_line_items.subtotal + refund_shipping_lines(amount + tax). Sum across all refunds on orders created that day',
        totalSales: 'totalPrice − refundAmount',
      },
      orders: orderBreakdown,
    });
  } catch (error) {
    console.error('Error in getLiveSalesBreakdown:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to fetch live sales breakdown',
    });
  }
};

// export const calculateBounceRates = async (
//   brandId,
//   startDate,
//   endDate
// ) => {
//   try {
//     if (!brandId || !startDate || !endDate) {
//       throw new Error('brandId, startDate and endDate are required');
//     }

//     const brand = await Brand.findById(brandId);
//     if (!brand) throw new Error('Brand not found');

//     const ga4PropertyId = brand.ga4Account?.PropertyID;
//     if (!ga4PropertyId) {
//       throw new Error('GA4 Property ID missing');
//     }

//     const client = new BetaAnalyticsDataClient();

//     const response = await client.runReport({
//       property: `properties/${ga4PropertyId}`,
//       dateRanges: [{ startDate, endDate }],
//       dimensions: [{ name: 'pagePath' }],
//       metrics: [
//         { name: 'sessions' },
//         { name: 'bounceRate' },
//       ],
//       limit: 1000,
//     });

//     // Normalize rows
//     const pages = response.rows.map((row) => {
//       const sessions = Number(row.metricValues[0].value);
//       const bounceRate = Number(row.metricValues[1].value); // 0–1

//       return {
//         pagePath: row.dimensionValues[0].value,
//         sessions,
//         bouncedSessions: sessions * bounceRate,
//       };
//     });

//     // Helper to aggregate correctly
//     const calculate = (filterFn) => {
//       const filtered = pages.filter(filterFn);

//       const totalSessions = filtered.reduce(
//         (sum, p) => sum + p.sessions,
//         0
//       );

//       const totalBouncedSessions = filtered.reduce(
//         (sum, p) => sum + p.bouncedSessions,
//         0
//       );

//       return totalSessions
//         ? Number(
//           ((totalBouncedSessions / totalSessions) * 100).toFixed(2)
//         )
//         : 0;
//     };

//     return {
//       overallBounceRate: calculate(() => true),

//       homePageBounceRate: calculate(
//         (p) => p.pagePath === '/' || p.pagePath === '/home'
//       ),

//       collectionsPageBounceRate: calculate((p) =>
//         p.pagePath.startsWith('/collections')
//       ),

//       productPageBounceRate: calculate((p) =>
//         p.pagePath.startsWith('/products')
//       ),
//     };
//   } catch (error) {
//     throw new Error(`Failed to calculate bounce rates: ${error.message}`);
//   }
// };

// export const getBounceRates = async (req, res) => {
//   try {
//     const { brandId } = req.params;
//     const { startDate, endDate } = req.body;

//     const data = await calculateBounceRates(
//       brandId,
//       startDate,
//       endDate
//     );

//     res.status(200).json({
//       success: true,
//       data,
//     });
//   } catch (error) {
//     res.status(500).json({
//       success: false,
//       error: error.message,
//     });
//   }
// };

