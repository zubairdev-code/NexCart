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
