'use strict';
/** What waits and what is finished, from DocHub (or the mails) and the prepared files. */
const apps = require('./apps.js');
const drive = require('./drive.js');
const source = require('./source.js');
const records = require('./records.js');
const { match, describe } = require('./match.js');
const { LABEL } = require('./dochub/state.js');
const { baseName, german, signedName } = require('./names.js');

const low = (name) => baseName(name).toLowerCase();

/**
 * The prepared file of an item: the same DocHub document, otherwise the same name prepared before. A name never counts
 * against a different DocHub document noted on the file.
 */
const preparedFor = (files, item) => files.find((f) => item.id && f.appProperties?.dochub === item.id)
  || files.find((f) => !(item.id && f.appProperties?.dochub) && low(f.name) === low(item.name) && new Date(f.createdTime) <= item.at);

/** The DMS document a finished file became, by its title. */
async function filedAs(name) {
  const title = signedName(name).replace(/\.pdf$/, '');
  const out = await apps.dms('GET', '/documents', { query: { q: title } });
  return out.items.find((d) => d.title === title)?.number || '';
}

/** → the newest state of every document; equal titles stay apart by their DocHub id. */
async function rows(days) {
  const [found, prepared] = await Promise.all([source.items(days), drive.prepared()]);
  const byKey = new Map();
  const keyOf = (id, name) => (id ? `id:${id}` : `name:${low(name)}`);
  for (const item of [...found.items].sort((a, b) => b.at - a.at)) if (!byKey.has(keyOf(item.id, item.name))) byKey.set(keyOf(item.id, item.name), item);
  for (const p of prepared) {
    const id = p.appProperties.dochub || '';
    const at = new Date(p.createdTime);
    const known = [...byKey.values()].filter((r) => (id && r.id ? r.id === id : low(r.name) === low(p.name))).sort((a, b) => b.at - a.at)[0];
    const draft = { id, messageId: '', name: p.name, state: 'draft', at, files: [], mine: true };
    if (!known) byKey.set(keyOf(id, p.name), draft);
    else if (known.at < at && known.state !== 'draft' && !(id && known.id === id)) byKey.set(`file:${p.id}`, draft);
  }
  // a draft in DocHub that was not prepared here is nothing to wait for
  const all = [...byKey.values()].filter((r) => r.state !== 'draft' || r.mine || preparedFor(prepared, r));
  return { rows: all, prepared, note: found.note, via: found.via };
}

const age = (r) => Math.max(0, Math.floor((Date.now() - r.at) / 86_400_000));
const idOf = (r) => (r.id ? ` | documentId ${r.id}` : r.messageId ? ` | messageId ${r.messageId}` : '');
const OPEN = new Set(['waiting', 'preparing', 'draft', 'rejected', 'expired', 'unknown']);

async function list({ days } = {}) {
  const { items, via, note } = await source.items(days);
  const out = items.sort((a, b) => b.at - a.at).slice(0, 40).map((r) => `- ${german(r.at)} | ${LABEL[r.state]} | ${r.name}${idOf(r)}`);
  return [...(note ? [note] : []), `Quelle: ${via}, ${items.length} Einträge`, ...out, ...(items.length > 40 ? ['Gekürzt, mit days eingrenzen.'] : [])].join('\n');
}

async function status({ days } = {}) {
  const { rows: all, prepared, note } = await rows(days);
  if (!all.length) return [...(note ? [note] : []), 'Keine DocHub-Vorgänge gefunden.'].join('\n');
  const data = await records.all();
  const waiting = all.filter((r) => OPEN.has(r.state)).sort((a, b) => a.at - b.at);
  const done = all.filter((r) => r.state === 'done');
  const link = (r) => {
    const p = preparedFor(prepared, r)?.appProperties;
    const own = p && [p.case, p.tenancy].filter(Boolean).join(', ');
    if (own) return ` | Bezug: ${own}`;
    const m = match(r.name, data);
    return m ? ` | Vorschlag: ${describe(m)}${m.sure ? '' : ' (unsicher)'}` : p ? '' : ' | kein privater Bezug erkannt';
  };
  let dmsProblem = '';
  const filed = async (r) => {
    const marked = preparedFor(prepared, r)?.appProperties?.filed;
    if (marked) return `abgelegt ${marked}`;
    if (dmsProblem) return 'Ablage unbekannt';
    const twins = done.filter((x) => low(x.name) === low(r.name)).length > 1;
    try {
      const n = await filedAs(r.name);
      if (!n) return 'noch nicht abgelegt';
      return twins ? `Titel mehrfach, im DMS gibt es ${n}: Zuordnung prüfen` : `abgelegt ${n}`;
    } catch (e) { dmsProblem = e.message; return 'Ablage unbekannt'; }
  };
  const out = [...(note ? [note] : []), `Wartet: ${waiting.length}, fertig: ${done.length}`];
  for (const r of waiting.slice(0, 20)) out.push(`- ${LABEL[r.state]} ${age(r)} Tage | ${r.name} | seit ${german(r.at)}${link(r)}${idOf(r)}`);
  for (const r of done.slice(0, 20)) out.push(`- fertig ${german(r.at)} | ${r.name} | ${await filed(r)}${r.files.length ? '' : ' | ohne Anhang'}${link(r)}${idOf(r)}`);
  if (waiting.length > 20 || done.length > 20) out.push('Gekürzt: je Stand höchstens 20, mit days eingrenzen.');
  for (const p of [...data.problems, ...(dmsProblem ? [`DMS: ${dmsProblem}`] : [])]) out.push(`Nicht geprüft, ${p}`);
  return out.join('\n');
}

module.exports = { status, list, preparedFor, filedAs };
