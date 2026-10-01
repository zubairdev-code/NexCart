function money(n) {
  const num = Number(n) || 0;
  return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function slugify(text) {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

function generateOrderNumber() {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `VYO-${ts}-${rand}`;
}

function generateSku(prefix = 'SKU') {
  return `${prefix}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

function generateTrackingNumber() {
  const rand = Math.floor(100000000 + Math.random() * 900000000); // 9 digits
  return `VYT${rand}`;
}

/**
 * Picks the image that matches a chosen color, falling back to the product's first general
 * image. Used everywhere a specific color's picture should show: cart, checkout snapshot,
 * order history, product thumbnails.
 */
function colorImageFor(product, color) {
  if (!product) return '';
  const fallback = (product.images && product.images[0]) || '';
  if (!color || !product.colorImages || !product.colorImages.length) return fallback;
  const match = product.colorImages.find((ci) => (ci.color || '').toLowerCase() === String(color).toLowerCase());
  return (match && match.image) || fallback;
}

module.exports = { money, slugify, generateOrderNumber, generateSku, generateTrackingNumber, colorImageFor };
