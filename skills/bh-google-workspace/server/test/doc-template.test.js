'use strict';
/** Templates: every placeholder is found, nothing is made while a value is missing, a failed copy goes to the bin. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const gapi = require('../lib/gapi.js');
const { fieldsOf, plan } = require('../lib/doc-template.js');
const tool = require('../tools/docs/fill-template.js');

const par = (...runs) => ({ paragraph: { elements: runs.map((content) => ({ textRun: { content } })) } });
const DOC = { title: 'Kündigungsbestätigung', body: { content: [par('Hallo {{Mieter_', 'Name}}, {{ Ende }}\n'), { table: { tableRows: [{ tableCells: [{ content: [par('{{IBAN}}')] }] }] } }, par('{{Ende}} und {kein Feld}')] }, footers: { a: { content: [par('{{Vermieter}}')] } } };

test('placeholders in text, tables and footer, also across formatting', () => {
  assert.deepEqual(fieldsOf(DOC), ['Mieter_Name', 'Ende', 'IBAN', 'Vermieter']);
  const p = plan(DOC, { Mieter_Name: 'Erika', Ende: '', IBAN: null, Extra: 1 });
  assert.deepEqual([p.missing, p.unused], [['IBAN', 'Vermieter'], ['Extra']]);
  assert.deepEqual(p.requests.map((r) => r.replaceAllText.containsText.text), ['{{Mieter_Name}}', '{{ Ende }}', '{{Ende}}']);
});

test('copy, fill in one call, link back; missing values make nothing; a failed fill bins the copy', async () => {
  const real = gapi.gapiJSON; const calls = []; let fail = false;
  gapi.gapiJSON = async (method, url, body) => {
    calls.push([method, url.replace(/\?.*/, '').split('/').at(-1), body]);
    if (method === 'GET') return { status: 200, data: DOC };
    if (url.includes('/copy')) return { status: 200, data: { id: 'neu', name: body.name, webViewLink: 'https://docs/neu' } };
    if (url.includes(':batchUpdate')) return fail ? { status: 400, data: {} } : { status: 200, data: {} };
    return { status: 200, data: {} };
  };
  try {
    const values = { Mieter_Name: 'Erika Mustermann', Ende: '31.12.2026', IBAN: '-', Vermieter: 'Max Muster' };
    const out = JSON.parse((await tool.handler({ templateId: 't', values, name: 'Brief', parentId: 'ordner' })).content[0].text);
    assert.deepEqual([out.link, out.filled], ['https://docs/neu', 5]);
    assert.deepEqual(calls.find((c) => c[1] === 'copy')[2], { name: 'Brief', parents: ['ordner'] });
    calls.length = 0;
    const none = await tool.handler({ templateId: 't', values: { Ende: 'x' } });
    assert.match(none.content[0].text, /es fehlen Werte: Mieter_Name, IBAN, Vermieter/); assert.equal(calls.length, 1, 'only read');
    fail = true; await tool.handler({ templateId: 't', values });
    assert.deepEqual(calls.at(-1)[2], { trashed: true });
  } finally { gapi.gapiJSON = real; }
});
