const Product = require('../models/Product');

let lastRun = 0;

/**
 * Switches scheduled sales on/off. Product.discountPrice is the price that is live NOW (so every
 * existing page/cart/checkout keeps working unchanged); saleDiscountPrice + saleStart/saleEnd
 * describe the plan. Throttled to once a minute per server instance unless forced.
 */
async function applyScheduledSales(force = false) {
  const now = new Date();
  if (!force && now - lastRun < 60 * 1000) return;
  lastRun = now;

  // Start: window has begun and not yet applied.
  await Product.updateMany(
    { saleActive: false, saleDiscountPrice: { $ne: null }, saleStart: { $lte: now }, saleEnd: { $gt: now } },
    [{ $set: { discountPrice: '$saleDiscountPrice', saleActive: true } }]
  );
  // End: window is over — remove the live discount (only if this schedule had applied it) and clear the plan.
  await Product.updateMany(
    { saleEnd: { $lte: now } },
    [{ $set: {
      discountPrice: { $cond: [{ $eq: ['$saleActive', true] }, null, '$discountPrice'] },
      saleActive: false, saleStart: null, saleEnd: null, saleDiscountPrice: null
    } }]
  );
}

function salesMiddleware(req, res, next) {
  applyScheduledSales().catch((e) => console.error('[sales]', e.message)).finally(() => next());
}

module.exports = { applyScheduledSales, salesMiddleware };
