const mongoose = require('mongoose');
// "Notify me when back in stock" subscription.
const stockAlertSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    email: { type: String, required: true, lowercase: true, trim: true },
    notifiedAt: { type: Date, default: null }
  },
  { timestamps: true }
);
stockAlertSchema.index({ product: 1, email: 1 }, { unique: true });
module.exports = mongoose.model('StockAlert', stockAlertSchema);
