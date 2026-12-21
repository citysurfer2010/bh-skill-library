'use strict';
/**
 * Contracts from a tax return (26.12.11): the file from Drive → text (gateway) → LLM (lib/llm.js, tier:balanced) → findings
 * per year, cached in contract_tax_findings so the LLM runs once per file. The suggestions merge them with the bank view.
 */
const { getDb, nowIso } = require('./db');
const gateway = require('./contract-gateway');
const { KINDS } = require('./contracts');

let chat = (o) => require('./llm').chat(o);
const setChat = (fn) => { chat = fn || ((o) => require('./llm').chat(o)); };
const fail = (m, status = 400) => Object.assign(new Error(m), { status });
const fileIdOf = (url) => /\/d\/([\w-]{10,})/.exec(url)?.[1] || /[?&]id=([\w-]{10,})/.exec(url)?.[1] || null;

/** Text of a Drive file (PDF with OCR). Replaceable in tests. */
const readFile = async (email, fileId) => {
  const raw = JSON.parse(await gateway.callTool(email, 'google_drive_pdfBytes', { fileId }));
  return String(await gateway.callTool(email, 'google_files_text', { name: raw.name || 'steuererklaerung.pdf', base64: raw.base64 })).slice(0, 30000);
};
let read = readFile;
const setReader = (fn) => { read = fn || readFile; };

const PROMPT = `You read a German income tax return. List the running contracts, insurances and regular contributions it shows
(insurance, pension or life insurance, loans, memberships, energy, telephone, maintenance). Answer ONLY with JSON:
{"contracts":[{"partner":"company name","kind":"${Object.keys(KINDS).join('|')}","yearly_amount":1234.56,"contract_no":""}]}
yearly_amount is the sum per year in euro as a number; contract_no only if printed. No personal names of private people, no one-off items.`;

const money = (v) => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null; };

function parse(answer) {
  const m = /\{[\s\S]*\}/.exec(String(answer || '')); if (!m) return [];
  let j; try { j = JSON.parse(m[0]); } catch { return []; }
  return (Array.isArray(j.contracts) ? j.contracts : []).map((c) => ({ partner: String(c.partner || '').trim().slice(0, 160), kind: KINDS[c.kind] ? c.kind : 'other', yearly_cents: money(c.yearly_amount), contract_no: String(c.contract_no || '').trim().slice(0, 80) })).filter((c) => c.partner);
}

/** { year?, url? } → { year, count, cached } ; without url the return_url of the tax year is read. */
async function readReturn({ year, url }, user, { force = false } = {}) {
  const y = Number(year) || 0; const db = getDb();
  let link = String(url || '').trim();
  if (!link) {
    if (!y) throw fail('Steuerjahr oder Drive-Link fehlt');
    link = db.prepare('SELECT return_url FROM tax_years WHERE year = ?').get(y)?.return_url || '';
    if (!link) throw fail(`Für ${y} ist kein Link zur Steuererklärung hinterlegt`);
  }
  const mark = `contract_tax_read:${y}:${link}`;
  if (!force && db.prepare('SELECT 1 FROM app_state WHERE key = ?').get(mark)) return { year: y, count: db.prepare('SELECT count(*) AS n FROM contract_tax_findings WHERE year = ?').get(y).n, cached: true };
  const fileId = fileIdOf(link); if (!fileId) throw fail('Der Link muss auf die Datei zeigen (drive.google.com/file/d/…)');
  const text = await read(user.email, fileId); if (!text.trim()) throw fail('Aus der Datei war kein Text lesbar', 422);
  const found = parse(await chat({ model: 'tier:balanced', temperature: 0, messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: text }] }));
  const ins = db.prepare('INSERT OR REPLACE INTO contract_tax_findings (year, partner, kind, yearly_cents, contract_no, found_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const f of found) ins.run(y, f.partner, f.kind, f.yearly_cents, f.contract_no, nowIso());
  db.prepare('INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)').run(mark, nowIso());
  return { year: y, count: found.length, cached: false };
}

module.exports = { readReturn, parse, setChat, setReader };
