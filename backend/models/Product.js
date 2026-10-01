const mongoose = require('mongoose');

const specSchema = new mongoose.Schema(
  { key: String, value: String },
  { _id: false }
);

const variantSchema = new mongoose.Schema(
  {
    color: { type: String, default: '' },
    size: { type: String, default: '' },
    stock: { type: Number, default: 0, min: 0 },
    sku: { type: String, default: '' }
  },
  { _id: false }
);

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true },
    description: { type: String, required: true },
    shortDescription: { type: String, default: '' },
    price: { type: Number, required: true, min: 0 },
    discountPrice: { type: Number, min: 0, default: null },
    // Scheduled sale: discountPrice above is the price that is LIVE now. saleDiscountPrice +
    // saleStart/saleEnd describe a planned sale that utils/sales.js switches on/off automatically.
    saleDiscountPrice: { type: Number, min: 0, default: null },
    saleStart: { type: Date, default: null },
    saleEnd: { type: Date, default: null },
    saleActive: { type: Boolean, default: false },
    costPrice: { type: Number, min: 0, default: 0 },
    warehouse: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', default: null },
    category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: true },
    brand: { type: String, default: 'Generic', trim: true },
    sku: { type: String, required: true, unique: true },
    stock: { type: Number, default: 0, min: 0 },
    images: [{ type: String }],
    colors: [{ type: String }],
    // One picture per color (optional) — e.g. the Yellow strap photo for a "Yellow" color.
    // Falls back to images[0] for any color that doesn't have one (see utils/helpers.js colorImageFor).
    colorImages: [{ color: String, image: String, _id: false }],
    sizes: [{ type: String }],
    variants: [variantSchema],
    specifications: [specSchema],
    tags: [{ type: String, lowercase: true }],
    rating: { type: Number, default: 0, min: 0, max: 5 },
    numReviews: { type: Number, default: 0 },
    isFeatured: { type: Boolean, default: false },
    isBestSeller: { type: Boolean, default: false },
    isNewArrival: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    soldCount: { type: Number, default: 0 }
  },
  { timestamps: true }
);

// Inventory history + back-in-stock alerts, for EVERY code path that saves a product
// (checkout, cancel, edit, quick stock update, CSV import). Callers may set
// product.$locals.stockReason / product.$locals.stockUser first for a clearer history entry.
productSchema.post('init', function (doc) {
  doc.$locals._origStock = doc.stock;
});
productSchema.post('save', async function (doc) {
  try {
    const isNewDoc = doc.$locals._origStock === undefined;
    const before = isNewDoc ? 0 : doc.$locals._origStock;
    const after = doc.stock;
    doc.$locals._origStock = after;
    if (before === after) return;
    const StockMovement = require('./StockMovement');
    await StockMovement.create({
      product: doc._id,
      productName: doc.name,
      sku: doc.sku,
      before,
      after,
      change: after - before,
      reason: doc.$locals.stockReason || (isNewDoc ? 'Initial stock' : 'Stock updated'),
      user: doc.$locals.stockUser || null,
      warehouse: doc.warehouse || null
    });
    doc.$locals.stockReason = undefined;
    if (before <= 0 && after > 0) {
      require('../utils/stockAlerts').notifyBackInStock(doc).catch((e) => console.error('[stock-alerts]', e.message));
    }
  } catch (e) {
    console.error('[stock-history]', e.message);
  }
});

productSchema.index({ name: 'text', description: 'text', brand: 'text', tags: 'text' });

productSchema.virtual('effectivePrice').get(function () {
  return this.discountPrice && this.discountPrice < this.price ? this.discountPrice : this.price;
});

productSchema.virtual('discountPercent').get(function () {
  if (!this.discountPrice || this.discountPrice >= this.price) return 0;
  return Math.round(((this.price - this.discountPrice) / this.price) * 100);
});

productSchema.set('toJSON', { virtuals: true });
productSchema.set('toObject', { virtuals: true });

// Find stock for a given color/size combo; falls back to overall stock if no variants defined.
productSchema.methods.stockFor = function (color, size) {
  if (!this.variants || this.variants.length === 0) return this.stock;
  const match = this.variants.find(
    (v) => (v.color || '') === (color || '') && (v.size || '') === (size || '')
  );
  return match ? match.stock : 0;
};

module.exports = mongoose.model('Product', productSchema);
