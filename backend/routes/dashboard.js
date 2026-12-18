const express = require('express');
const router = express.Router();
const multer = require('multer');
const upload = require('../config/upload');
const { fileUrl, deleteUploadedImage } = upload;
const { slugify, generateSku } = require('../utils/helpers');
const { invalidateSettingsCache, getCachedSettings } = require('../utils/settingsCache');
const { toCsv } = require('../utils/csv');
const { streamReportsPdf } = require('../utils/pdf-report');
const { sendOrderStatusEmail, sendAdminChangeNotification } = require('../utils/mailer');
const { sendOrderStatusMessage } = require('../utils/notify');
const { awardOnDelivery, reverseOrderPoints } = require('../utils/loyalty');
const Rider = require('../models/Rider');
const { isStrongPassword, STRONG_PASSWORD_HINT } = require('../utils/password');
const Warehouse = require('../models/Warehouse');

const Product = require('../models/Product');
const Category = require('../models/Category');
const Order = require('../models/Order');
const User = require('../models/User');
const Review = require('../models/Review');
const Comment = require('../models/Comment');
const Coupon = require('../models/Coupon');
const Notification = require('../models/Notification');
const Activity = require('../models/Activity');
const Setting = require('../models/Setting');
const { recalcRating } = require('./reviews');
const { TZ, dateStr } = require('../utils/time');

const PAGE_SIZE = 15;

// Wraps upload.array() so image errors (wrong file type, file too big, etc.)
// show a friendly flash message and send the person back, instead of a raw 500 crash.
function safeImageUpload(fieldName, maxCount) {
  const middleware = upload.array(fieldName, maxCount);
  return (req, res, next) => {
    middleware(req, res, (err) => {
      if (err) {
        let message = 'There was a problem with the uploaded image(s). Please try again.';
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') message = 'One of your images is larger than 5MB. Please use a smaller file.';
          else if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') message = `You can upload at most ${maxCount} images at a time.`;
        } else if (err.message) {
          message = err.message + ' (Allowed formats: JPG, PNG, WEBP, GIF — HEIC/HEIF photos from iPhones are not supported; convert or screenshot them first, or use the Image URL field instead.)';
        }
        req.flash('error', message);
        return res.redirect('back');
      }
      next();
    });
  };
}

// Product create/edit uploads a variable number of files: the general "images" gallery
// PLUS one optional file per color row (colorImageFile_0, colorImageFile_1, ...). The row
// count is dynamic (depends on how many colors the admin typed), so upload.fields() with a
// fixed field list won't work — upload.any() accepts any field name and keeps each file's
// original fieldname on req.files, which the handlers below use to sort them back out.
function safeProductUpload() {
  const middleware = upload.any();
  return (req, res, next) => {
    middleware(req, res, (err) => {
      if (err) {
        let message = 'There was a problem with the uploaded image(s). Please try again.';
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') message = 'One of your images is larger than 5MB. Please use a smaller file.';
        } else if (err.message) {
          message = err.message + ' (Allowed formats: JPG, PNG, WEBP, GIF — HEIC/HEIF photos from iPhones are not supported; convert or screenshot them first, or use the Image URL field instead.)';
        }
        req.flash('error', message);
        return res.redirect('back');
      }
      next();
    });
  };
}

/** Builds { color, image } rows from the dynamically-indexed colorImageColor_N / colorImageFile_N
 *  / colorImageExisting_N fields the product form submits (see buildColorImageRows() in form.ejs). */
function parseColorImages(body, files) {
  const uploadedByIndex = {};
  (files || [])
    .filter((f) => f.fieldname.startsWith('colorImageFile_'))
    .forEach((f) => { uploadedByIndex[f.fieldname.split('_')[1]] = fileUrl(f); });

  const rows = [];
  Object.keys(body)
    .filter((k) => k.startsWith('colorImageColor_'))
    .forEach((k) => {
      const idx = k.split('_')[1];
      const color = (body[k] || '').trim();
      const image = uploadedByIndex[idx] || (body['colorImageExisting_' + idx] || '').trim();
      if (color && image) rows.push({ color, image });
    });
  return rows;
}

function canManageCatalog(role) {
  return role === 'admin' || role === 'manager';
}
function canManageUsers(role) {
  return role === 'admin';
}
function canManageCoupons(role) {
  return role === 'admin';
}
function guard(check) {
  return (req, res, next) => {
    if (!check(req.user.role)) return res.status(403).render('errors/403', { title: 'Forbidden' });
    next();
  };
}
async function log(req, action, details = '') {
  try {
    await Activity.create({ user: req.user._id, action, details });
  } catch (e) {
    /* non-critical */
  }
  // Real email: notify the store admin whenever admin/manager/staff makes a change.
  sendAdminChangeNotification({
    actorName: req.user.name,
    actorRole: req.user.role,
    action,
    details
  }).catch((e) => console.error('[dashboard] admin notify email failed:', e.message));
}

/* ---------------------------- DASHBOARD HOME ---------------------------- */
router.get('/', async (req, res, next) => {
  try {
    const role = req.user.role;
    const settings = await Setting.getSettings();

    const [totalRevenueAgg, totalOrders, totalProducts, totalCustomers, totalStaff, pendingOrders, lowStock] =
      await Promise.all([
        Order.aggregate([
          { $match: { paymentStatus: 'paid' } },
          { $group: { _id: null, total: { $sum: '$total' } } }
        ]),
        Order.countDocuments(),
        Product.countDocuments(),
        User.countDocuments({ role: 'customer' }),
        User.countDocuments({ role: { $in: ['staff', 'manager'] } }),
        Order.countDocuments({ status: 'pending' }),
        Product.countDocuments({ stock: { $lte: settings.lowStockThreshold, $gt: 0 } })
      ]);

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todaySalesAgg = await Order.aggregate([
      { $match: { createdAt: { $gte: todayStart } } },
      { $group: { _id: null, total: { $sum: '$total' }, count: { $sum: 1 } } }
    ]);

    // 30 days of daily data (zero-filled) for the dashboard charts + sparklines. Days are bucketed
    // in the store timezone so "today" matches what the shop owner sees on their clock.
    const SERIES_DAYS = 30;
    const seriesStart = new Date();
    seriesStart.setDate(seriesStart.getDate() - (SERIES_DAYS - 1));
    seriesStart.setHours(0, 0, 0, 0);
    const dayKey = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: TZ() } };
    const [orderSeriesAgg, customerSeriesAgg, productSeriesAgg] = await Promise.all([
      Order.aggregate([
        { $match: { createdAt: { $gte: seriesStart } } },
        { $group: { _id: dayKey, revenue: { $sum: '$total' }, orders: { $sum: 1 } } }
      ]),
      User.aggregate([
        { $match: { role: 'customer', createdAt: { $gte: seriesStart } } },
        { $group: { _id: dayKey, n: { $sum: 1 } } }
      ]),
      Product.aggregate([
        { $match: { createdAt: { $gte: seriesStart } } },
        { $group: { _id: dayKey, n: { $sum: 1 } } }
      ])
    ]);
    const byDay = (agg, field) => Object.fromEntries(agg.map((d) => [d._id, d[field]]));
    const revMap = byDay(orderSeriesAgg, 'revenue');
    const ordMap = byDay(orderSeriesAgg, 'orders');
    const custMap = byDay(customerSeriesAgg, 'n');
    const prodMap = byDay(productSeriesAgg, 'n');
    const series = { dates: [], revenue: [], orders: [], customers: [], products: [] };
    for (let i = 0; i < SERIES_DAYS; i++) {
      const d = new Date(seriesStart);
      d.setDate(d.getDate() + i);
      const key = dateStr(d);
      series.dates.push(key);
      series.revenue.push(Math.round((revMap[key] || 0) * 100) / 100);
      series.orders.push(ordMap[key] || 0);
      series.customers.push(custMap[key] || 0);
      series.products.push(prodMap[key] || 0);
    }
    const revenueOverTime = series.dates.map((d, i) => ({ _id: d, revenue: series.revenue[i], orders: series.orders[i] }));

    const salesByCategory = await Order.aggregate([
      { $unwind: '$items' },
      { $lookup: { from: 'products', localField: 'items.product', foreignField: '_id', as: 'p' } },
      { $unwind: '$p' },
      { $lookup: { from: 'categories', localField: 'p.category', foreignField: '_id', as: 'c' } },
      { $unwind: '$c' },
      { $group: { _id: '$c.name', total: { $sum: '$items.lineTotal' } } },
      { $sort: { total: -1 } },
      { $limit: 6 }
    ]);

    const topProducts = await Product.find().sort({ soldCount: -1 }).limit(5).lean();
    const recentOrders = await Order.find()
      .populate('customer', 'name email')
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();
    const recentCustomers = await User.find({ role: 'customer' }).sort({ createdAt: -1 }).limit(5).lean();
    const recentReviews = await Review.find().populate('user', 'name').populate('product', 'name images').sort({ createdAt: -1 }).limit(5).lean();
    const lowStockProducts = await Product.find({ stock: { $lte: settings.lowStockThreshold } })
      .sort({ stock: 1 })
      .limit(5)
      .lean();

    let assignedOrders = [];
    if (role === 'staff') {
      assignedOrders = await Order.find({ assignedStaff: req.user._id, status: { $nin: ['delivered', 'cancelled'] } })
        .populate('customer', 'name')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean();
    }

    // --- Extra data for the premium admin dashboard (donut chart, inventory chart, trends, activity feed) ---
    const weekStart = new Date();
    weekStart.setDate(weekStart.getDate() - 6);
    weekStart.setHours(0, 0, 0, 0);
    const prevWeekStart = new Date(weekStart);
    prevWeekStart.setDate(prevWeekStart.getDate() - 7);

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const lastMonthStart = new Date(monthStart);
    lastMonthStart.setMonth(lastMonthStart.getMonth() - 1);
    const lastMonthEnd = new Date(monthStart);
    lastMonthEnd.setMilliseconds(-1);

    const [
      ordersByStatusAgg,
      inventoryByCategoryAgg,
      thisWeekAgg,
      prevWeekAgg,
      thisWeekCustomers,
      prevWeekCustomers,
      thisMonthAgg,
      lastMonthAgg,
      recentActivity
    ] = await Promise.all([
      Order.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Product.aggregate([
        { $lookup: { from: 'categories', localField: 'category', foreignField: '_id', as: 'c' } },
        { $unwind: { path: '$c', preserveNullAndEmptyArrays: true } },
        { $group: { _id: { $ifNull: ['$c.name', 'Uncategorised'] }, totalStock: { $sum: '$stock' }, products: { $sum: 1 } } },
        { $sort: { totalStock: -1 } },
        { $limit: 8 }
      ]),
      Order.aggregate([{ $match: { createdAt: { $gte: weekStart } } }, { $group: { _id: null, revenue: { $sum: '$total' }, orders: { $sum: 1 } } }]),
      Order.aggregate([{ $match: { createdAt: { $gte: prevWeekStart, $lt: weekStart } } }, { $group: { _id: null, revenue: { $sum: '$total' }, orders: { $sum: 1 } } }]),
      User.countDocuments({ role: 'customer', createdAt: { $gte: weekStart } }),
      User.countDocuments({ role: 'customer', createdAt: { $gte: prevWeekStart, $lt: weekStart } }),
      Order.aggregate([{ $match: { createdAt: { $gte: monthStart } } }, { $group: { _id: null, revenue: { $sum: '$total' } } }]),
      Order.aggregate([{ $match: { createdAt: { $gte: lastMonthStart, $lte: lastMonthEnd } } }, { $group: { _id: null, revenue: { $sum: '$total' } } }]),
      Activity.find().populate('user', 'name role').sort({ createdAt: -1 }).limit(6).lean()
    ]);

    function pctChange(current, previous) {
      if (!previous) return current > 0 ? 100 : 0;
      return Math.round(((current - previous) / previous) * 100);
    }

    const thisWeek = { revenue: thisWeekAgg[0]?.revenue || 0, orders: thisWeekAgg[0]?.orders || 0 };
    const prevWeek = { revenue: prevWeekAgg[0]?.revenue || 0, orders: prevWeekAgg[0]?.orders || 0 };

    const trends = {
      revenue: pctChange(thisWeek.revenue, prevWeek.revenue),
      orders: pctChange(thisWeek.orders, prevWeek.orders),
      customers: pctChange(thisWeekCustomers, prevWeekCustomers)
    };

    const salesSummary = {
      today: todaySalesAgg[0]?.total || 0,
      thisWeek: thisWeek.revenue,
      thisMonth: thisMonthAgg[0]?.revenue || 0,
      lastMonth: lastMonthAgg[0]?.revenue || 0
    };

    const ordersByStatus = ordersByStatusAgg.reduce((acc, o) => ({ ...acc, [o._id]: o.count }), {});

    res.render('admin/dashboard', {
      title: 'Dashboard',
      stats: {
        totalRevenue: totalRevenueAgg[0]?.total || 0,
        totalOrders,
        totalProducts,
        totalCustomers,
        totalStaff,
        pendingOrders,
        lowStock,
        todaySales: todaySalesAgg[0]?.total || 0,
        todayOrders: todaySalesAgg[0]?.count || 0
      },
      revenueOverTime,
      series,
      salesByCategory,
      topProducts,
      recentOrders,
      recentCustomers,
      recentReviews,
      lowStockProducts,
      assignedOrders,
      ordersByStatus,
      inventoryByCategory: inventoryByCategoryAgg,
      trends,
      salesSummary,
      recentActivity
    });
  } catch (err) {
    next(err);
  }
});

/* -------------------------------- PRODUCTS ------------------------------- */
router.get('/products', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const filter = {};
    if (req.query.q) filter.$text = { $search: req.query.q };
    if (req.query.category) filter.category = req.query.category;
    if (req.query.stock === 'low') filter.stock = { $lte: 10, $gt: 0 };
    if (req.query.stock === 'out') filter.stock = { $lte: 0 };

    const [products, total, categories] = await Promise.all([
      Product.find(filter)
        .populate('category')
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .lean(),
      Product.countDocuments(filter),
      Category.find().lean()
    ]);

    res.render('admin/products/list', {
      title: 'Products',
      products,
      categories,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      query: req.query,
      canEdit: canManageCatalog(req.user.role)
    });
  } catch (err) {
    next(err);
  }
});

// CSV export — respects the same filters as the products list, but exports every
// matching row rather than just the current page.
router.get('/products/export.csv', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.q) filter.$text = { $search: req.query.q };
    if (req.query.category) filter.category = req.query.category;
    if (req.query.stock === 'low') filter.stock = { $lte: 10, $gt: 0 };
    if (req.query.stock === 'out') filter.stock = { $lte: 0 };

    const products = await Product.find(filter).populate('category').sort({ createdAt: -1 }).lean();

    const csv = toCsv(
      [
        { label: 'Name', key: 'name' },
        { label: 'SKU', key: 'sku' },
        { label: 'Category', value: (p) => (p.category ? p.category.name : '') },
        { label: 'Brand', key: 'brand' },
        { label: 'Price', key: 'price' },
        { label: 'Discount price', value: (p) => p.discountPrice || '' },
        { label: 'Stock', key: 'stock' },
        { label: 'Active', value: (p) => (p.isActive ? 'Yes' : 'No') },
        { label: 'Rating', value: (p) => p.rating || 0 },
        { label: 'Reviews', value: (p) => p.numReviews || 0 },
        { label: 'Created', value: (p) => new Date(p.createdAt).toISOString().slice(0, 10) }
      ],
      products
    );

    await log(req, 'products_exported_csv', `${products.length} row(s)`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="products-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

router.get('/products/new', guard(canManageCatalog), async (req, res, next) => {
  try {
    const [categories, warehouses] = await Promise.all([Category.find().lean(), Warehouse.find({ isActive: true }).lean()]);
    res.render('admin/products/form', { title: 'Add product', product: null, categories, warehouses, errors: [] });
  } catch (err) {
    next(err);
  }
});

router.post('/products', guard(canManageCatalog), safeProductUpload(), async (req, res, next) => {
  try {
    const b = req.body;
    const categories = await Category.find().lean();
    const warehouses = await Warehouse.find({ isActive: true }).lean();

    if (!b.name || !b.description || !b.price || !b.category) {
      return res.status(400).render('admin/products/form', {
        title: 'Add product',
        product: b,
        categories,
        warehouses,
        errors: [{ msg: 'Name, description, price and category are required.' }]
      });
    }

    const colors = (b.colors || '').split(',').map((s) => s.trim()).filter(Boolean);
    const sizes = (b.sizes || '').split(',').map((s) => s.trim()).filter(Boolean);
    const tags = (b.tags || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const specKeys = [].concat(b.specKey || []);
    const specValues = [].concat(b.specValue || []);
    const specifications = specKeys
      .map((k, i) => ({ key: k, value: specValues[i] }))
      .filter((s) => s.key);

    let variants = [];
    const variantColors = [].concat(b.variantColor || []);
    const variantSizes = [].concat(b.variantSize || []);
    const variantStocks = [].concat(b.variantStockValue || []);
    if (variantColors.length && variantColors.length === variantSizes.length) {
      // Built from the per-variant grid in the form: each row has its own color/size/stock.
      variants = variantColors.map((c, i) => ({
        color: c,
        size: variantSizes[i] || '',
        stock: Math.max(0, parseInt(variantStocks[i]) || 0),
        sku: generateSku('VAR')
      }));
    } else if (colors.length && sizes.length) {
      // Fallback if the grid wasn't used: every combination gets the same default stock.
      for (const c of colors) {
        for (const s of sizes) {
          variants.push({ color: c, size: s, stock: parseInt(b.variantStock) || 0, sku: generateSku('VAR') });
        }
      }
    }

    const images = (req.files || []).filter((f) => f.fieldname === 'images').map(fileUrl);
    if (b.imageUrls) {
      images.push(...b.imageUrls.split(',').map((s) => s.trim()).filter(Boolean));
    }
    const colorImages = parseColorImages(b, req.files);

    const product = await Product.create({
      name: b.name,
      slug: slugify(b.name) + '-' + Math.random().toString(36).slice(2, 6),
      description: b.description,
      colorImages,
      shortDescription: b.shortDescription || '',
      price: parseFloat(b.price),
      discountPrice: b.discountPrice ? parseFloat(b.discountPrice) : null,
      costPrice: b.costPrice ? parseFloat(b.costPrice) : 0,
      warehouse: b.warehouse || null,
      saleDiscountPrice: b.saleDiscountPrice ? parseFloat(b.saleDiscountPrice) : null,
      saleStart: b.saleStart ? new Date(b.saleStart) : null,
      saleEnd: b.saleEnd ? new Date(b.saleEnd) : null,
      category: b.category,
      brand: b.brand || 'Generic',
      sku: b.sku || generateSku('PRD'),
      stock: variants.length ? variants.reduce((s, v) => s + v.stock, 0) : parseInt(b.stock) || 0,
      images,
      colors,
      sizes,
      variants,
      specifications,
      tags,
      isFeatured: b.isFeatured === 'on',
      isBestSeller: b.isBestSeller === 'on',
      isNewArrival: b.isNewArrival === 'on'
    });

    await log(req, 'product_added', product.name);
    req.flash('success', 'Product created.');
    res.redirect(`${res.locals.basePath}/products`);
  } catch (err) {
    next(err);
  }
});

router.get('/products/:id/edit', guard(canManageCatalog), async (req, res, next) => {
  try {
    const [product, categories, warehouses] = await Promise.all([
      Product.findById(req.params.id).lean(),
      Category.find().lean(),
      Warehouse.find({ isActive: true }).lean()
    ]);
    if (!product) return res.status(404).render('errors/404', { title: 'Product not found' });
    res.render('admin/products/form', { title: 'Edit product', product, categories, warehouses, errors: [] });
  } catch (err) {
    next(err);
  }
});

router.put('/products/:id', guard(canManageCatalog), safeProductUpload(), async (req, res, next) => {
  try {
    const b = req.body;
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).render('errors/404', { title: 'Product not found' });

    const colors = (b.colors || '').split(',').map((s) => s.trim()).filter(Boolean);
    const sizes = (b.sizes || '').split(',').map((s) => s.trim()).filter(Boolean);
    const tags = (b.tags || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const specKeys = [].concat(b.specKey || []);
    const specValues = [].concat(b.specValue || []);
    const specifications = specKeys.map((k, i) => ({ key: k, value: specValues[i] })).filter((s) => s.key);

    let variants = product.variants;
    const variantColors = [].concat(b.variantColor || []);
    const variantSizes = [].concat(b.variantSize || []);
    const variantStocks = [].concat(b.variantStockValue || []);
    if (variantColors.length && variantColors.length === variantSizes.length) {
      // Built from the per-variant grid in the form: preserves each row's own edited stock,
      // and keeps the existing SKU for any color/size combo that already existed.
      variants = variantColors.map((c, i) => {
        const existing = product.variants.find((v) => v.color === c && v.size === (variantSizes[i] || ''));
        return {
          color: c,
          size: variantSizes[i] || '',
          stock: Math.max(0, parseInt(variantStocks[i]) || 0),
          sku: existing ? existing.sku : generateSku('VAR')
        };
      });
    } else if (colors.length && sizes.length && b.regenerateVariants === 'on') {
      // Fallback path if the grid wasn't used: every combination gets the same default stock.
      variants = [];
      for (const c of colors) {
        for (const s of sizes) {
          const existing = product.variants.find((v) => v.color === c && v.size === s);
          variants.push({
            color: c,
            size: s,
            stock: existing ? existing.stock : parseInt(b.variantStock) || 0,
            sku: existing ? existing.sku : generateSku('VAR')
          });
        }
      }
    }

    const newImages = (req.files || []).filter((f) => f.fieldname === 'images').map(fileUrl);
    const urlImages = b.imageUrls ? b.imageUrls.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const keepImages = [].concat(b.keepImages || []);
    const images = [...keepImages, ...newImages, ...urlImages];
    const colorImages = parseColorImages(b, req.files);

    // Clean up any images that were removed from the product (uploaded ones only —
    // external image URLs are left alone since we don't own that file).
    if (images.length) {
      const removed = product.images.filter((img) => !keepImages.includes(img));
      removed.forEach((img) => deleteUploadedImage(img));
    }

    Object.assign(product, {
      name: b.name,
      description: b.description,
      shortDescription: b.shortDescription || '',
      colorImages,
      price: parseFloat(b.price),
      discountPrice: b.discountPrice ? parseFloat(b.discountPrice) : null,
      costPrice: b.costPrice ? parseFloat(b.costPrice) : product.costPrice,
      warehouse: b.warehouse || null,
      saleDiscountPrice: b.saleDiscountPrice ? parseFloat(b.saleDiscountPrice) : null,
      saleStart: b.saleStart ? new Date(b.saleStart) : null,
      saleEnd: b.saleEnd ? new Date(b.saleEnd) : null,
      category: b.category,
      brand: b.brand || 'Generic',
      stock: variants.length ? variants.reduce((s, v) => s + v.stock, 0) : parseInt(b.stock) || 0,
      images: images.length ? images : product.images,
      colors,
      sizes,
      variants,
      specifications,
      tags,
      isFeatured: b.isFeatured === 'on',
      isBestSeller: b.isBestSeller === 'on',
      isNewArrival: b.isNewArrival === 'on',
      isActive: b.isActive === 'on'
    });
    product.$locals.stockReason = 'Edited in dashboard';
    product.$locals.stockUser = req.user._id;
    await product.save();
    await log(req, 'product_updated', product.name);
    req.flash('success', 'Product updated.');
    res.redirect(`${res.locals.basePath}/products`);
  } catch (err) {
    next(err);
  }
});

router.post('/products/:id/stock', async (req, res, next) => {
  try {
    // Staff can perform quick stock updates without full product edit rights.
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).render('errors/404', { title: 'Product not found' });
    const hasVariantTarget = (req.body.color && req.body.color !== '') || (req.body.size && req.body.size !== '');
    if (hasVariantTarget && product.variants.length > 0) {
      const v = product.variants.find((vv) => vv.color === req.body.color && vv.size === req.body.size);
      if (v) v.stock = Math.max(0, parseInt(req.body.stock) || 0);
      product.stock = product.variants.reduce((s, vv) => s + vv.stock, 0);
    } else {
      product.stock = Math.max(0, parseInt(req.body.stock) || 0);
    }
    await product.save();
    await log(req, 'stock_updated', `${product.name} -> ${product.stock}`);
    req.flash('success', 'Stock updated.');
    res.redirect(`${res.locals.basePath}/products`);
  } catch (err) {
    next(err);
  }
});

router.delete('/products/:id', guard(canManageCatalog), async (req, res, next) => {
  try {
    const product = await Product.findByIdAndDelete(req.params.id);
    if (product && product.images) {
      product.images.forEach((img) => deleteUploadedImage(img));
    }
    await log(req, 'product_deleted', product ? product.name : req.params.id);
    req.flash('success', 'Product deleted.');
    res.redirect(`${res.locals.basePath}/products`);
  } catch (err) {
    next(err);
  }
});

/* ------------------------------- INVENTORY ------------------------------- */
router.get('/inventory', async (req, res, next) => {
  try {
    const settings = await Setting.getSettings();
    const products = await Product.find().populate('category').sort({ stock: 1 }).lean();
    const totalStock = products.reduce((s, p) => s + p.stock, 0);
    const stockValue = products.reduce((s, p) => s + p.stock * p.price, 0);
    const outOfStock = products.filter((p) => p.stock <= 0).length;
    const lowStock = products.filter((p) => p.stock > 0 && p.stock <= settings.lowStockThreshold).length;
    res.render('admin/inventory', {
      title: 'Inventory',
      products,
      totalStock,
      stockValue,
      outOfStock,
      lowStock,
      threshold: settings.lowStockThreshold,
      canEdit: canManageCatalog(req.user.role) || req.user.role === 'staff'
    });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------- CATEGORIES ------------------------------ */
router.get('/categories', guard(canManageCatalog), async (req, res, next) => {
  try {
    const categories = await Category.find().sort({ name: 1 }).lean();
    const counts = await Product.aggregate([{ $group: { _id: '$category', count: { $sum: 1 } } }]);
    categories.forEach((c) => {
      const found = counts.find((x) => String(x._id) === String(c._id));
      c.productCount = found ? found.count : 0;
    });
    res.render('admin/categories', { title: 'Categories', categories, editing: null });
  } catch (err) {
    next(err);
  }
});

router.post('/categories', guard(canManageCatalog), async (req, res, next) => {
  try {
    const { name, description, image } = req.body;
    await Category.create({ name, slug: slugify(name), description, image });
    await log(req, 'category_added', name);
    req.flash('success', 'Category created.');
    res.redirect(`${res.locals.basePath}/categories`);
  } catch (err) {
    next(err);
  }
});

router.put('/categories/:id', guard(canManageCatalog), async (req, res, next) => {
  try {
    const { name, description, image, isActive } = req.body;
    await Category.findByIdAndUpdate(req.params.id, {
      name,
      slug: slugify(name),
      description,
      image,
      isActive: isActive === 'on'
    });
    await log(req, 'category_updated', name);
    req.flash('success', 'Category updated.');
    res.redirect(`${res.locals.basePath}/categories`);
  } catch (err) {
    next(err);
  }
});

router.delete('/categories/:id', guard(canManageCatalog), async (req, res, next) => {
  try {
    const cat = await Category.findByIdAndDelete(req.params.id);
    await log(req, 'category_deleted', cat ? cat.name : req.params.id);
    req.flash('success', 'Category deleted.');
    res.redirect(`${res.locals.basePath}/categories`);
  } catch (err) {
    next(err);
  }
});

/* --------------------------------- ORDERS -------------------------------- */
router.get('/orders', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.q) filter.orderNumber = { $regex: req.query.q, $options: 'i' };
    // Staff only ever see orders an admin/manager has assigned to them.
    if (req.user.role === 'staff') filter.assignedStaff = req.user._id;

    const [orders, total, staffList] = await Promise.all([
      Order.find(filter)
        .populate('customer', 'name email')
        .populate('assignedStaff', 'name')
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .lean(),
      Order.countDocuments(filter),
      User.find({ role: 'staff' }).lean()
    ]);

    res.render('admin/orders/list', {
      title: 'Orders',
      orders,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      query: req.query,
      staffList,
      canAssign: canManageCatalog(req.user.role)
    });
  } catch (err) {
    next(err);
  }
});

// CSV export — same filters as the orders list, all matching rows.
// Registered before /orders/:id so "export.csv" isn't swallowed by the :id param.
router.get('/orders/export.csv', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.q) filter.orderNumber = { $regex: req.query.q, $options: 'i' };
    // Staff only ever see orders an admin/manager has assigned to them.
    if (req.user.role === 'staff') filter.assignedStaff = req.user._id;

    const orders = await Order.find(filter)
      .populate('customer', 'name email')
      .populate('assignedStaff', 'name')
      .sort({ createdAt: -1 })
      .lean();

    const csv = toCsv(
      [
        { label: 'Order number', key: 'orderNumber' },
        { label: 'Tracking number', key: 'trackingNumber' },
        { label: 'Date', value: (o) => new Date(o.createdAt).toISOString().slice(0, 10) },
        { label: 'Customer', value: (o) => (o.customer ? o.customer.name : '') },
        { label: 'Email', value: (o) => (o.customer ? o.customer.email : '') },
        { label: 'Phone', value: (o) => o.shippingAddress.phone || '' },
        { label: 'City', value: (o) => o.shippingAddress.city || '' },
        { label: 'Items', value: (o) => o.items.reduce((n, i) => n + i.quantity, 0) },
        { label: 'Subtotal', key: 'subtotal' },
        { label: 'Discount', key: 'discountAmount' },
        { label: 'Shipping', key: 'shippingFee' },
        { label: 'Tax', key: 'tax' },
        { label: 'Total', key: 'total' },
        { label: 'Payment method', key: 'paymentMethod' },
        { label: 'Payment status', key: 'paymentStatus' },
        { label: 'Status', key: 'status' },
        { label: 'Assigned staff', value: (o) => (o.assignedStaff ? o.assignedStaff.name : '') }
      ],
      orders
    );

    await log(req, 'orders_exported_csv', `${orders.length} row(s)`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="orders-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

router.get('/orders/:id', async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id).populate('customer').populate('assignedStaff', 'name').populate('rider').lean();
    if (!order) return res.status(404).render('errors/404', { title: 'Order not found' });
    // Staff can only open orders assigned to them.
    if (req.user.role === 'staff' && (!order.assignedStaff || String(order.assignedStaff._id) !== String(req.user._id))) {
      return res.status(403).render('errors/403', { title: 'Forbidden' });
    }
    const [staffList, riders] = await Promise.all([
      User.find({ role: 'staff' }).lean(),
      Rider.find({ isActive: true }).lean()
    ]);
    res.render('admin/orders/detail', { title: `Order ${order.orderNumber}`, order, staffList, riders });
  } catch (err) {
    next(err);
  }
});

router.get('/orders/:id/receipt', async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id).lean();
    if (!order) return res.status(404).render('errors/404', { title: 'Order not found' });
    // Staff can only print receipts for orders assigned to them.
    if (req.user.role === 'staff' && (!order.assignedStaff || String(order.assignedStaff) !== String(req.user._id))) {
      return res.status(403).render('errors/403', { title: 'Forbidden' });
    }
    res.render('orders/receipt', { title: `Receipt ${order.orderNumber}`, order, layout: false });
  } catch (err) {
    next(err);
  }
});

router.post('/orders/:id/status', async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).render('errors/404', { title: 'Order not found' });
    // Staff can only update the status of orders assigned to them.
    if (req.user.role === 'staff' && (!order.assignedStaff || String(order.assignedStaff) !== String(req.user._id))) {
      return res.status(403).render('errors/403', { title: 'Forbidden' });
    }
    order.status = req.body.status;
    if (req.body.status === 'delivered') { order.paymentStatus = 'paid'; order.deliveredAt = new Date(); }
    order.statusHistory.push({ status: req.body.status, changedBy: req.user._id, note: req.body.note || '' });
    await order.save();

    if (order.status === 'delivered') {
      awardOnDelivery(order).catch((e) => console.error('[dashboard] loyalty award failed:', e.message));
    } else if (['cancelled', 'returned'].includes(order.status)) {
      reverseOrderPoints(order).catch((e) => console.error('[dashboard] loyalty reverse failed:', e.message));
    }

    await Notification.create({
      recipient: order.customer,
      type: 'order_status',
      message: `Your order ${order.orderNumber} is now "${req.body.status.replace(/_/g, ' ')}".`,
      link: `/orders/${order._id}`
    });

    // Real email: let the customer know their order status changed (with tracking #).
    sendOrderStatusEmail(order).catch((e) => console.error('[dashboard] order status email failed:', e.message));

    // WhatsApp/SMS status update.
    sendOrderStatusMessage(order).catch((e) => console.error('[dashboard] order status message failed:', e.message));

    await log(req, 'order_status_changed', `${order.orderNumber} -> ${req.body.status}`);
    req.flash('success', 'Order status updated.');
    res.redirect(`${res.locals.basePath}/orders/${order._id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/orders/:id/assign', guard(canManageCatalog), async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id);
    order.assignedStaff = req.body.staffId || null;
    order.assignedAt = order.assignedStaff ? new Date() : null;
    await order.save();
    if (order.assignedStaff) {
      await Notification.create({
        recipient: order.assignedStaff,
        type: 'order_assigned',
        message: `You have been assigned order ${order.orderNumber}.`,
        link: `/staff/orders/${order._id}`
      });
    }
    req.flash('success', 'Order assignment updated.');
    res.redirect(`${res.locals.basePath}/orders/${order._id}`);
  } catch (err) {
    next(err);
  }
});

router.post('/orders/:id/rider', guard(canManageCatalog), async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).render('errors/404', { title: 'Order not found' });
    order.rider = req.body.riderId || null;
    await order.save();
    await log(req, 'order_rider_assigned', `${order.orderNumber}`);
    req.flash('success', 'Rider updated.');
    res.redirect(`${res.locals.basePath}/orders/${order._id}`);
  } catch (err) {
    next(err);
  }
});

router.get('/riders', guard(canManageCatalog), async (req, res, next) => {
  try {
    const riders = await Rider.find().sort({ name: 1 }).lean();
    res.render('admin/riders', { title: 'Delivery riders', riders });
  } catch (err) { next(err); }
});
router.post('/riders', guard(canManageCatalog), async (req, res, next) => {
  try {
    const name = (req.body.name || '').trim();
    const phone = (req.body.phone || '').trim();
    if (!name || !phone) { req.flash('error', 'Name and phone are required.'); return res.redirect(`${res.locals.basePath}/riders`); }
    await Rider.create({ name, phone, vehicle: (req.body.vehicle || '').trim() });
    await log(req, 'rider_created', name);
    req.flash('success', 'Rider added.');
    res.redirect(`${res.locals.basePath}/riders`);
  } catch (err) { next(err); }
});
router.post('/riders/:id/toggle', guard(canManageCatalog), async (req, res, next) => {
  try {
    const rider = await Rider.findById(req.params.id);
    if (rider) { rider.isActive = !rider.isActive; await rider.save(); }
    res.redirect(`${res.locals.basePath}/riders`);
  } catch (err) { next(err); }
});

/* ------------------------------- CUSTOMERS -------------------------------- */
router.get('/customers', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const filter = { role: 'customer' };
    if (req.query.q) filter.$or = [
      { name: { $regex: req.query.q, $options: 'i' } },
      { email: { $regex: req.query.q, $options: 'i' } }
    ];
    const [customers, total] = await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
      User.countDocuments(filter)
    ]);
    res.render('admin/customers', {
      title: 'Customers',
      customers,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      query: req.query
    });
  } catch (err) {
    next(err);
  }
});

/* ---------------------------------- USERS --------------------------------- */
router.get('/users', guard(canManageUsers), async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.role) filter.role = req.query.role;
    const users = await User.find(filter).sort({ createdAt: -1 }).lean();
    res.render('admin/users', { title: 'Manage users', users, query: req.query });
  } catch (err) {
    next(err);
  }
});

router.post('/users', guard(canManageUsers), async (req, res, next) => {
  try {
    const { name, email, password, phone, role } = req.body;
    if (!isStrongPassword(password)) {
      req.flash('error', STRONG_PASSWORD_HINT);
      return res.redirect(`${res.locals.basePath}/users`);
    }
    const existing = await User.findOne({ email });
    if (existing) {
      req.flash('error', 'A user with this email already exists.');
      return res.redirect(`${res.locals.basePath}/users`);
    }
    await User.create({ name, email, password, phone, role: role || 'staff' });
    await log(req, 'user_created', `${email} (${role})`);
    req.flash('success', 'User created.');
    res.redirect(`${res.locals.basePath}/users`);
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/role', guard(canManageUsers), async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (String(user._id) === String(req.user._id)) {
      req.flash('error', 'You cannot change your own role.');
      return res.redirect(`${res.locals.basePath}/users`);
    }
    user.role = req.body.role;
    await user.save();
    await log(req, 'user_role_changed', `${user.email} -> ${req.body.role}`);
    req.flash('success', 'User role updated.');
    res.redirect(`${res.locals.basePath}/users`);
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/toggle-active', guard(canManageUsers), async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (String(user._id) === String(req.user._id)) {
      req.flash('error', 'You cannot deactivate your own account.');
      return res.redirect(`${res.locals.basePath}/users`);
    }
    user.isActive = !user.isActive;
    await user.save();
    await log(req, 'user_status_toggled', `${user.email} -> ${user.isActive ? 'active' : 'inactive'}`);
    req.flash('success', `User ${user.isActive ? 'activated' : 'deactivated'}.`);
    res.redirect(`${res.locals.basePath}/users`);
  } catch (err) {
    next(err);
  }
});

/* --------------------------------- REVIEWS -------------------------------- */
router.get('/reviews', async (req, res, next) => {
  try {
    const reviews = await Review.find().populate('user', 'name').populate('product', 'name slug').sort({ createdAt: -1 }).lean();
    res.render('admin/reviews', { title: 'Reviews', reviews });
  } catch (err) {
    next(err);
  }
});

router.post('/reviews/:id/toggle-hide', guard(canManageCatalog), async (req, res, next) => {
  try {
    const review = await Review.findById(req.params.id);
    review.isHidden = !review.isHidden;
    await review.save();
    await recalcRating(review.product);
    req.flash('success', review.isHidden ? 'Review hidden.' : 'Review restored.');
    res.redirect(`${res.locals.basePath}/reviews`);
  } catch (err) {
    next(err);
  }
});

router.delete('/reviews/:id', guard(canManageCatalog), async (req, res, next) => {
  try {
    const review = await Review.findByIdAndDelete(req.params.id);
    if (review) await recalcRating(review.product);
    await log(req, 'review_moderated', 'deleted review');
    req.flash('success', 'Review deleted.');
    res.redirect(`${res.locals.basePath}/reviews`);
  } catch (err) {
    next(err);
  }
});

/* -------------------------------- COMMENTS -------------------------------- */
router.get('/comments', async (req, res, next) => {
  try {
    const comments = await Comment.find().populate('user', 'name').populate('product', 'name slug').sort({ createdAt: -1 }).lean();
    res.render('admin/comments', { title: 'Comments', comments });
  } catch (err) {
    next(err);
  }
});

router.post('/comments/:id/toggle-hide', guard(canManageCatalog), async (req, res, next) => {
  try {
    const comment = await Comment.findById(req.params.id);
    comment.isHidden = !comment.isHidden;
    await comment.save();
    req.flash('success', comment.isHidden ? 'Comment hidden.' : 'Comment restored.');
    res.redirect(`${res.locals.basePath}/comments`);
  } catch (err) {
    next(err);
  }
});

router.delete('/comments/:id', guard(canManageCatalog), async (req, res, next) => {
  try {
    await Comment.findByIdAndDelete(req.params.id);
    await log(req, 'comment_moderated', 'deleted comment');
    req.flash('success', 'Comment deleted.');
    res.redirect(`${res.locals.basePath}/comments`);
  } catch (err) {
    next(err);
  }
});

/* --------------------------------- COUPONS -------------------------------- */
router.get('/coupons', guard(canManageCoupons), async (req, res, next) => {
  try {
    const coupons = await Coupon.find().sort({ createdAt: -1 }).lean();
    res.render('admin/coupons', { title: 'Coupons', coupons });
  } catch (err) {
    next(err);
  }
});

router.post('/coupons', guard(canManageCoupons), async (req, res, next) => {
  try {
    const b = req.body;
    await Coupon.create({
      code: b.code.toUpperCase(),
      discountType: b.discountType,
      discountValue: parseFloat(b.discountValue),
      minOrderAmount: parseFloat(b.minOrderAmount) || 0,
      maxDiscount: b.maxDiscount ? parseFloat(b.maxDiscount) : null,
      expiryDate: new Date(b.expiryDate),
      usageLimit: parseInt(b.usageLimit) || 100
    });
    await log(req, 'coupon_created', b.code);
    req.flash('success', 'Coupon created.');
    res.redirect(`${res.locals.basePath}/coupons`);
  } catch (err) {
    if (err.code === 11000) {
      req.flash('error', 'A coupon with that code already exists.');
      return res.redirect(`${res.locals.basePath}/coupons`);
    }
    next(err);
  }
});

router.post('/coupons/:id/toggle-active', guard(canManageCoupons), async (req, res, next) => {
  try {
    const coupon = await Coupon.findById(req.params.id);
    coupon.isActive = !coupon.isActive;
    await coupon.save();
    await log(req, 'coupon_toggled', `${coupon.code} -> ${coupon.isActive ? 'active' : 'inactive'}`);
    req.flash('success', coupon.isActive ? 'Coupon activated.' : 'Coupon deactivated.');
    res.redirect(`${res.locals.basePath}/coupons`);
  } catch (err) {
    next(err);
  }
});

router.delete('/coupons/:id', guard(canManageCoupons), async (req, res, next) => {
  try {
    const coupon = await Coupon.findByIdAndDelete(req.params.id);
    await log(req, 'coupon_deleted', coupon ? coupon.code : req.params.id);
    req.flash('success', 'Coupon deleted.');
    res.redirect(`${res.locals.basePath}/coupons`);
  } catch (err) {
    next(err);
  }
});

/* --------------------------------- REPORTS -------------------------------- */
/** Runs the reports aggregations for a given range. Shared by the HTML view and the PDF export. */
async function buildReportsData(range) {
  const days = { '7d': 7, '30d': 30, '90d': 90, '365d': 365 }[range] || 30;
  const from = new Date();
  from.setDate(from.getDate() - days);
  const prevFrom = new Date(from);
  prevFrom.setDate(prevFrom.getDate() - days);

  const [salesOverTime, totalAgg, prevTotalAgg, topProducts, topCategories, bestCustomers] = await Promise.all([
    Order.aggregate([
      { $match: { createdAt: { $gte: from } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          revenue: { $sum: '$total' },
          orders: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } }
    ]),
    Order.aggregate([
      { $match: { createdAt: { $gte: from } } },
      { $group: { _id: null, revenue: { $sum: '$total' }, orders: { $sum: 1 }, avg: { $avg: '$total' } } }
    ]),
    Order.aggregate([
      { $match: { createdAt: { $gte: prevFrom, $lt: from } } },
      { $group: { _id: null, revenue: { $sum: '$total' }, orders: { $sum: 1 }, avg: { $avg: '$total' } } }
    ]),
    Order.aggregate([
      { $match: { createdAt: { $gte: from } } },
      { $unwind: '$items' },
      { $group: { _id: '$items.name', qty: { $sum: '$items.quantity' }, revenue: { $sum: '$items.lineTotal' }, image: { $first: '$items.image' } } },
      { $sort: { revenue: -1 } },
      { $limit: 8 }
    ]),
    Order.aggregate([
      { $match: { createdAt: { $gte: from } } },
      { $unwind: '$items' },
      { $lookup: { from: 'products', localField: 'items.product', foreignField: '_id', as: 'p' } },
      { $unwind: '$p' },
      { $lookup: { from: 'categories', localField: 'p.category', foreignField: '_id', as: 'c' } },
      { $unwind: '$c' },
      { $group: { _id: '$c.name', revenue: { $sum: '$items.lineTotal' } } },
      { $sort: { revenue: -1 } },
      { $limit: 8 }
    ]),
    Order.aggregate([
      { $match: { createdAt: { $gte: from } } },
      { $group: { _id: '$customer', total: { $sum: '$total' }, orders: { $sum: 1 } } },
      { $sort: { total: -1 } },
      { $limit: 8 },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
      { $unwind: '$user' }
    ])
  ]);

  function pctChange(current, previous) {
    if (!previous) return current > 0 ? 100 : 0;
    return Math.round(((current - previous) / previous) * 100);
  }

  const summary = totalAgg[0] || { revenue: 0, orders: 0, avg: 0 };
  const prevSummary = prevTotalAgg[0] || { revenue: 0, orders: 0, avg: 0 };
  const trends = {
    revenue: pctChange(summary.revenue, prevSummary.revenue),
    orders: pctChange(summary.orders, prevSummary.orders),
    avg: pctChange(summary.avg || 0, prevSummary.avg || 0)
  };

  const [profitAgg, newCustomers] = await Promise.all([
    Order.aggregate([
      { $match: { createdAt: { $gte: from }, status: { $ne: 'cancelled' } } },
      { $unwind: '$items' },
      { $group: { _id: null, revenue: { $sum: '$items.lineTotal' }, cost: { $sum: { $multiply: ['$items.unitCost', '$items.quantity'] } } } }
    ]),
    User.aggregate([
      { $match: { role: 'customer', createdAt: { $gte: from } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, n: { $sum: 1 } } },
      { $sort: { _id: 1 } }
    ])
  ]);
  const profit = profitAgg[0] || { revenue: 0, cost: 0 };
  const profitData = {
    revenue: profit.revenue,
    cost: profit.cost,
    margin: profit.revenue > 0 ? Math.round(((profit.revenue - profit.cost) / profit.revenue) * 100) : 0
  };

  return {
    salesOverTime,
    summary,
    trends,
    topProducts,
    topCategories,
    bestCustomers,
    profitData,
    newCustomers
  };
}

// PDF export of the sales report. Registered before /reports so the path isn't shadowed.
router.get('/reports/export.pdf', guard(canManageCatalog), async (req, res, next) => {
  try {
    const range = req.query.range || '30d';
    const data = await buildReportsData(range);
    const settings = await getCachedSettings();
    const { currencySymbolFor } = require('../utils/settingsCache');
    const { money } = require('../utils/helpers');

    await log(req, 'reports_exported_pdf', `range: ${range}`);

    streamReportsPdf(res, {
      storeName: settings.storeName || 'Veylo',
      range,
      ...data,
      currencySymbol: currencySymbolFor(settings.currency),
      money
    });
  } catch (err) {
    next(err);
  }
});

router.get('/reports', guard(canManageCatalog), async (req, res, next) => {
  try {
    const range = req.query.range || '30d';
    const data = await buildReportsData(range);

    res.render('admin/reports', {
      title: 'Sales & reports',
      range,
      ...data
    });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------ NOTIFICATIONS ------------------------------ */
router.get('/notifications', async (req, res, next) => {
  try {
    const notifications = await Notification.find({ recipient: req.user._id }).sort({ createdAt: -1 }).limit(50).lean();
    res.render('admin/notifications', { title: 'Notifications', notifications });
  } catch (err) {
    next(err);
  }
});

router.post('/notifications/:id/read', async (req, res, next) => {
  try {
    await Notification.findOneAndUpdate({ _id: req.params.id, recipient: req.user._id }, { isRead: true });
    res.redirect(`${res.locals.basePath}/notifications`);
  } catch (err) {
    next(err);
  }
});

router.post('/notifications/read-all', async (req, res, next) => {
  try {
    await Notification.updateMany({ recipient: req.user._id, isRead: false }, { isRead: true });
    res.redirect(`${res.locals.basePath}/notifications`);
  } catch (err) {
    next(err);
  }
});

/* --------------------------------- ACTIVITY -------------------------------- */
router.get('/activity', guard(canManageCatalog), async (req, res, next) => {
  try {
    const activity = await Activity.find().populate('user', 'name role').sort({ createdAt: -1 }).limit(100).lean();
    res.render('admin/activity', { title: 'Activity log', activity });
  } catch (err) {
    next(err);
  }
});

// Clear the ENTIRE activity log. Registered before the /:id route so "clear-all"
// (with no id) isn't swallowed by it.
router.delete('/activity', guard(canManageCatalog), async (req, res, next) => {
  try {
    const { deletedCount } = await Activity.deleteMany({});
    // Logged after the wipe, so the log isn't left completely empty and there's
    // still a record of who cleared it and when.
    await log(req, 'activity_log_cleared', `${deletedCount} entr${deletedCount === 1 ? 'y' : 'ies'} removed`);
    req.flash('success', `Activity log cleared (${deletedCount} entr${deletedCount === 1 ? 'y' : 'ies'} removed).`);
    res.redirect(`${res.locals.basePath}/activity`);
  } catch (err) {
    next(err);
  }
});

// Delete a single activity log entry.
router.delete('/activity/:id', guard(canManageCatalog), async (req, res, next) => {
  try {
    await Activity.findByIdAndDelete(req.params.id);
    req.flash('success', 'Activity entry deleted.');
    res.redirect(`${res.locals.basePath}/activity`);
  } catch (err) {
    next(err);
  }
});

/* --------------------------------- SETTINGS -------------------------------- */
router.get('/settings', guard(canManageUsers), async (req, res, next) => {
  try {
    const settings = await Setting.getSettings();
    res.render('admin/settings', { title: 'Settings', settings });
  } catch (err) {
    next(err);
  }
});

router.post('/settings', guard(canManageUsers), async (req, res, next) => {
  try {
    const settings = await Setting.getSettings();

    const storeName = (req.body.storeName || '').trim();
    if (!storeName) {
      req.flash('error', 'Store name cannot be empty.');
      return res.redirect(`${res.locals.basePath}/settings`);
    }

    const clamp = (n, min, max, fallback) => (Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback);

    Object.assign(settings, {
      storeName,
      storeEmail: (req.body.storeEmail || '').trim(),
      storePhone: (req.body.storePhone || '').trim(),
      storeAddress: (req.body.storeAddress || '').trim(),
      lowStockThreshold: clamp(parseInt(req.body.lowStockThreshold, 10), 0, 100000, settings.lowStockThreshold),
      freeShippingThreshold: clamp(parseFloat(req.body.freeShippingThreshold), 0, 1000000, settings.freeShippingThreshold),
      taxRate: clamp(parseFloat(req.body.taxRate), 0, 1, settings.taxRate),
      currency: ['USD', 'PKR'].includes(req.body.currency) ? req.body.currency : settings.currency,
      autoAssignOrders: req.body.autoAssignOrders === 'on',
      loyaltyEarnRate: clamp(parseFloat(req.body.loyaltyEarnRate), 0, 100, settings.loyaltyEarnRate),
      loyaltyRedeemValue: clamp(parseFloat(req.body.loyaltyRedeemValue), 0.0001, 10, settings.loyaltyRedeemValue),
      referralBonusPoints: clamp(parseInt(req.body.referralBonusPoints, 10), 0, 100000, settings.referralBonusPoints),
      signupBonusPoints: clamp(parseInt(req.body.signupBonusPoints, 10), 0, 100000, settings.signupBonusPoints),
      returnWindowDays: clamp(parseInt(req.body.returnWindowDays, 10), 0, 365, settings.returnWindowDays)
    });
    await settings.save();
    // Clear the settings cache immediately so the new store name / currency / etc.
    // show up on the very next request everywhere (navbar, footer, emails, PDFs, AI
    // assistant) instead of waiting for the 60s cache TTL to expire.
    invalidateSettingsCache();
    await log(req, 'settings_updated', `Store: ${settings.storeName}, currency: ${settings.currency}, low-stock: ${settings.lowStockThreshold}, tax: ${settings.taxRate}`);
    req.flash('success', 'Settings updated.');
    res.redirect(`${res.locals.basePath}/settings`);
  } catch (err) {
    next(err);
  }
});

/* ------------- Feature modules (each registers its routes on this same router) ------------- */
const helpers = { guard, log, canManageCatalog, canManageUsers, PAGE_SIZE };
require('./dashboard-hiring')(router, helpers);
require('./dashboard-staff')(router, helpers);
require('./dashboard-returns')(router, helpers);

module.exports = router;
