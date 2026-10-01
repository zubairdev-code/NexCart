const mongoose = require('mongoose');
// Inventory history: every change to a product's total stock (sale, cancel, edit, import, ...).
// Written automatically by the Product post-save hook, so no code path can forget to log it.
const stockMovementSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', index: true },
    productName: String,
    sku: String,
    before: Number,
    after: Number,
    change: Number,
    reason: { type: String, default: 'Stock updated' },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    warehouse: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', default: null }
  },
  { timestamps: true }
);
stockMovementSchema.index({ createdAt: -1 });
module.exports = mongoose.model('StockMovement', stockMovementSchema);
