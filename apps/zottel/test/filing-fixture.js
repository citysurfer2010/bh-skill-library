'use strict';
/**
 * Stand-ins of the filing tests (21.12.2026): the Google skill's tools google_drive_filing_target / _filing_rules with canned answers
 * (the rules and their search are tested in the skill, Zottel only has to word them), a fake gateway around them and a scripted model.
 */
require('./helpers');
const agent = require('../lib/agent');
const gateway = require('../lib/gateway');
const llm = require('../lib/chat-llm');

module.exports = (ME) => {
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const settled = async (id) => { for (let i = 0; i < 400 && agent.isRunning(id); i++) await new Promise((r) => setTimeout(r, 5)); };
const NAMES = ['10999, Berlin, Musterstraße 1, WE 05', '10999, Berlin, Musterstraße 1, WE 06', '12345, Musterstadt, Beispielweg 3A, WE 99'];
const RECHNUNG = 'Rechnungen: Handwerker, Reinigung, Strom';
// Stand-in for google_drive_filing_target (the rules and their search are tested in the Google skill): canned answers, Zottel only has to word them.
const hit = (id, label, path, notes = [], what = RECHNUNG) => ({ id, path: `${label} / ${path}`, property: { key: 'x', label }, kind: 'x', what, complete: true, notes });
function filingTarget(email, a) {
  if (a.kind === 'quatsch') return { problem: 'kind muss eins davon sein', code: 'unknown_kind', kinds: ['rechnung', 'sonstiges'] };
  if (email !== ME && !email.startsWith(ME)) return { problem: 'Keine Immobilienordner hinterlegt', code: 'no_roots' };
  if (/Irgendwo/.test(a.property)) return { problem: `Keine Immobilie passt zu „${a.property}“`, code: 'not_found', available: NAMES };
  if (a.property === 'Musterstraße 1') return { problem: 'Mehrere Immobilien passen', code: 'unclear', candidates: NAMES.slice(0, 2) };
  if (/Musterstr/.test(a.property)) return hit('P1-R', NAMES[0], '07_Buchhaltung / 01_Rechnungen', ['Kein Jahresordner 2026: direkt in diesen Ordner, das Datum vorn im Dateinamen trägt das Jahr.']);
  if (a.kind === 'vertrag') return hit('P3-09', NAMES[2], '09_Sonstiges', [], 'Was sonst nirgends passt');
  if (a.kind === 'mieter' && a.tenant === 'Mustermann') return { problem: 'Mieterordner für „Mustermann“ unklar', code: 'unclear_tenant', candidates: ['240101_Mustermann, Max', '250501_Mustermann, Erika'] };
  if (a.kind === 'mieter') return hit('P3-T1', NAMES[2], '06_Vermietung / 01_Zimmer 1 / 250501_Beispiel, Erika', [], 'Alles zu einem Mieter');
  return hit(a.year ? 'P3-R26' : 'P3-R', NAMES[2], `07_Buchhaltung / 01_Rechnungen${a.year ? ' / 2026' : ''}`, a.year ? ['Jahresordner 2026 genommen.'] : []);
}
const FILE_RULES = { fileName: { pattern: 'JJMMTT_Absender_Art Nummer_Objekt.pdf', example: '261106_Beispiel GmbH_Rechnung 4711_WE 05.pdf', rule: 'Datum = Datum des Dokuments.' } };
function drive(extra = {}, calls = []) {
  gateway.setRpc(async (email, method, p) => {
    if (method === 'tools/list') return { tools: [{ name: 'google_drive_search', inputSchema: {} }, { name: 'google_gmail_saveToDrive', inputSchema: {} }] };
    calls.push([p.name, p.arguments]);
    if (p.name === 'google_drive_filing_target') return { content: [{ type: 'text', text: JSON.stringify(filingTarget(email, p.arguments)) }] };
    if (p.name === 'google_drive_filing_rules') return { content: [{ type: 'text', text: JSON.stringify(FILE_RULES) }] };
    const text = extra[p.name]?.(p.arguments) ?? 'ok';
    return { content: [{ type: 'text', text }] };
  });
  return calls;
}
function script(...replies) {
  llm.setStream(async ({ onText }) => { const r = replies.shift() || { content: 'Fertig' }; for (const piece of (r.content || '').match(/[\s\S]{1,7}/g) || []) onText?.(piece); return { content: r.content || '', toolCalls: r.calls || [] }; });
}
  return { call, settled, drive, script };
};
