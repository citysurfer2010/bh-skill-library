'use strict';
/** Invented receipts for the tests of the statement dialog: PDFs with real text, and the costs that were taken from them. */
const { PDFDocument, StandardFonts } = require('pdf-lib');

async function paper(title, rows) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [n, list] of rows.entries()) {
    const page = doc.addPage([595, 842]);
    page.drawText(`${title}, Blatt ${n + 1} (Beispiel)`, { x: 60, y: 780, size: 16, font });
    list.forEach((text, i) => page.drawText(text, { x: 60, y: 730 - i * 24, size: 12, font }));
  }
  return Buffer.from(await doc.save()).toString('base64');
}

/** Puts documents on the seeded statement of U-0001; the caretaker amount stands in no paper on purpose. */
async function receipts(me, data, last) {
  const r = require('../lib/records');
  const statement = r.list('cost_statement', { unit: 'U-0001' }).items[0];
  r.update('cost_statement', statement.number, { status: 'complete', document_ref: 'D000010', version: statement.version }, me);
  r.create('cost_statement', { unit: 'U-0001', period_from: `${last}-01-01`, period_to: `${last}-12-31`, source: 'own', status: 'complete', document_ref: 'D000011', children: { cost_item: [{ cost_type: 'chimney', amount_cents: 4800 }] } }, me);
  const tax = r.list('tax_notice', { unit: 'U-0001' }).items[0];
  r.update('tax_notice', tax.number, { document_ref: 'D000012', version: tax.version }, me);
  data.papers.D000010 = await paper('Hausgeld-Einzelabrechnung', [['Wasserversorgung 386,50', 'Heizung und Warmwasser 1.120,00', 'Verwaltung 336,00'], ['Summe 1.836,50']]);
  data.papers.D000011 = await paper('Kostenbelege', [['Schornsteinreinigung 48,00', 'Summe 48,00']]);
  data.papers.D000012 = await paper('Grundsteuerbescheid', [['Jahresbetrag 243,60']]);
  data.papers.D000099 = await paper('Fremdes Dokument', [['Nicht an dieser Abrechnung']]);
}

module.exports = { paper, receipts };
