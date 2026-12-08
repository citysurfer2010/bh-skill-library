'use strict';
/**
 * A table as people expect it in Germany: values typed (euro, date, number), German locale,
 * header fixed and filterable, readable widths, dropdowns and checkboxes. Pure: builds the API requests.
 */
const LOCALE = 'de_DE';
const TIME_ZONE = 'Europe/Berlin';
const TYPES = ['text', 'euro', 'number', 'percent', 'date', 'choice', 'check', 'link'];
const FORMAT = { euro: { type: 'CURRENCY', pattern: '#,##0.00 €' }, number: { type: 'NUMBER', pattern: '#,##0.##' }, percent: { type: 'PERCENT', pattern: '0 %' }, date: { type: 'DATE', pattern: 'dd.mm.yyyy' } };
const HEAD_BG = { red: 0.859, green: 0.918, blue: 0.996 }; // #dbeafe, BH primary soft
const BAND = { red: 0.961, green: 0.973, blue: 1 }; // #f5f8ff
const WHITE = { red: 1, green: 1, blue: 1 };
const MIN_W = 70; const MAX_W = 360; const CHAR_W = 7.5;

/** "1.234,56 €", "49.00 EUR", 49 → 1234.56 / 49 / 49; null when the text says more than a number. */
function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').replace(/\s|€|EUR|%/gi, '');
  if (!/^-?[\d.,]+$/.test(s)) return null;
  const de = /,\d{1,2}$/.test(s) || /\.\d{3}(,|$)/.test(s);
  const n = Number(de ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}
/** "07.12.2026" or "2026-12-07" → spreadsheet day number; null otherwise. */
function toSerial(v) {
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/) || s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const [d, mo, y] = s.includes('-') ? [m[3], m[2], m[1]] : [m[1], m[2], m[3]];
  const t = Date.UTC(Number(y), Number(mo) - 1, Number(d));
  return Number.isFinite(t) ? Math.round((t - Date.UTC(1899, 11, 30)) / 86_400_000) : null;
}

function cell(col, v) {
  if (v === null || v === undefined || v === '') return {};
  if (col.type === 'check') return { userEnteredValue: { boolValue: v === true || /^(ja|x|true|1|erledigt)$/i.test(String(v)) } };
  if (FORMAT[col.type]) {
    const n = col.type === 'date' ? toSerial(v) : toNumber(v);
    if (n !== null) return { userEnteredValue: { numberValue: col.type === 'percent' && n > 1 ? n / 100 : n } };
  }
  const text = String(v);
  if (col.type === 'link' && /^https?:\/\//.test(text)) return { userEnteredValue: { stringValue: text }, textFormatRuns: [{ startIndex: 0, format: { link: { uri: text } } }] };
  return { userEnteredValue: { stringValue: text } };
}

const width = (col, rows, i) => col.width || Math.round(Math.min(MAX_W, Math.max(MIN_W, CHAR_W * Math.max(String(col.title).length + 2, ...rows.map((r) => String(r[i] ?? '').length)) + 16)));
const letter = (i) => String.fromCharCode(65 + i);

/** sheet: { name, columns: [{ title, type, options?, width? }], rows: [[...]], totals? } → requests for that sheet id. */
function sheetRequests(sheetId, sheet) {
  const cols = sheet.columns; const rows = sheet.rows || [];
  const n = rows.length; const range = (r0, r1, c0 = 0, c1 = cols.length) => ({ sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
  const out = [{ updateCells: { range: range(0, n + 1), fields: 'userEnteredValue,textFormatRuns', rows: [{ values: cols.map((c) => ({ userEnteredValue: { stringValue: String(c.title) } })) }, ...rows.map((r) => ({ values: cols.map((c, i) => cell(c, r[i])) }))] } }];
  out.push({ repeatCell: { range: range(0, 1), cell: { userEnteredFormat: { backgroundColor: HEAD_BG, textFormat: { bold: true }, verticalAlignment: 'MIDDLE', wrapStrategy: 'WRAP' } }, fields: 'userEnteredFormat(backgroundColor,textFormat,verticalAlignment,wrapStrategy)' } });
  cols.forEach((c, i) => {
    const fmt = { verticalAlignment: 'TOP', wrapStrategy: c.type === 'text' ? 'WRAP' : 'CLIP', ...(FORMAT[c.type] ? { numberFormat: FORMAT[c.type], horizontalAlignment: 'RIGHT' } : {}) };
    if (n) out.push({ repeatCell: { range: range(1, n + 1 + (sheet.totals ? 1 : 0), i, i + 1), cell: { userEnteredFormat: fmt }, fields: 'userEnteredFormat(verticalAlignment,wrapStrategy,numberFormat,horizontalAlignment)' } });
    out.push({ updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 }, properties: { pixelSize: width(c, rows, i) }, fields: 'pixelSize' } });
    if (c.type === 'choice' && c.options?.length) out.push({ setDataValidation: { range: range(1, Math.max(n + 1, 200), i, i + 1), rule: { condition: { type: 'ONE_OF_LIST', values: c.options.map((o) => ({ userEnteredValue: String(o) })) }, showCustomUi: true, strict: false } } });
    if (c.type === 'check') out.push({ setDataValidation: { range: range(1, n + 1, i, i + 1), rule: { condition: { type: 'BOOLEAN' } } } });
  });
  if (n) out.push({ addBanding: { bandedRange: { range: range(0, n + 1), rowProperties: { headerColor: HEAD_BG, firstBandColor: WHITE, secondBandColor: BAND } } } });
  out.push({ setBasicFilter: { filter: { range: range(0, n + 1) } } });
  if (sheet.totals && n) {
    const sums = cols.map((c, i) => (i === 0 ? { userEnteredValue: { stringValue: 'Summe' }, userEnteredFormat: { textFormat: { bold: true } } } : ['euro', 'number'].includes(c.type) ? { userEnteredValue: { formulaValue: `=SUM(${letter(i)}2:${letter(i)}${n + 1})` }, userEnteredFormat: { textFormat: { bold: true }, numberFormat: FORMAT[c.type], horizontalAlignment: 'RIGHT' } } : {}));
    out.push({ updateCells: { range: range(n + 1, n + 2), fields: 'userEnteredValue,userEnteredFormat(textFormat,numberFormat,horizontalAlignment)', rows: [{ values: sums }] } });
  }
  return out;
}

/** Problems with the input, in words the model can act on; null when fine. */
function problem(sheets) {
  if (!Array.isArray(sheets) || !sheets.length) return 'sheets fehlt: mindestens ein Blatt mit columns und rows.';
  for (const s of sheets) {
    if (!Array.isArray(s.columns) || !s.columns.length || s.columns.length > 26) return `Blatt „${s.name || ''}“: 1 bis 26 Spalten in columns angeben.`;
    const bad = s.columns.find((c) => !c?.title || (c.type && !TYPES.includes(c.type)));
    if (bad) return `Spalte „${bad?.title || ''}“: title fehlt oder type ist keiner von ${TYPES.join(', ')}.`;
    if (s.rows && !Array.isArray(s.rows)) return 'rows muss eine Liste von Zeilen sein.';
  }
  return null;
}

const normalize = (sheets) => sheets.map((s, i) => ({ ...s, name: String(s.name || (i ? `Blatt ${i + 1}` : 'Übersicht')).slice(0, 90), columns: s.columns.map((c) => ({ ...c, type: c.type || 'text' })), rows: (s.rows || []).slice(0, 5000) }));

module.exports = { LOCALE, TIME_ZONE, TYPES, toNumber, toSerial, cell, sheetRequests, problem, normalize, width };
