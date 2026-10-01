/** Escapes a single CSV field: wraps in quotes and doubles any internal quotes if it contains a comma, quote, or newline. */
function escapeField(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds a CSV string from column definitions and rows.
 * @param {Array<{key: string, label: string}>} columns
 * @param {Array<object>} rows
 * @returns {string} CSV text (with a UTF-8 BOM so Excel opens it correctly)
 */
function toCsv(columns, rows) {
  const header = columns.map((c) => escapeField(c.label)).join(',');
  const lines = rows.map((row) => columns.map((c) => escapeField(typeof c.value === 'function' ? c.value(row) : row[c.key])).join(','));
  const BOM = '\uFEFF'; // so Excel renders UTF-8 (e.g. Rs, non-Latin text) correctly instead of mangling it
  return BOM + [header, ...lines].join('\r\n');
}

module.exports = { toCsv };


/**
 * Parses a product-import CSV into row objects. Expected header (case-insensitive, any order):
 * name, sku, category, brand, price, discountPrice, costPrice, stock, image
 * Quoted fields with embedded commas/quotes are supported.
 */
function parseProductsCsv(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  function parseLine(line) {
    const out = [];
    let cur = '', inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (inQuotes) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') { inQuotes = false; }
        else cur += c;
      } else if (c === '"') { inQuotes = true; }
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out.map((s) => s.trim());
  }

  const header = parseLine(lines[0]).map((h) => h.toLowerCase());
  return lines.slice(1).map((line) => {
    const cells = parseLine(line);
    const row = {};
    header.forEach((h, i) => { row[h] = cells[i] !== undefined ? cells[i] : ''; });
    return row;
  });
}

module.exports.parseProductsCsv = parseProductsCsv;