const Hiring = require('../models/Hiring');

let cached = null;
let cachedAt = 0;
const TTL_MS = 30 * 1000; // short TTL: toggling hiring on/off should reflect on the storefront almost immediately

async function getCachedHiring() {
  const now = Date.now();
  if (cached && now - cachedAt < TTL_MS) return cached;
  cached = await Hiring.getHiring();
  cachedAt = now;
  return cached;
}

/** Call this right after saving updated hiring settings so the popup/careers page updates immediately. */
function invalidateHiringCache() {
  cached = null;
}

module.exports = { getCachedHiring, invalidateHiringCache };
