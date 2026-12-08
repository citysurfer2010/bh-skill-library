'use strict';
const { apiErr, gapiJSON, ok, err, okJson } = require('../../lib/gapi.js');
const table = require('../../lib/sheet-table.js');

const COLUMN = { type: 'object', required: ['title'], properties: { title: { type: 'string' }, type: { type: 'string', enum: table.TYPES, description: 'euro/number/percent/date become real numbers and dates (German format); choice = dropdown with options; check = checkbox; link = clickable URL; default text' }, options: { type: 'array', items: { type: 'string' } }, width: { type: 'number', description: 'Pixel, optional' } } };

module.exports = {
  name: 'sheets.createTable',
  description: 'Creates a well formatted Google Sheets table in one step: German locale (de_DE, Europe/Berlin), header row fixed with filter, readable column widths, euro/date/number cells as real values, dropdowns (choice) and checkboxes, optional totals row. Use this for every list or table, never a CSV upload. Put amounts as numbers in their own column and the rhythm (monthly, quarterly) in another.',
  inputSchema: { type: 'object', required: ['title', 'sheets'], properties: {
    title: { type: 'string' },
    parentId: { type: 'string', description: 'Drive folder ID; without it the file goes to My Drive' },
    sheets: { type: 'array', items: { type: 'object', required: ['columns'], properties: { name: { type: 'string' }, columns: { type: 'array', items: COLUMN }, rows: { type: 'array', items: { type: 'array' } }, totals: { type: 'boolean', description: 'Adds a row Summe for euro and number columns' } } } },
    format: { type: 'string', enum: ['text', 'json'] },
  } },
  handler: async ({ title, parentId, sheets, format }) => {
    const wrong = table.problem(sheets);
    if (wrong) return err(wrong);
    const list = table.normalize(sheets);
    const made = await gapiJSON('POST', 'https://sheets.googleapis.com/v4/spreadsheets', { properties: { title, locale: table.LOCALE, timeZone: table.TIME_ZONE }, sheets: list.map((s) => ({ properties: { title: s.name, gridProperties: { frozenRowCount: 1, rowCount: Math.max(s.rows.length + 21, 200), columnCount: Math.max(s.columns.length, 8) } } })) });
    if (made.status !== 200) return apiErr('sheets.createTable', made.status, made.data);
    const id = made.data.spreadsheetId;
    const requests = list.flatMap((s, i) => table.sheetRequests(made.data.sheets[i].properties.sheetId, s));
    const filled = await gapiJSON('POST', `https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`, { requests });
    if (filled.status !== 200) return apiErr('sheets.createTable (Formatierung)', filled.status, filled.data);
    if (parentId) {
      const meta = await gapiJSON('GET', `https://www.googleapis.com/drive/v3/files/${id}?fields=parents&supportsAllDrives=true`);
      const moved = await gapiJSON('PATCH', `https://www.googleapis.com/drive/v3/files/${id}?addParents=${encodeURIComponent(parentId)}&removeParents=${encodeURIComponent((meta.data.parents || []).join(','))}&supportsAllDrives=true`, {});
      if (moved.status !== 200) return apiErr('sheets.createTable (Ordner)', moved.status, moved.data);
    }
    const out = { id, url: made.data.spreadsheetUrl, title, sheets: list.map((s) => ({ name: s.name, rows: s.rows.length })) };
    return format === 'json' ? okJson(out) : ok(`Tabelle erstellt: ${title}\nID: ${id}\nLink: ${out.url}\nBlätter: ${out.sheets.map((s) => `${s.name} (${s.rows} Zeilen)`).join(', ')}`);
  },
};
