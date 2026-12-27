'use strict';
/**
 * One file, several documents (split.js). The parts are uploaded into the inbox, each registered at once as a document row with its
 * source_ref „split:<original-id>:<pages>“ (status error until read), so a run that breaks off finds them again and makes no part twice.
 *  separate: the original goes to „DMS Eingang/Originale (aufgeteilt)“, each part becomes a document.
 *  Inner extracts (a Heizkostenabrechnung inside a Hausgeldabrechnung) are documents of their own too.
 *  package:  the whole file is filed as one document (e.g. the owners' meeting invitation), each extract additionally,
 *            linked to it (parent) and to the same property.
 * A part that fails stays in the inbox for the next run (as an error row with a try counted, none while the AI is not available). In a package a part that cannot even be
 * made leaves a hint on the whole (which is filed and stays so). A repeated run goes on with what is there: the error row of the file
 * (known) is read again, not made twice; the whole carries source_ref „package:<id>“, so it is found when its filing broke off.
 */
const gateway = require('./gateway');
const transfer = require('./drive-transfer');
const documents = require('./documents');
const filing = require('./filing');
const split = require('./split');
const splitStore = require('./split-store');

const tally = (r, k) => { r[k] = (r[k] || 0) + 1; };

/** ctx = { record, place } of intake.js */
async function splitFile(ctx, user, w, f, { pdf, name, text, hash, mime, photo = false, known = null }, plan, result) {
  const bufs = await split.cut(pdf, plan.parts);
  splitStore.save(user.email, f.id, plan); // until every part exists
  let parent = null; let whole = null;
  if (plan.mode === 'package') {
    whole = known?.main_cat ? documents.get(known.id) : await ctx.record(user, f, { pdf, name, text, hash, mime, sourceRef: `package:${f.id}`, existing: known, doubt: plan.doubt });
    if (!whole.subject) whole = documents.update(whole.id, { subject: plan.what });
    parent = whole;
  }
  const made = [];
  for (const [i, p] of plan.parts.entries()) {
    const ref = `split:${f.id}:${split.pagesText(p)}`;
    let part = documents.bySourceRef(ref, user.email);
    if (!part) try {
      const partName = plan.mode === 'package' ? split.extractName(f.name, p) : split.partName(f.name, i, plan.parts.length, p);
      const up = await transfer.put(user.email, { bytes: bufs[i], name: partName, parentId: w.inbox_id, mime: 'application/pdf' });
      part = documents.create({ drive_id: up.id, drive_url: up.webViewLink || '', file_name: partName, mime: 'application/pdf', channel: 'drive_inbox', ...ctx.base, status: 'error', problem: 'Teil noch nicht gelesen', source_ref: ref, pages: split.pagesText(p), parent_id: parent?.id ?? null }, user.email);
      if (p.doubt) documents.addHint(part.id, p.doubt);
    } catch (e) {
      if (!parent) throw e; // separate: the original stays, the run is tried again
      documents.addHint(parent.id, `Auszug Seite ${split.pagesText(p)} fehlt: ${e.message}`.slice(0, 300)); tally(result, 'error'); result.problem = e.message; continue;
    }
    made.push({ part, buf: bufs[i], text: p.text, ref });
  }
  if (whole) { // only now, with every extract there, the whole leaves the inbox
    parent = await ctx.place(user, { ...documents.get(whole.id), folder_id: w.inbox_id }, { pdf, photo });
    tally(result, 'package'); tally(result, parent.status === 'filed' ? 'filed' : 'review');
  } else {
    const originals = await filing.ensure(user.email, w.inbox_id, ['Originale (aufgeteilt)'], `I:${w.inbox_id}`);
    await gateway.callTool(user.email, 'google_drive_move_file', { fileId: f.id, newParentId: originals, oldParentId: w.inbox_id });
    documents.discardError(f.id);
    tally(result, 'split');
  }
  splitStore.drop(user.email, f.id);
  for (const m of made) {
    if (m.part.main_cat || m.part.text_excerpt) continue; // read in an earlier run
    try {
      const d = await ctx.record(user, { id: m.part.drive_id, name: m.part.file_name, webViewLink: m.part.drive_url }, { pdf: m.buf, name: m.part.file_name, text: m.text, sourceRef: m.ref, parent, pages: m.part.pages, existing: m.part });
      tally(result, (await ctx.place(user, { ...documents.get(d.id), folder_id: w.inbox_id })).status === 'filed' ? 'filed' : 'review');
    } catch (e) {
      if (e.aiUnavailable) { tally(result, 'waiting'); continue; }
      tally(result, 'error'); result.problem = e.message; documents.markError(user.email, { id: m.part.drive_id, name: m.part.file_name }, e.message, ctx.base);
    }
  }
}

module.exports = { splitFile };
