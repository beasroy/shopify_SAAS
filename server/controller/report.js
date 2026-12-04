import AdMetrics from "../models/AdMetrics.js";
import mongoose from "mongoose";


export const getMetricsbyID = async (req, res) => {
    const { brandId } = req.params;
    const { startDate, endDate } = req.query;
    const objectID = new mongoose.Types.ObjectId(String(brandId));

    try {
        const query = { brandId: objectID };

        const today = new Date();
        const maxPastDate = new Date(today);
        maxPastDate.setMonth(today.getMonth() - 36);
        maxPastDate.setHours(0, 0, 0, 0);

        if (startDate && endDate) {
            const start = new Date(startDate);
            const end = new Date(endDate);

            if (start < maxPastDate || end < maxPastDate) {
                return res.status(400).json({
                    success: false,
                    message: 'Please select a date range within the last 36 months.'
                });
            }

            const dayStart = new Date(start);
            dayStart.setUTCHours(0, 0, 0, 0);

            const dayEnd = new Date(end);
            dayEnd.setUTCHours(23, 59, 59, 999);

            query.date = { $gte: dayStart, $lte: dayEnd };
        }

        console.log("Final query:", query);

        // Check if data exists for this brand at all
        const existingData = await AdMetrics.findOne({ brandId: objectID });
        if (!existingData) {
            return res.status(404).json({
                success: false,
                message: 'No metrics data available yet. Please try again later.'
            });
        }

        const metrics = await AdMetrics.aggregate([
            { $match: query },
            {
                $group: {
                    _id: {
                        month: { $month: "$date" },
                        year: { $year: "$date" }
                    },
                    totalSales: { $sum: "$totalSales" },
                    refundAmount: { $sum: "$refundAmount" },
                    metaSpend: { $sum: "$metaSpend" },
                    metaSalesSpend: { $sum: "$metaSalesSpend" },
                    metaSalesRevenue: { $sum: "$metaSalesRevenue" },
                    googleSpend: { $sum: "$googleSpend" },
                    totalSpend: { $sum: "$totalSpend" },
                    dailyMetrics: {
                        $push: {
                            _id: "$_id",
                            date: "$date",
                            totalSales: "$totalSales",
                            refundAmount: "$refundAmount",
                            metaSpend: "$metaSpend",
                            googleSpend: "$googleSpend",
                            totalSpend: "$totalSpend",
                            metaRevenue: "$metaRevenue",
                            metaSalesSpend: { $ifNull: ["$metaSalesSpend", 0] },
                            metaSalesRevenue: { $ifNull: ["$metaSalesRevenue", 0] },
                            googleROAS: "$googleROAS",
                            grossROI: "$grossROI",
                            orderCount: { $size: { $ifNull: ["$orders", []] } },
                            cancelledCount: {
                                $size: {
                                    $filter: {
                                        input: { $ifNull: ["$orders", []] },
                                        as: "o",
                                        cond: { $ne: ["$$o.cancelledAt", null] }
                                    }
                                }
                            },
                        }
                    }
                }
            },
            {
                $project: {
                    month: "$_id.month",
                    year: "$_id.year",
                    totalSales: 1,
                    refundAmount: 1,
                    metaSpend: 1,
                    metaSalesSpend: 1,
                    metaSalesRevenue: 1,
                    googleSpend: 1,
                    totalSpend: 1,
                    dailyMetrics: {
                        $sortArray: {
                            input: "$dailyMetrics",
                            sortBy: { date: -1 }
                        }
                    }
                }
            },
            { $sort: { year: -1, month: -1 } }
        ]);

        if (!metrics || metrics.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'No data found for the selected date range.'
            });
        }

        res.status(200).json({ success: true, data: metrics });

    } catch (error) {
        console.error("Error fetching metrics by ID:", error);
        res.status(500).json({ success: false, message: "Server error", error: error.message });
    }
};


/**
 * Per-day order breakdown behind a single row of the metrics table.
 *
 * Served on demand rather than inside getMetricsbyID: a year of daily rows
 * with every order inlined would be a multi-megabyte response on a busy store.
 *
 * sum(amount) - sum(refunded) is exactly how the day's totalSales was built,
 * so the returned totals reconcile with the row the user expanded.
 */
/**
 * One day's orders plus the totals they add up to.
 * sum(amount) - sum(refunded) is exactly how that day's totalSales was built,
 * so netSales should equal storedTotalSales; a gap means the day was last
 * synced before per-order detail was recorded.
 */
const summariseDayOrders = (metric) => {
    const orders = Array.isArray(metric.orders) ? metric.orders : [];
    const grossAmount = orders.reduce((sum, o) => sum + (o.amount || 0), 0);
    const refundedAmount = orders.reduce((sum, o) => sum + (o.refunded || 0), 0);

    // Tally of GoKwik's RTO risk tags for the day. `untagged` covers orders
    // placed outside the GoKwik checkout as well as any synced before the tag
    // was being stored, so the four always sum to orderCount.
    const riskCounts = { high: 0, medium: 0, low: 0, untagged: 0 };
    orders.forEach(o => {
        const key = typeof o.riskLevel === 'string' ? o.riskLevel.toLowerCase() : '';
        if (key === 'high' || key === 'medium' || key === 'low') riskCounts[key]++;
        else riskCounts.untagged++;
    });

    return {
        date: metric.date,
        orders,
        orderCount: orders.length,
        cancelledCount: orders.filter(o => o.cancelledAt).length,
        riskCounts,
        grossAmount: Number(grossAmount.toFixed(2)),
        refundedAmount: Number(refundedAmount.toFixed(2)),
        netSales: Number((grossAmount - refundedAmount).toFixed(2)),
        storedTotalSales: metric.totalSales
    };
};

export const getDailyOrderBreakdown = async (req, res) => {
    const { brandId } = req.params;
    const { date } = req.query;

    try {
        if (!date) {
            return res.status(400).json({ success: false, message: 'date is required (YYYY-MM-DD)' });
        }

        const dayStart = new Date(`${date}T00:00:00.000Z`);
        if (Number.isNaN(dayStart.getTime())) {
            return res.status(400).json({ success: false, message: 'Invalid date format. Expected YYYY-MM-DD.' });
        }
        const dayEnd = new Date(dayStart);
        dayEnd.setUTCHours(23, 59, 59, 999);

        const metric = await AdMetrics.findOne({
            brandId: new mongoose.Types.ObjectId(String(brandId)),
            date: { $gte: dayStart, $lte: dayEnd }
        }).select('date totalSales orders').lean();

        if (!metric) {
            return res.status(404).json({ success: false, message: 'No metrics found for that date.' });
        }

        res.status(200).json({ success: true, data: summariseDayOrders(metric) });
    } catch (error) {
        console.error("Error fetching daily order breakdown:", error);
        res.status(500).json({ success: false, message: "Server error", error: error.message });
    }
};


/**
 * Every day's order breakdown across a range, for the spreadsheet export.
 * One request rather than the per-day endpoint called once per date, which
 * would be hundreds of round trips over a year-long range.
 */
export const getOrderBreakdownRange = async (req, res) => {
    const { brandId } = req.params;
    const { startDate, endDate } = req.query;

    try {
        if (!startDate || !endDate) {
            return res.status(400).json({ success: false, message: 'startDate and endDate are required (YYYY-MM-DD)' });
        }

        const rangeStart = new Date(`${startDate}T00:00:00.000Z`);
        const rangeEnd = new Date(`${endDate}T00:00:00.000Z`);
        if (Number.isNaN(rangeStart.getTime()) || Number.isNaN(rangeEnd.getTime())) {
            return res.status(400).json({ success: false, message: 'Invalid date format. Expected YYYY-MM-DD.' });
        }
        if (rangeStart > rangeEnd) {
            return res.status(400).json({ success: false, message: 'startDate must not be after endDate.' });
        }
        rangeEnd.setUTCHours(23, 59, 59, 999);

        const metrics = await AdMetrics.find({
            brandId: new mongoose.Types.ObjectId(String(brandId)),
            date: { $gte: rangeStart, $lte: rangeEnd }
        })
            .select('date totalSales orders')
            .sort({ date: 1 })
            .lean();

        // Days with no recorded orders are left out rather than returned empty:
        // the export has nothing to write for them.
        const days = metrics.map(summariseDayOrders).filter(day => day.orderCount > 0);

        res.status(200).json({
            success: true,
            data: {
                days,
                dayCount: days.length,
                orderCount: days.reduce((sum, d) => sum + d.orderCount, 0)
            }
        });
    } catch (error) {
        console.error("Error fetching order breakdown range:", error);
        res.status(500).json({ success: false, message: "Server error", error: error.message });
    }
};
