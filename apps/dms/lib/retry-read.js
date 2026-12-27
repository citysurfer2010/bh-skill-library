'use strict';
/**
 * A document that was read before is read again (retry.js). What a person set by hand stays (column `manual`; title and file name have
 * their own marks). Rows from before 26.12.12 have no such record (`manual` empty): there only empty or unsure fields are filled and no
 * link is taken away. Splitting is made up for only where it was held back (text incomplete, a further statement suspected) and nothing
 * was split off yet.
 */
const documents = require('./documents');
const gateway = require('./gateway');
const docTypes = require('./doc-types');
const links = require('./links');
const intake = require('./intake');
const extract = require('./extract');
const apps = require('./apps');
const split = require('./split');
const headlines = require('./headlines');
const splitStore = require('./split-store');
const intakeSplit = require('./intake-split');
const pdfWork = require('./pdf-work');
const mailFields = require('./mail-fields');
const linkDetect = require('./link-detect');
const financeHandover = require('./finance-handover');
const { load } = require('./drive-file');
const { reviewReason, unsurePeriod, isMachineHint, DOUBT } = require('./review-gate');

const GROUPS = { unit: ['unit', 'building'], contact: ['contact'], contract: ['contract'] };
const empty = (v) => v === '' || v === null || v === undefined;

/** The newly read fields that may replace what the document has */
function merge(d, read, manual) {
  const next = {};
  for (const [k, v] of Object.entries(read)) {
    if (k === 'uncertain' || empty(v) || manual?.includes(k)) continue;
    if (!manual && !empty(d[k]) && !d.uncertain.includes(k)) continue;
    next[k] = v;
  }
  const main = next.main_cat ?? d.main_cat;
  if (next.doc_type && !docTypes.valid(main, next.doc_type)) delete next.doc_type;
  if (next.main_cat && !next.doc_type && manual?.includes('doc_type') && !docTypes.valid(next.main_cat, d.doc_type)) delete next.main_cat;
  next.uncertain = read.uncertain.filter((k) => !manual?.includes(k) && empty(next[k] ?? d[k]));
  return next;
}

/** References again; those a person set (or all of them on an old row) stay */
async function relink(user, id, read, manual) {
  const before = links.list(id);
  for (const [mark, kinds] of Object.entries(GROUPS)) {
    if (manual && !manual.includes(mark)) for (const l of before.filter((x) => kinds.includes(x.kind))) links.remove(id, l.kind, l.ref);
  }
  const d = documents.get(id);
  await linkDetect.attach(user, d, read, { parent: d.parent_id ? { id: d.parent_id } : null });
  for (const [mark, kinds] of Object.entries(GROUPS)) {
    if (!manual?.includes(mark)) continue;
    for (const l of links.list(id).filter((x) => kinds.includes(x.kind) && !before.some((b) => b.kind === x.kind && b.ref === x.ref))) links.remove(id, l.kind, l.ref);
    documents.update(id, { uncertain: documents.get(id).uncertain.filter((k) => k !== mark) });
  }
  documents.retitle(id);
}

/** A package or part that is not split again: what of its pages is still not a document of its own stays a doubt */
function stillDoubted(d, text) {
  const range = (pages) => /^(\d+)(?:-(\d+))?$/.exec(pages || '');
  const own = range(d.pages);
  const siblings = own ? documents.bySourcePrefix(String(d.source_ref).replace(/[^:]*$/, '')).filter((x) => x.id !== d.id) : [];
  const inner = siblings.map((x) => range(x.pages)).filter((r) => r && Number(r[1]) >= Number(own[1]) && Number(r[2] || r[1]) <= Number(own[2] || own[1])).map((r) => [Number(r[1]) - Number(own[1]) + 1]);
  const parts = [...d.children.map((c) => range(c.pages)).filter(Boolean).map((r) => [Number(r[1])]), ...inner];
  return split.doubtOf(headlines.uncovered(split.pagesOf(text), parts));
}

/** To finance as the inbox and the upload do it (once); a mail document never */
async function handOver(user, id, pdf, mail) {
  const d = documents.get(id);
  if (!mail && ['drive_inbox', 'upload'].includes(d.channel)) await financeHandover.send(user, d, pdf);
}

/** → true when the file was several documents: they are placed (a package stays, separate documents replace the row) */
async function splitUp(user, w, d, { file, parent, pdf, photo, name, text, hash, mime }, mail) {
  const pageCount = await split.pageCount(pdf).catch(() => 0);
  if (!pageCount || (photo && pageCount < 2) || mailFields.isWhole(mail)) return false;
  const saved = splitStore.get(user.email, file.id);
  const plan = saved ? split.withText(text, saved) : await split.plan(text, pageCount);
  if (!plan?.mode) { if (plan?.doubt) documents.addHint(d.id, plan.doubt); return false; }
  const byHand = d.title_manual || d.file_name_manual || documents.manualOf(d.id)?.length || (d.finance_sent && !mail);
  if (plan.mode === 'separate' && byHand) { documents.addHint(d.id, `${DOUBT} mehrere Dokumente (von Hand bearbeitet oder schon bei den Finanzen), bitte prüfen`); return false; }
  if (parent !== w.inbox_id) await gateway.callTool(user.email, 'google_drive_move_file', { fileId: file.id, newParentId: w.inbox_id, oldParentId: parent });
  documents.update(d.id, { folder_id: w.inbox_id });
  const originKey = d.origin_key || hash.slice(0, 16);
  const channel = d.channel === 'upload' ? { channel: 'upload' } : {};
  const ctx = {
    record: (u, f, o) => intake.record(u, f, { mail, originKey, ...channel, ...o }),
    place: (u, doc, o) => intake.place(u, doc, { ...o, problem: reviewReason(documents.get(doc.id)) }),
    base: { ...mailFields.base(mail), ...channel, origin_key: originKey },
  };
  if (plan.mode === 'package') await handOver(user, d.id, pdf, mail);
  await intakeSplit.splitFile(ctx, user, w, file, { pdf, name, text, hash, mime: photo ? 'application/pdf' : mime, photo, known: documents.get(d.id) }, plan, {});
  if (plan.mode === 'separate') documents.discard(d.id);
  return true;
}

async function again(user, w, d, file, parent) {
  const got = await load(user, file);
  const { pdf, photo, name, hash, mime, fileId } = got;
  const { text, missing } = await extract.textOf({ email: user.email, name, base64: pdf.toString('base64'), fileId });
  if (!text.trim()) throw new Error(missing || 'Kein Text lesbar');
  const mail = intake.mailOf(d);
  const read = await extract.read({ email: user.email, name, base64: pdf.toString('base64'), text, missing, mail });
  const fields = { ...read.fields, ...(mailFields.isWhole(mail) && !d.pages ? mailFields.wholeFields(mail, read.fields) : {}) };
  const contact = await apps.matchContact(user, { name: fields.sender_name, iban: fields.sender_iban }).catch(() => null);
  if (contact) fields.sender_contact = contact.number;
  delete fields.title; delete fields.title_manual; // the title of a whole mail stays as it was made
  const manual = documents.manualOf(d.id);
  const held = d.hints.some((h) => h.startsWith(DOUBT) || h.startsWith('Text unvollständig'));
  documents.dropHints(d.id, isMachineHint);
  documents.update(d.id, { ...merge(d, fields, manual), text_excerpt: read.text.slice(0, 4000) });
  if (missing) documents.addHint(d.id, `Text unvollständig: ${missing}. Nicht automatisch aufgeteilt, bitte prüfen.`.slice(0, 300));
  await relink(user, d.id, read, manual);
  const open = unsurePeriod(documents.get(d.id));
  if (open.length) documents.update(d.id, { uncertain: [...new Set([...documents.get(d.id).uncertain, ...open])] });
  if (mail) mailFields.flagMultiple(documents.get(d.id));
  const splitOff = String(d.source_ref || '').startsWith('split:') || d.children.length > 0;
  try {
    if (held && !missing && !splitOff && await splitUp(user, w, documents.get(d.id), { file, parent, pdf, photo, name, text, hash, mime }, mail)) return;
  } catch (e) {
    if (e.aiUnavailable) for (const h of d.hints) documents.addHint(d.id, h); // still held back: the next reading splits it
    throw e;
  }
  const doubt = held && splitOff ? stillDoubted(d, text) : '';
  if (doubt) documents.addHint(d.id, doubt);
  await handOver(user, d.id, pdf, mail);
  const last = documents.get(d.id);
  await intake.place(user, { ...last, folder_id: last.folder_id === w.inbox_id ? w.inbox_id : parent }, { pdf, photo, problem: reviewReason(last) });
}

module.exports = { again, merge };
