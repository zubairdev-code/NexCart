const express = require('express');
const router = express.Router();
const Product = require('../models/Product');
const Category = require('../models/Category');

// Dynamic sitemap — home page, categories, and every active product. Search engines fetch this
// on a schedule; keeping it dynamic means it's always in sync with the catalog, no rebuild needed.
router.get('/sitemap.xml', async (req, res, next) => {
  try {
    const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const [categories, products] = await Promise.all([
      Category.find({ isActive: true }).select('_id updatedAt').lean(),
      Product.find({ isActive: true }).select('slug updatedAt').lean()
    ]);

    const urls = [
      { loc: `${appUrl}/`, priority: '1.0' },
      { loc: `${appUrl}/products`, priority: '0.9' },
      ...categories.map((c) => ({ loc: `${appUrl}/products?category=${c._id}`, priority: '0.7', lastmod: c.updatedAt })),
      ...products.map((p) => ({ loc: `${appUrl}/products/${p.slug}`, priority: '0.8', lastmod: p.updatedAt }))
    ];

    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      urls
        .map(
          (u) =>
            `  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${new Date(u.lastmod).toISOString().slice(0, 10)}</lastmod>` : ''}<priority>${u.priority}</priority></url>`
        )
        .join('\n') +
      `\n</urlset>`;

    res.setHeader('Content-Type', 'application/xml');
    res.send(xml);
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const [categories, featured, flashSale, bestSellers, newArrivals, topRated] = await Promise.all([
      Category.find({ isActive: true }).lean(),
      Product.find({ isActive: true, isFeatured: true }).limit(8).lean(),
      Product.find({ isActive: true, discountPrice: { $ne: null } })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
      Product.find({ isActive: true, isBestSeller: true }).limit(8).lean(),
      Product.find({ isActive: true, isNewArrival: true }).sort({ createdAt: -1 }).limit(8).lean(),
      Product.find({ isActive: true }).sort({ rating: -1 }).limit(8).lean()
    ]);

    res.render('home', {
      title: `${res.locals.storeName} — Shop smarter`,
      categories,
      featured,
      flashSale,
      bestSellers,
      newArrivals,
      topRated
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
