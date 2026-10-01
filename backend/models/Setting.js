const mongoose = require('mongoose');

const settingSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'store', unique: true },
    storeName: { type: String, default: 'Veylo' },
    storeEmail: { type: String, default: '' },
    storePhone: { type: String, default: '' },
    storeAddress: { type: String, default: '' },
    lowStockThreshold: { type: Number, default: 10 },
    freeShippingThreshold: { type: Number, default: 75 },
    taxRate: { type: Number, default: 0.07 },
    // Auto-assign new orders to the staff member with the fewest open orders.
    autoAssignOrders: { type: Boolean, default: false },
    // Loyalty: points earned per 1 currency unit spent, and what 1 point is worth when redeemed.
    loyaltyEarnRate: { type: Number, default: 1 },
    loyaltyRedeemValue: { type: Number, default: 0.01 },
    referralBonusPoints: { type: Number, default: 200 },
    signupBonusPoints: { type: Number, default: 100 },
    returnWindowDays: { type: Number, default: 7 },
    // 'USD' or 'PKR' -- controls the currency symbol shown throughout the storefront and dashboard.
    currency: { type: String, enum: ['USD', 'PKR'], default: 'USD' }
  },
  { timestamps: true }
);

settingSchema.statics.getSettings = async function () {
  let s = await this.findOne({ key: 'store' });
  if (!s) s = await this.create({ key: 'store' });
  return s;
};

module.exports = mongoose.model('Setting', settingSchema);
