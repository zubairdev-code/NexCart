const JobApplication = require('../models/JobApplication');
const Cart = require('../models/Cart');
const { sendInterviewEmail, sendAbandonedCartEmail } = require('./mailer');
const { getCachedSettings, currencySymbolFor } = require('./settingsCache');

/** Interviews in the next ~26h that haven't had a reminder yet. */
async function sendInterviewReminders() {
  const now = new Date();
  const soon = new Date(now.getTime() + 26 * 3600 * 1000);
  const due = await JobApplication.find({
    interviewAt: { $gt: now, $lte: soon },
    interviewReminderSent: false,
    status: { $nin: ['rejected', 'hired'] }
  });
  let sent = 0;
  for (const a of due) {
    try {
      await sendInterviewEmail(a, { reminder: true });
      a.interviewReminderSent = true;
      await a.save();
      sent++;
    } catch (e) {
      console.error('[reminders] interview email failed:', e.message);
    }
  }
  return sent;
}

/** Carts untouched for 24h (but under 7 days), with items, not reminded since the last change. */
async function sendAbandonedCartReminders() {
  const now = Date.now();
  const carts = await Cart.find({
    'items.0': { $exists: true },
    updatedAt: { $lte: new Date(now - 24 * 3600 * 1000), $gte: new Date(now - 7 * 24 * 3600 * 1000) },
    $or: [{ abandonedReminderAt: null }, { $expr: { $lt: ['$abandonedReminderAt', '$updatedAt'] } }]
  })
    .populate('user', 'name email isActive')
    .populate('items.product', 'name price discountPrice isActive')
    .limit(200);

  const settings = await getCachedSettings();
  const symbol = currencySymbolFor(settings.currency);
  let sent = 0;
  for (const cart of carts) {
    try {
      const items = cart.items
        .filter((i) => i.product && i.product.isActive)
        .map((i) => ({ name: i.product.name, quantity: i.quantity, price: i.product.discountPrice || i.product.price }));
      if (!cart.user || !cart.user.isActive || items.length === 0) continue;
      await sendAbandonedCartEmail(cart.user, items, symbol);
      // timestamps:false so this write doesn't bump updatedAt (which would re-trigger the reminder)
      await Cart.updateOne({ _id: cart._id }, { $set: { abandonedReminderAt: new Date() } }, { timestamps: false });
      sent++;
    } catch (e) {
      console.error('[reminders] abandoned cart email failed:', e.message);
    }
  }
  return sent;
}

async function runScheduledJobs() {
  const [interviews, carts] = await Promise.all([sendInterviewReminders(), sendAbandonedCartReminders()]);
  return { interviewReminders: interviews, abandonedCartEmails: carts };
}

module.exports = { sendInterviewReminders, sendAbandonedCartReminders, runScheduledJobs };
