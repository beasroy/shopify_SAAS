import mongoose from 'mongoose';

const brandSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    unique: true 
  },
  fbAdAccounts: [{
    type: String, 
  }],
  googleAdAccount: [
    {clientId: { type: String }, managerId: { type: String }}
  ],
  ga4Account: {
    PropertyID: {
      type: String,
    },
    default: {} 
  },
  shopifyAccount: {
    shopName: {
      type: String,
    },
    shopifyAccessToken: {
      type: String,
    },
    shopId:{
      type: Number
    },
    currency: {
      type: String
    },
    primaryDomain: {
      type: String
    },
    // --- Expiring offline access tokens (Shopify, mandatory April 1 2027) ---
    // Shopify is retiring permanent offline tokens. An expiring token comes as a
    // pair: a short-lived access token plus a refresh token that rotates on every
    // use. See utils/shopifyTokens.js for the refresh logic.
    shopifyRefreshToken: {
      type: String,
    },
    // When shopifyAccessToken stops working. Absent on legacy permanent tokens.
    accessTokenExpiresAt: {
      type: Date,
    },
    // When shopifyRefreshToken stops working (90 days, reset on every refresh).
    // If this passes unused, the merchant has to reinstall/reauthorise.
    refreshTokenExpiresAt: {
      type: Date,
    },
    // permanent    - legacy non-expiring token, not migrated yet
    // expiring     - migrated; refresh token present
    // unmigratable - Shopify refused to exchange it (not an offline token issued
    //                to this app, e.g. pasted in by hand from a merchant's own
    //                custom app). Needs a fresh OAuth install to fix.
    tokenType: {
      type: String,
      enum: ['permanent', 'expiring', 'unmigratable'],
    },
    // Set when the refresh token is dead and only a merchant reinstall can fix it.
    needsReauth: {
      type: Boolean,
      default: false,
    },
    tokenUpdatedAt: {
      type: Date,
    },
  },
  googleAdsRefreshToken: { type: String }, 
  googleAnalyticsRefreshToken: { type: String },   
  fbAccessToken: {type: String},
  igAccessToken: {type: String},
  igAccountIds: [{ type: String }],
  followedBrands: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ScrapedBrand'
  }],
  customLabel: {
    type: String,
    default: ""
  }
}, {
  timestamps: true 
});

const Brand = mongoose.model('Brand', brandSchema);

export default Brand;