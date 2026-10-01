// One-off migration: adds colorImages to products that already exist in the database (added
// before the "Color images" feature existed), WITHOUT touching orders, users, reviews, or
// anything else — unlike `npm run seed`, which wipes and rebuilds everything from scratch.
//
// Run once from the project root:   node backend/scripts/backfill-color-images.js
//
// For every product that has colors but no colorImages yet, each color is given one of that
// product's own existing gallery photos (cycling through them), so every color shows its own
// picture instead of defaulting to the same one. To set REAL per-color photos instead, edit
// the product from the dashboard (Products -> Edit -> "Color images") any time after this runs.
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const Product = require('../models/Product');

function buildColorImages(colors, images) {
  if (!colors || !colors.length || !images || !images.length) return [];
  return colors.map((color, i) => ({ color, image: images[i % images.length] }));
}

async function main() {
  await connectDB();
  console.log('[backfill] connected. Scanning products...');

  const products = await Product.find({
    colors: { $exists: true, $ne: [] },
    $or: [{ colorImages: { $exists: false } }, { colorImages: { $size: 0 } }]
  });

  console.log(`[backfill] ${products.length} product(s) have colors but no color images yet.`);

  let updated = 0;
  for (const product of products) {
    const colorImages = buildColorImages(product.colors, product.images);
    if (!colorImages.length) continue;
    product.colorImages = colorImages;
    await product.save();
    updated++;
    console.log(`  - ${product.name}: ${colorImages.map((c) => c.color).join(', ')}`);
  }

  console.log(`[backfill] done — updated ${updated} product(s).`);
  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error('[backfill] failed:', err.message);
  process.exit(1);
});
