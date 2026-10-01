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
    category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: true },
    brand: { type: String, default: 'Generic', trim: true },
    sku: { type: String, required: true, unique: true },
    stock: { type: Number, default: 0, min: 0 },
    images: [{ type: String }],
    colors: [{ type: String }],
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
