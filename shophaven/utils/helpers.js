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

module.exports = { money, slugify, generateOrderNumber, generateSku, generateTrackingNumber };
