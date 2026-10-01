const JobPosting = require('../models/JobPosting');

let cached = null;
let cachedAt = 0;
const TTL_MS = 30 * 1000; // toggling a position on/off should show on the storefront almost immediately

/** Positions that are open right now (switch ON + inside the optional date window). */
async function getOpenPostings() {
  const now = Date.now();
  if (cached && now - cachedAt < TTL_MS) return cached;
  cached = await JobPosting.findOpenNow();
  cachedAt = now;
  return cached;
}

function invalidateHiringCache() {
  cached = null;
}

module.exports = { getOpenPostings, invalidateHiringCache };
