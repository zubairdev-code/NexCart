const crypto = require('crypto');
const User = require('../models/User');
const { getCachedSettings } = require('./settingsCache');

async function addPoints(userId, points, reason) {
  if (!points) return;
  await User.updateOne(
    { _id: userId },
    { $inc: { loyaltyPoints: points }, $push: { loyaltyHistory: { $each: [{ points, reason, at: new Date() }], $slice: -50 } } }
  );
}

/** Atomically spends points; returns false (and changes nothing) if the user doesn't have enough. */
async function spendPoints(userId, points, reason) {
  const r = await User.updateOne(
    { _id: userId, loyaltyPoints: { $gte: points } },
    { $inc: { loyaltyPoints: -points }, $push: { loyaltyHistory: { $each: [{ points: -points, reason, at: new Date() }], $slice: -50 } } }
  );
  return r.modifiedCount === 1;
}

async function ensureReferralCode(userId) {
  const user = await User.findById(userId).select('referralCode');
  if (user.referralCode) return user.referralCode;
  for (let i = 0; i < 5; i++) {
    const code = 'VEY' + crypto.randomBytes(3).toString('hex').toUpperCase();
    try {
      await User.updateOne({ _id: userId, referralCode: { $exists: false } }, { $set: { referralCode: code } });
      const fresh = await User.findById(userId).select('referralCode');
      if (fresh.referralCode) return fresh.referralCode;
    } catch (e) { /* duplicate code, try again */ }
  }
  return '';
}

/**
 * Max points a customer may redeem on this order: what they have, capped so the discount never
 * exceeds 50% of the payable subtotal (after coupon).
 */
async function maxRedeemablePoints(user, payableSubtotal) {
  const s = await getCachedSettings();
  const value = s.loyaltyRedeemValue || 0.01;
  const byBalance = user.loyaltyPoints || 0;
  const byCap = Math.floor((payableSubtotal * 0.5) / value);
  return { max: Math.max(0, Math.min(byBalance, byCap)), value };
}

/** Called when an order becomes delivered: earn points (once) + one-time referral reward for the referrer. */
async function awardOnDelivery(order) {
  if (order.loyaltyAwarded) return;
  const s = await getCachedSettings();
  const points = Math.floor(order.total * (s.loyaltyEarnRate || 0));
  order.loyaltyAwarded = true;
  order.pointsEarned = points;
  await order.save();
  await addPoints(order.customer, points, `Earned on order ${order.orderNumber}`);

  const buyer = await User.findById(order.customer).select('referredBy referralRewarded');
  if (buyer && buyer.referredBy && !buyer.referralRewarded && s.referralBonusPoints) {
    await addPoints(buyer.referredBy, s.referralBonusPoints, 'Referral reward — your friend\'s first delivered order');
    await User.updateOne({ _id: buyer._id }, { $set: { referralRewarded: true } });
  }
}

/** Order cancelled/returned: give back redeemed points, take back earned ones. Safe to call more than once. */
async function reverseOrderPoints(order) {
  if (!order.pointsRestored && order.pointsRedeemed > 0) {
    await addPoints(order.customer, order.pointsRedeemed, `Points returned — order ${order.orderNumber}`);
  }
  if (order.loyaltyAwarded && order.pointsEarned > 0 && order.pointsRestored !== true) {
    const u = await User.findById(order.customer).select('loyaltyPoints');
    const take = Math.min(u ? u.loyaltyPoints : 0, order.pointsEarned);
    if (take > 0) await addPoints(order.customer, -take, `Points reversed — order ${order.orderNumber}`);
  }
  order.pointsRestored = true;
  await order.save();
}

module.exports = { addPoints, spendPoints, ensureReferralCode, maxRedeemablePoints, awardOnDelivery, reverseOrderPoints };
