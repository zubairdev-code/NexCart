const express = require('express');
const router = express.Router();
const Product = require('../models/Product');
const Category = require('../models/Category');
const Review = require('../models/Review');
const Comment = require('../models/Comment');
const Order = require('../models/Order');
const { recordView, getRecentIds } = require('../utils/recentlyViewed');

const PAGE_SIZE = 12;

function buildQuery(qs) {
  const query = { isActive: true };

  if (qs.q) {
    query.$text = { $search: qs.q };
  }
  if (qs.category) {
    query.category = qs.category;
  }
  if (qs.brand) {
    query.brand = { $in: [].concat(qs.brand) };
  }
  if (qs.color) {
    query.colors = { $in: [].concat(qs.color) };
  }
  if (qs.size) {
    query.sizes = { $in: [].concat(qs.size) };
  }
  if (qs.minPrice || qs.maxPrice) {
    query.price = {};
    if (qs.minPrice) query.price.$gte = Number(qs.minPrice);
    if (qs.maxPrice) query.price.$lte = Number(qs.maxPrice);
  }
  if (qs.rating) {
    query.rating = { $gte: Number(qs.rating) };
  }
  if (qs.discount === '1') {
    query.discountPrice = { $ne: null };
  }
  if (qs.availability === 'in') {
    query.stock = { $gt: 0 };
  }
  return query;
}

function buildSort(sort) {
  switch (sort) {
    case 'price_asc':
      return { price: 1 };
    case 'price_desc':
      return { price: -1 };
    case 'newest':
      return { createdAt: -1 };
    case 'best_selling':
      return { soldCount: -1 };
    case 'rating':
      return { rating: -1 };
    case 'discount':
      return { discountPrice: 1 };
    default:
      return { createdAt: -1 };
  }
}

// GET /products - listing with filter/sort/search/pagination
router.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const query = buildQuery(req.query);
    const sort = buildSort(req.query.sort);

    const [products, total, categories, brands, colors, sizes] = await Promise.all([
      Product.find(query)
        .sort(sort)
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .populate('category')
        .lean(),
      Product.countDocuments(query),
      Category.find({ isActive: true }).lean(),
      Product.distinct('brand', { isActive: true }),
      Product.distinct('colors', { isActive: true }),
      Product.distinct('sizes', { isActive: true })
    ]);

    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

    res.render('products/list', {
      title: req.query.q ? `Search: ${req.query.q}` : 'Shop all products',
      products,
      categories,
      brands: brands.filter(Boolean).sort(),
      colors: colors.filter(Boolean).sort(),
      sizes: sizes.filter(Boolean).sort(),
      total,
      page,
      totalPages,
      query: req.query
    });
  } catch (err) {
    next(err);
  }
});

// GET /products/search-suggestions - live search (JSON)
router.get('/search-suggestions', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json([]);
  try {
    const products = await Product.find(
      { isActive: true, $text: { $search: q } },
      { score: { $meta: 'textScore' } }
    )
      .sort({ score: { $meta: 'textScore' } })
      .limit(6)
      .select('name slug price discountPrice images')
      .lean();
    res.json(products);
  } catch (err) {
    res.json([]);
  }
});

// GET /products/:slug - product detail
// Product comparison — up to 4 products side by side. Registered before /:slug
// so "compare" isn't mistaken for a product's slug.
router.get('/compare', async (req, res, next) => {
  try {
    const ids = (req.query.ids || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4);

    const products = ids.length ? await Product.find({ _id: { $in: ids } }).populate('category').lean() : [];
    // Preserve the order the user picked them in (Mongo doesn't guarantee $in order).
    products.sort((a, b) => ids.indexOf(String(a._id)) - ids.indexOf(String(b._id)));

    // Union of every spec key across the compared products, so the table has one row per spec
    // even if not every product lists every spec.
    const specKeys = [...new Set(products.flatMap((p) => (p.specifications || []).map((s) => s.key)))];

    res.render('products/compare', { title: 'Compare products', products, specKeys });
  } catch (err) {
    next(err);
  }
});

const StockAlert = require('../models/StockAlert');

router.post('/:id/notify-stock', async (req, res, next) => {
  try {
    const email = req.user ? req.user.email : (req.body.email || '').trim().toLowerCase();
    if (!email) { req.flash('error', 'Please provide an email address.'); return res.redirect('back'); }
    const Product = require('../models/Product');
    const product = await Product.findById(req.params.id).select('name').lean();
    if (!product) return res.status(404).render('errors/404', { title: 'Product not found' });
    await StockAlert.findOneAndUpdate(
      { product: product._id, email },
      { product: product._id, email, user: req.user ? req.user._id : null, notifiedAt: null },
      { upsert: true }
    );
    req.flash('success', `We'll email ${email} when ${product.name} is back in stock.`);
    res.redirect('back');
  } catch (err) {
    next(err);
  }
});

router.get('/:slug', async (req, res, next) => {
  try {
    const product = await Product.findOne({ slug: req.params.slug, isActive: true })
      .populate('category')
      .lean();
    if (!product) {
      return res.status(404).render('errors/404', { title: 'Product not found' });
    }

    const [reviews, comments, related, recentlyViewed] = await Promise.all([
      Review.find({ product: product._id, isHidden: false })
        .populate('user', 'name')
        .sort({ createdAt: -1 })
        .lean(),
      Comment.find({ product: product._id, isHidden: false, parent: null })
        .populate('user', 'name')
        .sort({ createdAt: -1 })
        .lean(),
      Product.find({
        category: product.category?._id,
        _id: { $ne: product._id },
        isActive: true
      })
        .limit(4)
        .lean(),
      Product.find({ _id: { $in: getRecentIds(req, product._id) }, isActive: true }).lean()
    ]);

    // Record this view *after* fetching recentlyViewed, so the current product doesn't show up in its own "recently viewed" row.
    recordView(req, product._id);
    // Keep the "most recently viewed first" order (the DB query above doesn't preserve it).
    const recentOrder = getRecentIds(req, product._id);
    recentlyViewed.sort((a, b) => recentOrder.indexOf(String(a._id)) - recentOrder.indexOf(String(b._id)));

    const commentReplies = await Comment.find({
      parent: { $in: comments.map((c) => c._id) },
      isHidden: false
    })
      .populate('user', 'name')
      .lean();

    comments.forEach((c) => {
      c.replies = commentReplies.filter((r) => String(r.parent) === String(c._id));
    });

    // "Frequently bought together" — based on real order history when there's enough of it;
    // falls back to same-category picks otherwise (avoids an empty section for newer stores/products).
    const coPurchased = await Order.aggregate([
      { $match: { 'items.product': product._id } },
      { $unwind: '$items' },
      { $match: { 'items.product': { $ne: product._id } } },
      { $group: { _id: '$items.product', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 3 }
    ]);
    let frequentlyBoughtTogether = [];
    if (coPurchased.length) {
      frequentlyBoughtTogether = await Product.find({ _id: { $in: coPurchased.map((c) => c._id) }, isActive: true }).lean();
      frequentlyBoughtTogether.sort(
        (a, b) => coPurchased.findIndex((c) => String(c._id) === String(a._id)) - coPurchased.findIndex((c) => String(c._id) === String(b._id))
      );
    }
    if (frequentlyBoughtTogether.length < 2) {
      const fallback = await Product.find({
        category: product.category?._id,
        _id: { $ne: product._id, $nin: frequentlyBoughtTogether.map((p) => p._id) },
        isActive: true
      })
        .limit(3 - frequentlyBoughtTogether.length)
        .lean();
      frequentlyBoughtTogether = frequentlyBoughtTogether.concat(fallback);
    }

    const ratingBuckets = [5, 4, 3, 2, 1].map((star) => ({
      star,
      count: reviews.filter((r) => r.rating === star).length
    }));

    let canReview = false;
    if (req.user) {
      const purchased = await Order.findOne({
        customer: req.user._id,
        status: 'delivered',
        'items.product': product._id
      }).lean();
      if (purchased) {
        const alreadyReviewed = await Review.findOne({
          product: product._id,
          user: req.user._id,
          order: purchased._id
        });
        canReview = !alreadyReviewed;
      }
    }

    res.render('products/detail', {
      title: product.name,
      description: (product.shortDescription || product.description || '').slice(0, 155),
      ogImage: (product.images && product.images[0]) || undefined,
      ogType: 'product',
      product,
      reviews,
      comments,
      related,
      recentlyViewed,
      frequentlyBoughtTogether,
      ratingBuckets,
      canReview
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
