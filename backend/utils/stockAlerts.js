const StockAlert = require('../models/StockAlert');
const { sendBackInStockEmail } = require('./mailer');

/** Emails everyone who asked to be told when this product is back. Called from the Product post-save hook. */
async function notifyBackInStock(product) {
  if (product.isActive === false) return;
  const pending = await StockAlert.find({ product: product._id, notifiedAt: null });
  for (const alert of pending) {
    try {
      await sendBackInStockEmail(alert.email, product);
      alert.notifiedAt = new Date();
      await alert.save();
    } catch (e) {
      console.error('[stock-alerts] email failed for', alert.email, e.message);
    }
  }
}

module.exports = { notifyBackInStock };
