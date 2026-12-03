import mongoose from 'mongoose';

const admetricsSchema = new mongoose.Schema({
    brandId: { type: mongoose.Schema.Types.ObjectId, ref: 'Brand', required: true }, 
    date: { type: Date, required: true },
    
    // Shopify metrics
    totalSales: { type: Number, default: 0},      // Gross revenue
    refundAmount: { type: Number, default: 0},    // Total refunds (net = totalSales - refundAmount)
    codOrderCount: { type: Number, default: 0 },  // Number of COD orders
    prepaidOrderCount: { type: Number, default: 0 }, // Number of prepaid orders

    // Per-order detail for orders cancelled against this date.
    // Listed on the order's placed date, which is where the deduction lands.
    // `amount` is the order value; `deducted` is what actually came off sales.
    cancelledOrders: {
        type: [{
            _id: false,
            orderId: { type: String },
            orderNumber: { type: String },
            placedAt: { type: Date },
            cancelledAt: { type: Date },
            amount: { type: Number, default: 0 },
            deducted: { type: Number, default: 0 }
        }],
        default: []
    },
    
    // Ad platform metrics
    metaSpend: { type: Number, default: 0 }, 
    metaRevenue: { type: Number, default: 0 },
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
