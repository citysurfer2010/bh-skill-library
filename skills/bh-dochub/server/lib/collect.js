'use strict';
/**
 * Finished PDFs into the DMS. Preview unless apply. Without a sure private reference (noted when prepared here, or a sure
 * match) nothing is filed; a reference named together with its documentId or messageId counts. What is filed already is
 * only reported.
 */
const drive = require('./drive.js');
const source = require('./source.js');
const records = require('./records.js');
const { match, describe } = require('./match.js');
const { preparedFor, filedAs } = require('./status.js');
const { fileOne } = require('./file.js');
const { ref, baseName, german, signedName, sameName } = require('./names.js');

/** → the reference of one file: { target, sure, why } */
function referenceOf(item, explicit, prepared, data) {
  if (explicit) return { target: explicit, sure: true, why: 'angegeben' };
  const own = preparedFor(prepared, item)?.appProperties;
  const found = match(item.name, data);
  if (own?.case || own?.tenancy) return { target: { case: own.case, tenancy: own.tenancy }, sure: true, why: 'hier vorbereitet' };
  return found ? { target: found, sure: found.sure, why: found.why } : { target: {}, sure: false, why: own ? 'hier vorbereitet, aber ohne Bezug' : 'kein privater Bezug erkannt' };
}

/** → why nothing is filed again, or ''. A DMS that does not answer counts as a reason. */
async function already(item, filename, prepared) {
  const marked = preparedFor(prepared, item)?.appProperties?.filed;
  if (marked) return `schon abgelegt als ${marked}`;
  try {
    const number = await filedAs(filename);
    return number ? `im DMS gibt es schon ${number} mit diesem Titel; bitte dort prüfen` : '';
  } catch (e) { return `DMS nicht geprüft (${e.message})`; }
}

async function select(args) {
  if (args.messageId) return { items: await source.ofMessage(args.messageId), note: '' };
  const found = await source.items(args.days || 30);
  const items = found.items.filter((i) => i.state === 'done' && (!args.documentId || i.id === args.documentId));
  if (args.documentId && !items.length) throw new Error('Kein fertiges Dokument mit dieser documentId');
  return { items, note: found.note };
}

async function collect(args = {}) {
  const explicit = Object.fromEntries(['case', 'tenancy', 'unit'].filter((k) => args[k]).map((k) => [k, ref(args[k], k)]));
  const given = Object.keys(explicit).length > 0;
  if (given && !args.messageId && !args.documentId) throw new Error('Ein Bezug gilt nur zusammen mit documentId oder messageId (aus status)');
  const { items, note } = await select(args);
  if (!items.length) return [...(note ? [note] : []), 'Keine fertigen DocHub-Dokumente gefunden.'].join('\n');
  const [prepared, data] = await Promise.all([drive.prepared(), records.all()]);
  for (const [k, known] of [['case', data.cases], ['tenancy', data.tenancies], ['unit', data.units]]) {
    if (explicit[k] && !known.some((x) => x.number === explicit[k])) throw new Error(`${explicit[k]} nicht gefunden`);
  }
  const apply = args.apply === true;
  const out = [];
  const seen = new Set();
  for (const item of items) {
    const id = item.id ? `documentId ${item.id}` : `messageId ${item.messageId}`;
    if (!item.files.length) { out.push(`- ${item.name} (${german(item.at)}): kein PDF angehängt, bitte in DocHub herunterladen | ${id}`); continue; }
    for (const file of item.files) {
      if (args.file && !sameName(args.file, file.name)) continue;
      const head = `- ${file.name} (${german(item.at)})`;
      // equal titles are different documents: told apart by the DocHub id
      const twin = item.id ? `id:${item.id}` : `${baseName(file.name).toLowerCase()}:${file.size}`;
      if (seen.has(twin)) { out.push(`${head}: übersprungen, dieselbe Datei steht schon oben | ${id}`); continue; }
      seen.add(twin);
      const filed = await already(item, file.name, prepared);
      if (filed) { out.push(`${head}: nichts getan, ${filed} | ${id}`); continue; }
      const { target, sure, why } = referenceOf(item, given ? explicit : null, prepared, data);
      if (!sure) { out.push(`${head}: NICHT abgelegt, ${why}${describe(target) ? `, Vorschlag ${describe(target)}` : ''} | ${id}`); continue; }
      const tenancy = data.tenancies.find((t) => t.number === target.tenancy);
      const unit = data.units.find((u) => u.number === (target.unit || tenancy?.units[0]?.number));
      if (!apply) { out.push(`${head}: würde als ${signedName(file.name)} abgelegt, Bezug ${describe(target) || 'keiner'} (${why}) | ${id}`); continue; }
      try {
        const bytes = await file.bytes();
        out.push(`${head}: ${await fileOne({ key: file.key, at: item.at, filename: file.name, bytes, target, unit, tenancy, prepared: preparedFor(prepared, item) })}`);
      } catch (e) { out.push(`${head}: nicht abgelegt, ${e.message}`); }
    }
  }
  const shown = out.slice(0, 30);
  return [...(note ? [note] : []), apply ? 'Ausgeführt:' : 'Vorschau, nichts geändert (mit apply:true ausführen):', ...(shown.length ? shown : ['- keine passende Datei']),
    ...(out.length > 30 ? [`Weitere ${out.length - 30} nicht gezeigt, mit days eingrenzen.`] : []), ...data.problems.map((p) => `Nicht geprüft, ${p}`)].join('\n');
}

module.exports = { collect };
