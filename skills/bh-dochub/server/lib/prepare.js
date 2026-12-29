'use strict';
/**
 * Source → PDF in the Drive folder "DocHub" and, when DocHub can be reached, uploaded there with people and fields.
 * Sends nothing: that is dochub_send after a preview, or the person themselves.
 */
const apps = require('./apps.js');
const drive = require('./drive.js');
const records = require('./records.js');
const texts = require('./texts.js');
const { io } = require('./io.js');
const { signatureFields } = require('./fields.js');
const { fileName, ref } = require('./names.js');
const { prepareRemote } = require('./remote.js');
const { textOf } = require('./pdftext.js');

const TASK = 'In DocHub zur Unterschrift schicken';

async function load(source) {
  const s = String(source || '').trim();
  if (/^D\d{6}$/.test(s)) {
    const d = await apps.dms('GET', `/documents/${s}/file`);
    return { bytes: Buffer.from(d.base64, 'base64'), name: d.name, src: s };
  }
  const id = s.match(/\/d\/([\w-]{10,})/)?.[1] || s.match(/[?&]id=([\w-]{10,})/)?.[1] || s;
  if (!/^[\w-]{10,}$/.test(id)) throw new Error('source: DMS-Nummer (D000001), Drive-Link oder Datei-ID erwartet');
  const meta = await io.driveMeta(id);
  const file = await io.driveFile(id, null, { known: meta });
  // a Google export differs every time: there the change date says whether it is the same
  return { bytes: file.content, name: file.filename, src: id, mod: meta.google ? meta.modifiedTime : '' };
}

async function addTask(number, url, name) {
  const view = await apps.cases('GET', `/cases/${number}`);
  const have = [...(view.tasks?.open || []), ...(view.tasks?.done || [])].some((t) => t.kind === 'link' && t.url === url);
  if (have) return `Vorgang ${number}: Aufgabe „${TASK}“ gibt es schon.`;
  await apps.cases('POST', `/cases/${number}/tasks`, { body: { kind: 'link', title: TASK, detail: name, url } });
  return `Vorgang ${number}: Aufgabe „${TASK}“ angelegt.`;
}

async function prepare(args) {
  const signers = (args.signers || []).filter((s) => s?.name && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email || ''));
  if (!signers.length || signers.length !== args.signers.length) throw new Error('signers: je Person name und gültige email angeben');
  const caseRef = ref(args.case, 'case');
  const tenancyRef = ref(args.tenancy, 'tenancy');
  let tenancy = null;
  if (tenancyRef) {
    tenancy = (await records.tenancies()).find((t) => t.number === tenancyRef);
    if (!tenancy) throw new Error(`Mietverhältnis ${tenancyRef} nicht gefunden`);
  }
  const file = await load(args.source);
  if (file.bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('Die Quelle ist kein PDF und kein Google-Dokument');
  const kind = args.kind || file.name.replace(/\.pdf$/i, '').replace(/^\d{6}_/, '').split('_')[0];
  const object = args.object || (tenancy ? `${tenancy.address} ${tenancy.units[0]?.unit_no || ''}` : '');
  const name = fileName({ kind, object, person: args.person || signers[0].name.trim().split(/\s+/).at(-1) });
  const props = { src: file.src, kind: String(kind).slice(0, 40), ...(file.mod ? { mod: file.mod } : {}), ...(caseRef ? { case: caseRef } : {}), ...(tenancyRef ? { tenancy: tenancyRef } : {}) };
  const saved = await drive.upload(name, file.bytes, props);
  const link = saved.webViewLink || `https://drive.google.com/file/d/${saved.id}/view`;
  let task = '';
  if (caseRef) task = await addTask(caseRef, link, saved.name).catch((e) => `Aufgabe am Vorgang nicht angelegt: ${e.message}`);
  let pages = [];
  try { pages = await io.pdfText(file.bytes); } catch { /* the fields are then set by hand */ }
  const found = signatureFields(pages, signers);
  let remote;
  try {
    remote = await prepareRemote(file.bytes, saved.name, signers, found);
    await drive.mark(saved.id, { dochub: remote.id });
  } catch (e) { remote ||= { lines: [`DocHub direkt nicht möglich: ${e.message}`, texts.HOW] }; }
  const longTerm = !!tenancy?.end_on && new Date(tenancy.end_on) - new Date(tenancy.start_on) > 366 * 86_400_000;
  return [
    `${saved.reused ? 'Schon vorbereitet' : 'Vorbereitet'}: ${saved.name}`,
    `Drive: ${link}`,
    ...remote.lines,
    ...(task ? [task] : []),
    'Felder:', ...texts.fieldLines(found),
    `Empfänger: ${signers.map((s) => `${s.name} <${s.email}>`).join(', ')}`,
    ...texts.legalHints({ kind: `${kind} ${name}`, text: textOf(pages), longTerm }),
    ...texts.messages(signers, saved.name),
  ].join('\n');
}

module.exports = { prepare, TASK };
