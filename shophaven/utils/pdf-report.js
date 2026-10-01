const PDFDocument = require('pdfkit');

const NAVY = '#16223A';
const GOLD = '#E8A33D';
const MUTED = '#5B6472';
const BORDER = '#DFE3E8';

function drawTable(doc, { title, columns, rows, startY }) {
  let y = startY;
  doc.fontSize(13).fillColor(NAVY).font('Helvetica-Bold').text(title, 40, y);
  y += 22;

  const colWidth = (doc.page.width - 80) / columns.length;

  // Header row
  doc.fontSize(9).fillColor('#ffffff').font('Helvetica-Bold');
  doc.rect(40, y, doc.page.width - 80, 20).fill(NAVY);
  columns.forEach((col, i) => {
    doc.fillColor('#ffffff').text(col.label, 46 + i * colWidth, y + 6, { width: colWidth - 10 });
  });
  y += 20;

  // Body rows
  doc.font('Helvetica').fontSize(9);
  rows.forEach((row, rowIndex) => {
    if (y > doc.page.height - 60) {
      doc.addPage();
      y = 40;
    }
    if (rowIndex % 2 === 0) {
      doc.rect(40, y, doc.page.width - 80, 18).fill('#F5F6F2');
    }
    columns.forEach((col, i) => {
      const val = typeof col.value === 'function' ? col.value(row) : row[col.key];
      doc.fillColor('#10182B').text(String(val), 46 + i * colWidth, y + 5, { width: colWidth - 10 });
    });
    y += 18;
  });

  doc.moveTo(40, y).lineTo(doc.page.width - 40, y).strokeColor(BORDER).stroke();
  return y + 20;
}

/**
 * Streams a sales & reports PDF straight to the given HTTP response.
 * @param {object} res - Express response
 * @param {object} data - { storeName, range, summary, topProducts, topCategories, bestCustomers, currencySymbol, money }
 */
function streamReportsPdf(res, data) {
  const { storeName, range, summary, topProducts, topCategories, bestCustomers, currencySymbol, money } = data;
  const doc = new PDFDocument({ margin: 40, size: 'A4' });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${storeName.toLowerCase()}-sales-report-${range}.pdf"`);
  doc.pipe(res);

  // Header
  doc.rect(0, 0, doc.page.width, 80).fill(NAVY);
  doc.fontSize(20).fillColor('#ffffff').font('Helvetica-Bold').text(storeName, 40, 26);
  doc.fontSize(11).fillColor(GOLD).font('Helvetica').text('Sales & Reports', 40, 52);
  doc.fontSize(9).fillColor('#ffffff').text(`Generated ${new Date().toLocaleString()}  |  Range: last ${range}`, 40, 66);

  let y = 100;

  // Summary stat cards
  const stats = [
    { label: 'Revenue', value: `${currencySymbol}${money(summary.revenue)}` },
    { label: 'Orders', value: String(summary.orders) },
    { label: 'Avg. order value', value: `${currencySymbol}${money(summary.avg || 0)}` }
  ];
  const cardWidth = (doc.page.width - 80 - 20) / 3;
  stats.forEach((s, i) => {
    const x = 40 + i * (cardWidth + 10);
    doc.roundedRect(x, y, cardWidth, 55, 6).fillAndStroke('#F5F6F2', BORDER);
    doc.fontSize(9).fillColor(MUTED).font('Helvetica').text(s.label, x + 10, y + 10);
    doc.fontSize(16).fillColor(NAVY).font('Helvetica-Bold').text(s.value, x + 10, y + 26);
  });
  y += 80;

  y = drawTable(doc, {
    title: 'Top products',
    columns: [
      { label: 'Product', key: '_id' },
      { label: 'Qty sold', key: 'qty' },
      { label: 'Revenue', value: (r) => `${currencySymbol}${money(r.revenue)}` }
    ],
    rows: topProducts,
    startY: y
  });

  y = drawTable(doc, {
    title: 'Top categories',
    columns: [
      { label: 'Category', key: '_id' },
      { label: 'Revenue', value: (r) => `${currencySymbol}${money(r.revenue)}` }
    ],
    rows: topCategories,
    startY: y
  });

  drawTable(doc, {
    title: 'Best customers',
    columns: [
      { label: 'Customer', value: (r) => r.user.name },
      { label: 'Orders', key: 'orders' },
      { label: 'Total spent', value: (r) => `${currencySymbol}${money(r.total)}` }
    ],
    rows: bestCustomers,
    startY: y
  });

  doc.end();
}

module.exports = { streamReportsPdf };
