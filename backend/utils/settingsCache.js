const Setting = require('../models/Setting');

const CURRENCY_SYMBOLS = { USD: '$', PKR: 'Rs ' };

let cached = null;
let cachedAt = 0;
const TTL_MS = 60 * 1000; // 1 minute -- short enough that an admin's settings change shows up almost immediately

async function getCachedSettings() {
  const now = Date.now();
  if (cached && now - cachedAt < TTL_MS) return cached;
  cached = await Setting.getSettings();
  cachedAt = now;
  return cached;
}

/** Call this right after saving updated settings so the new values show up immediately instead of waiting for the TTL. */
function invalidateSettingsCache() {
  cached = null;
}

function currencySymbolFor(currencyCode) {
  return CURRENCY_SYMBOLS[currencyCode] || '$';
}

module.exports = { getCachedSettings, invalidateSettingsCache, currencySymbolFor, CURRENCY_SYMBOLS };
