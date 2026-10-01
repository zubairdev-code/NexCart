const MAX_RECENT = 12;

/** Records a product view in the session (most-recent-first, deduped, capped). */
function recordView(req, productId) {
  const id = String(productId);
  if (!req.session.recentlyViewed) req.session.recentlyViewed = [];
  req.session.recentlyViewed = [id, ...req.session.recentlyViewed.filter((x) => x !== id)].slice(0, MAX_RECENT);
}

/** Returns the session's recently-viewed product IDs, most recent first, optionally excluding one (e.g. the current product). */
function getRecentIds(req, excludeId) {
  const ids = req.session.recentlyViewed || [];
  return excludeId ? ids.filter((id) => id !== String(excludeId)) : ids;
}

module.exports = { recordView, getRecentIds, MAX_RECENT };
