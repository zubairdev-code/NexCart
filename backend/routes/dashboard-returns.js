// Return/refund review, delivery riders, and inventory (warehouses + stock history + CSV import).
const Order = require('../models/Order');
const Product = require('../models/Product');
const ReturnRequest = require('../models/ReturnRequest');
const Warehouse = require('../models/Warehouse');
const StockMovement = require('../models/StockMovement');
const { sendReturnStatusEmail } = require('../utils/mailer');
const { reverseOrderPoints } = require('../utils/loyalty');
const Category = require('../models/Category');
const { slugify, generateSku } = require('../utils/helpers');
const { parseProductsCsv } = require('../utils/csv');

module.exports = function registerReturns(router, { guard, log, canManageCatalog, PAGE_SIZE }) {
  const g = guard(canManageCatalog);

  router.get('/returns', g, async (req, res, next) => {
    try {
      const page = Math.max(1, parseInt(req.query.page) || 1);
      const filter = {};
      if (['requested', 'approved', 'rejected', 'refunded'].includes(req.query.status)) filter.status = req.query.status;
      const [requests, total] = await Promise.all([
        ReturnRequest.find(filter).populate('order', 'orderNumber total status').populate('customer', 'name email').sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
        ReturnRequest.countDocuments(filter)
      ]);
      res.render('admin/returns', { title: 'Returns & refunds', requests, total, page, totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)), query: req.query });
    } catch (err) { next(err); }
  });

  router.post('/returns/:id/decide', g, async (req, res, next) => {
    try {
      const rr = await ReturnRequest.findById(req.params.id).populate('order');
      if (!rr) return res.status(404).render('errors/404', { title: 'Return request not found' });
      const back = `${res.locals.basePath}/returns`;
      if (!['approved', 'rejected', 'refunded'].includes(req.body.status)) { req.flash('error', 'Invalid decision.'); return res.redirect(back); }

      rr.status = req.body.status;
      rr.adminNote = (req.body.adminNote || '').trim();
      rr.decidedBy = req.user._id;
      rr.decidedAt = new Date();
      const order = rr.order;

      if (req.body.status === 'refunded') {
        rr.refundAmount = parseFloat(req.body.refundAmount) || order.total;
        order.status = 'returned';
        order.paymentStatus = 'refunded';
        order.statusHistory.push({ status: 'returned', changedBy: req.user._id, note: `Refunded: ${rr.adminNote || 'Return approved'}` });
        // Restock the items (same logic as customer self-cancel in routes/orders.js).
        for (const item of order.items) {
          const product = await Product.findById(item.product);
          if (!product) continue;
          if (product.variants && product.variants.length > 0) {
            const v = product.variants.find((vv) => (vv.color || '') === (item.color || '') && (vv.size || '') === (item.size || ''));
            if (v) v.stock += item.quantity;
          }
          product.stock += item.quantity;
          product.$locals.stockReason = `Restocked — return on order ${order.orderNumber}`;
          product.$locals.stockUser = req.user._id;
          await product.save();
        }
        await order.save();
        reverseOrderPoints(order).catch((e) => console.error('[returns] loyalty reverse failed:', e.message));
      } else {
        await order.save();
      }
      await rr.save();
      await log(req, 'return_' + rr.status, `${order.orderNumber}`);
      sendReturnStatusEmail(rr, order).catch((e) => console.error('[returns] email failed:', e.message));
      req.flash('success', `Return request marked as ${rr.status}.`);
      res.redirect(back);
    } catch (err) { next(err); }
  });

  /* ------------------------------ Warehouses ------------------------------ */
  router.get('/warehouses', g, async (req, res, next) => {
    try {
      const warehouses = await Warehouse.find().sort({ name: 1 }).lean();
      const counts = await Product.aggregate([{ $match: { warehouse: { $ne: null } } }, { $group: { _id: '$warehouse', n: { $sum: 1 } } }]);
      const countOf = {};
      counts.forEach((c) => { countOf[String(c._id)] = c.n; });
      warehouses.forEach((w) => { w.productCount = countOf[String(w._id)] || 0; });
      res.render('admin/warehouses', { title: 'Warehouses', warehouses });
    } catch (err) { next(err); }
  });
  router.post('/warehouses', g, async (req, res, next) => {
    try {
      const name = (req.body.name || '').trim();
      if (!name) { req.flash('error', 'Name is required.'); return res.redirect(`${res.locals.basePath}/warehouses`); }
      await Warehouse.create({ name, code: (req.body.code || '').trim(), address: (req.body.address || '').trim() });
      await log(req, 'warehouse_created', name);
      req.flash('success', 'Warehouse added.');
      res.redirect(`${res.locals.basePath}/warehouses`);
    } catch (err) { next(err); }
  });
  router.post('/warehouses/:id/toggle', g, async (req, res, next) => {
    try {
      const w = await Warehouse.findById(req.params.id);
      if (w) { w.isActive = !w.isActive; await w.save(); }
      res.redirect(`${res.locals.basePath}/warehouses`);
    } catch (err) { next(err); }
  });

  /* ---------------------------- Bulk product import ---------------------------- */
  router.get('/products/import', g, (req, res) => {
    res.render('admin/products/import', { title: 'Import products', result: null });
  });

  router.post('/products/import', g, (req, res, next) => {
    const multer = require('multer');
    multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } }).single('file')(req, res, async (err) => {
      try {
        if (err) { req.flash('error', err.message); return res.redirect(`${res.locals.basePath}/products/import`); }
        if (!req.file) { req.flash('error', 'Please choose a CSV file.'); return res.redirect(`${res.locals.basePath}/products/import`); }

        const rows = parseProductsCsv(req.file.buffer.toString('utf8'));
        const categories = await Category.find().lean();
        const catByName = {};
        categories.forEach((c) => { catByName[c.name.toLowerCase()] = c._id; });

        let created = 0, updated = 0;
        const errors = [];
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const rowNum = i + 2; // header is row 1
          try {
            if (!r.name || !r.price) { errors.push(`Row ${rowNum}: name and price are required.`); continue; }
            const categoryId = r.category ? catByName[r.category.toLowerCase()] : null;
            if (r.category && !categoryId) { errors.push(`Row ${rowNum}: category "${r.category}" not found — create it first.`); continue; }

            let product = r.sku ? await Product.findOne({ sku: r.sku }) : null;
            const data = {
              name: r.name,
              description: r.description || r.name,
              price: parseFloat(r.price) || 0,
              discountPrice: r.discountPrice ? parseFloat(r.discountPrice) : null,
              costPrice: r.costPrice ? parseFloat(r.costPrice) : 0,
              brand: r.brand || 'Generic',
              stock: r.stock !== undefined && r.stock !== '' ? Math.max(0, parseInt(r.stock) || 0) : 0
            };
            if (categoryId) data.category = categoryId;

            if (product) {
              if (!product.category && !categoryId) { errors.push(`Row ${rowNum}: existing product "${r.name}" has no category — add one in the CSV.`); continue; }
              Object.assign(product, data);
              product.$locals.stockReason = 'CSV import';
              product.$locals.stockUser = req.user._id;
              await product.save();
              updated++;
            } else {
              if (!categoryId) { errors.push(`Row ${rowNum}: new product "${r.name}" needs a category.`); continue; }
              await Product.create({
                ...data,
                slug: slugify(r.name) + '-' + Math.random().toString(36).slice(2, 6),
                sku: r.sku || generateSku('PRD'),
                images: r.image ? [r.image] : []
              });
              created++;
            }
          } catch (rowErr) {
            errors.push(`Row ${rowNum}: ${rowErr.message}`);
          }
        }

        await log(req, 'products_imported_csv', `${created} created, ${updated} updated, ${errors.length} error(s)`);
        res.render('admin/products/import', { title: 'Import products', result: { total: rows.length, created, updated, errors } });
      } catch (err) {
        next(err);
      }
    });
  });

  /* --------------------------- Stock movement history --------------------------- */
  router.get('/stock-history', g, async (req, res, next) => {
    try {
      const page = Math.max(1, parseInt(req.query.page) || 1);
      const filter = {};
      if (req.query.q) filter.$or = [{ productName: { $regex: req.query.q, $options: 'i' } }, { sku: { $regex: req.query.q, $options: 'i' } }];
      const [rows, total] = await Promise.all([
        StockMovement.find(filter).populate('user', 'name').sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
        StockMovement.countDocuments(filter)
      ]);
      res.render('admin/stock-history', { title: 'Inventory history', rows, total, page, totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)), query: req.query });
    } catch (err) { next(err); }
  });
};
