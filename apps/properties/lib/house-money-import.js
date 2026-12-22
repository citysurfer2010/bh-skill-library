'use strict';
/**
 * Makes the cost items of a draft from the owners' statement stored at its cost statement. Every row of the paper becomes an item,
 * those a tenant does not pay as „nicht umlagefähig“, so that the whole paper can be compared. What a person entered or changed stays.
 */
const crypto = require('crypto');
const { all } = require('./db');
const apps = require('./apps');
const llm = require('./llm');
const paper = require('./house-money-paper');
const { PROMPT, parse, LUMP } = require('./house-money-rows');
const records = require('./records');
const utility = require('./utility');
const { addedByHand } = require('./statement-items');
const { gather } = require('./utility-data');
const { resolve, only } = require('./values');
const { euro } = require('./format');
const { fail } = require('./errors');

const KEEP_MS = 30 * 60_000;
const MAX_ANSWER = 16_000; // a long table with its keys; a cut answer is no table at all
const TOLERANCE = 5; // cents between the lump sum and its rows
const PATIENCE = 40_000; // a request through the tunnel ends after 100 s, reading a scan may take longer
// being read, or read with an open question: asking again joins, taking over does not read (and maybe read differently) a second time
const readings = new Map();

let ask = llm.chat; let patience = PATIENCE;
const setAsk = (fn, ms) => { ask = fn || llm.chat; patience = ms || PATIENCE; };

const sum = (rows) => rows.reduce((s, r) => s + r.amount_cents, 0);
const itemsOf = (statement) => all('SELECT * FROM cost_item WHERE cost_statement = ? AND archived_at IS NULL ORDER BY id', statement);

async function read(statement, user) {
  const file = await apps.get('dms', `/documents/${statement.document_ref}/file`, user, 90_000);
  const { content, images } = await paper.contentOf(Buffer.from(String(file.base64 || ''), 'base64'), `${statement.document_ref}.pdf`, user);
  // pictures only reach the middle tier
  const answer = await ask({ model: images ? 'tier:balanced' : 'tier:quality', max_tokens: MAX_ANSWER, messages: [{ role: 'system', content: PROMPT }, { role: 'user', content }] });
  return parse(answer);
}

/** → what the paper says, or null while it is still being read */
/** accept names the shown readings, more than one separated by a comma. */
const taken = (accept, id) => !!id && String(accept || '').split(',').includes(id);

async function found(key, statement, user, accept) {
  let job = readings.get(key);
  if (!job || Date.now() - job.at > KEEP_MS || (job.shown && !taken(accept, job.id))) {
    job = { id: crypto.randomUUID(), at: Date.now(), shown: false, work: read(statement, user) };
    readings.set(key, job);
    job.work.catch(() => { if (readings.get(key) === job) readings.delete(key); });
  }
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, patience, null); });
  try { return await Promise.race([job.work, late]); } finally { clearTimeout(timer); }
}

/**
 * Which rows are new. A line is known by what the paper said when it was read, whatever a person has made of its name or amount
 * since; a line without that by its amount, else its name. The best match goes first, so equal amounts do not swap their lines.
 */
function compare(statement, sheet, metered) {
  const have = itemsOf(statement.id); const lump = have.find((i) => i.cost_type === LUMP);
  const open = have.filter((i) => i !== lump); const pairs = new Map();
  const same = [(i, r) => i.paper_cents === r.amount_cents && i.paper_title === r.title, (i, r) => i.paper_cents === r.amount_cents, (i, r) => i.paper_cents === null && i.amount_cents === r.amount_cents,
    (i, r) => i.paper_cents === null && !!i.title && i.title === r.title];
  for (const fits of same) {
    for (const row of sheet.rows.filter((r) => !pairs.has(r))) { const at = open.findIndex((i) => fits(i, row)); if (at >= 0) pairs.set(row, open.splice(at, 1)[0]); }
  }
  const skipped = sheet.rows.filter((r) => !pairs.has(r) && r.metered && metered);
  const added = sheet.rows.filter((r) => !pairs.has(r) && !skipped.includes(r));
  const problems = [...sheet.problems];
  const operating = sum(sheet.rows.filter((r) => r.allocatable && !(r.metered && metered)));
  if (lump && Math.abs(lump.amount_cents - operating) > TOLERANCE) problems.push(`Bisher eingetragen ${euro(lump.amount_cents)}, umlagefähig laut Beleg ${euro(operating)}`);
  const strange = open.filter((i) => !addedByHand(i));
  if (strange.length) problems.push(`Nicht im Beleg gefunden: ${strange.map((i) => `${i.title || i.number} ${euro(i.amount_cents)}`).join(', ')}`);
  if (sheet.period.from && sheet.period.to && (sheet.period.from !== statement.from || sheet.period.to !== statement.to)) problems.push('Der Beleg nennt einen anderen Zeitraum.');
  return { lump, added, skipped, pairs, problems };
}

/** Lines, what the paper said of each, its sum, and what stayed open although somebody took it over. */
function write(statement, sheet, change, user) {
  for (const { metered, ...row } of change.added) records.create('cost_item', { ...row, paper_title: row.title, paper_cents: row.amount_cents, cost_statement: statement.number }, user);
  for (const [row, item] of change.pairs) if (item.paper_cents === null) records.update('cost_item', item.number, { paper_title: row.title, paper_cents: row.amount_cents, version: item.version }, user);
  if (change.lump) records.archive('cost_item', change.lump.number, { version: change.lump.version }, user);
  const { version } = resolve('cost_statement', statement.number);
  records.update('cost_statement', statement.number, { version, paper_sum_cents: sheet.sum_cents === null ? null : sheet.sum_cents - sum(change.skipped), paper_note: change.problems.join(' · ') || null }, user);
}

const state = (row, change) => (change.pairs.has(row) ? 'known' : change.skipped.includes(row) ? 'metered' : 'new');

/** The statement and what belongs to it, or why not. */
function draftOf(ref, input) {
  const draft = resolve('utility_statement', ref);
  if (draft.status !== 'draft') throw fail('Die Abrechnung ist freigegeben und bleibt unverändert; für eine Änderung eine Korrektur erstellen', 409);
  if (draft.repairs_only) throw fail('Diese Abrechnung enthält nur Reparaturkosten', 409);
  if (Number(input.version) !== draft.version) throw fail('Der Entwurf wurde inzwischen geändert oder version fehlt. Bitte neu laden.', 409, { code: 'version' });
  const agreement = resolve('agreement', draft.agreement); const period = { from: draft.period_from, to: draft.period_to };
  const { statements } = gather(agreement, period);
  const papers = statements.filter((s) => s.source === 'weg' && s.document_ref).map((s) => ({ ...s, number: resolve('cost_statement', s.id).number }));
  if (!papers.length) throw fail('An der Wohnung ist für diesen Zeitraum keine Hausgeldabrechnung mit Dokument hinterlegt', 409, { code: 'no_paper' });
  return { agreement, period, statements, papers };
}

/** Somebody compared the paper: what stayed open is settled. */
function settle(ref, input, user, costs) {
  return records.guarded(() => {
    const { agreement, period, papers } = draftOf(ref, input);
    for (const s of papers) { const { version, paper_note: note } = resolve('cost_statement', s.number); if (note) records.update('cost_statement', s.number, { version, paper_note: null }, user); }
    return utility.saveDraft(agreement.number, { period_from: period.from, period_to: period.to, version: input.version }, user, costs);
  });
}

/**
 * input: { version (statement), accept: the reading that was shown, to be taken over in spite of its open questions, settled: compared }
 * → { reading: true } while the paper is being read (ask again), else the new preview with house_money: [{ document_ref, written, added,
 *   skipped, problems, and if not written: reading (for accept) and rows }]
 */
async function importRows(ref, input, user, costs) {
  only(input, ['version', 'accept', 'settled']);
  if (input.settled) return settle(ref, input, user, costs);
  const { papers } = draftOf(ref, input); const sheets = [];
  for (const s of papers) {
    const key = `${s.number}:${s.document_ref}`;
    sheets.push({ key, number: s.number, rows: await found(key, s, user, input.accept) });
  }
  if (sheets.some((r) => !r.rows)) return { reading: true };
  return records.guarded(() => {
    const { agreement, period, statements, papers: now } = draftOf(ref, input); // reading took a while: as it stands now
    const house_money = now.map((s) => {
      const { key, rows: sheet } = sheets.find((x) => x.number === s.number) || {};
      if (!sheet) throw fail('Der Beleg wurde inzwischen getauscht. Bitte noch einmal einlesen.', 409);
      const metered = statements.some((x) => x.unit === s.unit && x.source === 'meter' && itemsOf(x.id).length);
      const change = compare(s, sheet, metered); const job = readings.get(key);
      const written = sheet.rows.length > 0 && (!change.problems.length || (taken(input.accept, job?.id) && job.shown));
      const out = { document_ref: s.document_ref, written, added: change.added.length, skipped: change.skipped.map((r) => r.title), problems: change.problems };
      if (written) { write(s, sheet, change, user); readings.delete(key); return out; }
      job.shown = true;
      return { ...out, reading: job.id, rows: sheet.rows.map((r) => ({ title: r.title, amount_cents: r.amount_cents, allocatable: r.allocatable, state: state(r, change) })) };
    });
    const out = house_money.some((h) => h.written)
      ? utility.saveDraft(agreement.number, { period_from: period.from, period_to: period.to, version: input.version }, user, costs)
      : utility.preview(agreement.number, { period_from: period.from, period_to: period.to }, costs);
    return { ...out, house_money };
  });
}

module.exports = { importRows, setAsk };
