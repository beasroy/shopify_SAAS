import mongoose from 'mongoose';

const admetricsSchema = new mongoose.Schema({
    brandId: { type: mongoose.Schema.Types.ObjectId, ref: 'Brand', required: true }, 
    date: { type: Date, required: true },
    
    // Shopify metrics
    totalSales: { type: Number, default: 0},      // Gross revenue
    refundAmount: { type: Number, default: 0},    // Total refunds (net = totalSales - refundAmount)
    codOrderCount: { type: Number, default: 0 },  // Number of COD orders
    prepaidOrderCount: { type: Number, default: 0 }, // Number of prepaid orders

    // Per-order detail backing this date's totals, for every non-test order
    // placed on it. sum(amount) - sum(refunded) === totalSales for the day.
    // `cancelledAt` is null for orders that were not cancelled.
    // Served on demand by the daily-breakdown endpoint, not by the main
    // metrics aggregate, to keep that response small over long date ranges.
    orders: {
        type: [{
            _id: false,
            orderId: { type: String },
            orderNumber: { type: String },
            placedAt: { type: Date },
            cancelledAt: { type: Date, default: null },
            // Shopify's OrderCancelReason enum; null when not cancelled
            cancelReason: { type: String, default: null },
            // Optional staff note from the cancellation; null when none was written
            cancellationNote: { type: String, default: null },
            amount: { type: Number, default: 0 },
            refunded: { type: Number, default: 0 },
            // Shopify's order tags verbatim, e.g. ["COD", "GoKwik", "Medium Risk"]
            tags: { type: [String], default: [] },
            // "Low" | "Medium" | "High", read off those tags; null when untagged
            riskLevel: { type: String, default: null }
        }],
        default: []
    },
    
    // Ad platform metrics
    metaSpend: { type: Number, default: 0 }, 
    metaRevenue: { type: Number, default: 0 },
    // Same two figures restricted to Sales-objective campaigns, the equivalent
    // of Ads Manager's Objective = Sales filter. Stored alongside the totals
    // rather than replacing them so the dashboard can switch between the two.
    metaSalesSpend: { type: Number, default: 0 },
    metaSalesRevenue: { type: Number, default: 0 },
    googleSpend: { type: Number, default: 0 },
    googleROAS: { type: Number, default: 0 },
    googleSales: { type: Number, default: 0 }, // Purchase conversion value (sales)
    totalSpend: { type: Number, default: 0 },
    grossROI: { type: Number, default: 0 },
}, { timestamps: true }); 

// Prevent duplicate rows per brand per day
admetricsSchema.index({ brandId: 1, date: 1 }, { unique: true });

const AdMetrics = mongoose.model('AdMetrics', admetricsSchema);

export default AdMetrics;
