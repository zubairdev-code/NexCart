/**
 * migrate-images-to-cloudinary.js
 * ---------------------------------
 * One-time helper: finds product images still pointing at the local disk
 * (paths like "/uploads/169999-123.jpg") and uploads each one to Cloudinary,
 * then updates the product's `images` array to the new Cloudinary URL.
 *
 * Safe to run more than once — it only touches images that still start with
 * "/uploads/"; anything already on Cloudinary (or an external URL, e.g. from
 * seed data) is left untouched.
 *
 * Usage:
 *   1. Make sure CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET
 *      are set in .env (see .env.example).
 *   2. node scripts/migrate-images-to-cloudinary.js
 */

require('dotenv').config();
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const { cloudinary, isCloudinaryEnabled } = require('../config/cloudinary');
const Product = require('../models/Product');

async function run() {
  if (!isCloudinaryEnabled) {
    console.error(
      '✗ Cloudinary isn\'t configured (CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET missing from .env).\n' +
      '  Set those first — see .env.example — then run this script again.'
    );
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI);
  console.log('Connected to MongoDB.');

  const products = await Product.find({ images: { $regex: '^/uploads/' } });
  console.log(`Found ${products.length} product(s) with at least one local image.\n`);

  let uploaded = 0;
  let skipped = 0;
  let failed = 0;

  for (const product of products) {
    let changed = false;

    for (let i = 0; i < product.images.length; i++) {
      const img = product.images[i];
      if (!img.startsWith('/uploads/')) continue; // already Cloudinary or an external URL

      const localPath = path.join(__dirname, '..', '..', 'frontend', 'public', img);
      if (!fs.existsSync(localPath)) {
        console.warn(`  ⚠ Skipping ${img} — file no longer exists on disk (product: ${product.name})`);
        skipped++;
        continue;
      }

      try {
        const result = await cloudinary.uploader.upload(localPath, {
          folder: 'veylo/products',
          transformation: [{ width: 1600, height: 1600, crop: 'limit' }]
        });
        product.images[i] = result.secure_url;
        changed = true;
        uploaded++;
        console.log(`  ✓ ${product.name}: ${img} -> ${result.secure_url}`);
      } catch (err) {
        failed++;
        console.error(`  ✗ Failed to upload ${img} (product: ${product.name}): ${err.message}`);
      }
    }

    if (changed) await product.save();
  }

  console.log(`\nDone. Uploaded: ${uploaded}, skipped (missing file): ${skipped}, failed: ${failed}.`);
  if (uploaded > 0) {
    console.log('The original files in public/uploads were left in place — safe to delete manually once you\'ve verified the new Cloudinary images look correct on the site.');
  }

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
