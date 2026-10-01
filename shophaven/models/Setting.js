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
