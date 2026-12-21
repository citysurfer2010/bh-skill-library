'use strict';
/**
 * A document the DMS reads as payable, from a mail the invoice run did not give to finance (e.g. a scanned invoice with the
 * subject "Muster"): the file goes to finance once, with a key of its own (the attachment's). Finance reads one invoice per
 * file: where that does not fit, nothing is guessed, the person gets the hint "Rechnung bitte prüfen".
 */
const sharp = require('sharp');
const finance = require('./finance-client');
const imagePdf = require('./image-pdf');
const mailDms = require('./mail-dms');
const { seen, mark, done, handOver, interrupted, MAX_TRIES } = require('./seen');
const { locked } = require('./user-lock');

const MAX_FILE = 15 * 1024 * 1024; // what finance takes
const AS_IS = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const GIVEN = ['created', 'duplicate', 'already_paid'];
const DAY = 24 * 3600_000;
const PAUSE = 30 * 60_000;
const hint = (row, why) => { row.hint = `Rechnung bitte prüfen: ${why}`.slice(0, 250); };

/** → { name, mime, bytes } as finance takes it, or null (too large, several pages in one picture) */
async function fileOf(email, row, part) {
  let file;
  if (part.whole) file = { ...(await mailDms.mailPdf(email, row.id)), mime: 'application/pdf' };
  else {
    const att = mailDms.find((await mailDms.read(email, row.id)).attachments, part);
    const bytes = att && await mailDms.download(email, row.id, att.id);
    if (!bytes || mailDms.refOf(row.id, bytes) !== part.ref) throw new Error('Anhang nicht mehr in der Mail gefunden');
    file = { name: part.name, mime: part.mime, bytes };
  }
  if (!AS_IS.has(file.mime)) {
    if (file.mime === 'image/tiff' && (await sharp(file.bytes).metadata()).pages > 1) return null;
    file = { name: imagePdf.pdfName(file.name), mime: 'application/pdf', bytes: await imagePdf.toPdf(file.bytes, file.mime) };
  }
  return file.bytes.length > MAX_FILE ? null : file;
}

async function give(email, role, row, part) {
  const file = await fileOf(email, row, part);
  if (!file) { hint(row, `„${part.name}“ ist für die Finanzen zu groß oder hat mehrere Seitenbilder.`); return; }
  const call = () => finance.hand(email, role, { source: 'mail', source_ref: part.ref, source_title: (row.subject || part.name).slice(0, 200), source_url: mailDms.mailUrl(email, row.id), file: { name: file.name, mime: file.mime, base64: file.bytes.toString('base64') } }).catch((e) => {
    if (!e.status) mark(email, 'pay-mail', row.id, 'unclear'); // finance may have it: the invoice run must not send the text
    throw e;
  });
  await handOver(email, part.ref, call, (out) => {
    const outcome = out.skipped || (out.duplicate ? 'duplicate' : 'created');
    mark(email, 'pay', part.ref, outcome, out.id || null);
    if (GIVEN.includes(outcome)) mark(email, 'pay-mail', row.id, outcome, out.id || null); // the invoice run leaves this mail alone
    else hint(row, `„${part.name}“ sieht im DMS nach Zahlung aus, die Finanzen haben nichts angelegt.`);
  });
}

/**
 * docs = what the DMS says about this mail. Sets row.payWait when it has to be looked at again; after a failure finance is
 * asked again at row.payNext at the earliest.
 */
const handle = (email, role, row, docs, at) => locked(email, () => decide(email, role, row, docs, at));
async function decide(email, role, row, docs, at) {
  delete row.payWait;
  const payable = docs.filter((d) => d.payable && d.status !== 'working');
  if (!payable.length) return;
  const own = seen(email, 'mail', row.id); // what the invoice run did with the mail
  if (own?.outcome === 'unclear' || interrupted(email, row.id)) { hint(row, 'Die Übergabe an die Finanzen wurde unterbrochen, bitte dort nachsehen.'); return; }
  if (GIVEN.includes(own?.outcome)) { if (payable.length > 1) hint(row, 'Die Mail enthält mehrere Rechnungen, an die Finanzen ging nur die Mail.'); return; }
  if (own?.outcome === 'error') {
    // The invoice run tries again while it still finds the mail; after a day it may never do so.
    if (own.tries < MAX_TRIES && Date.now() - Date.parse(own.at) <= DAY) { row.payWait = true; return; }
    if (seen(email, 'noanswer', row.id) || !seen(email, 'refused', row.id)) { hint(row, 'Ob die Finanzen die Rechnung bekommen haben, ist offen, bitte dort nachsehen.'); return; }
  }
  if (Date.parse(row.payNext) > +at) { row.payWait = true; return; }
  const attached = row.parts.filter((p) => !p.whole && payable.some((d) => d.part === p.ref));
  const targets = attached.length ? attached : row.parts.filter((p) => p.whole && payable.some((d) => d.part === p.ref));
  for (const part of targets) {
    if (done(seen(email, 'pay', part.ref))) continue;
    if (docs.filter((d) => d.part === part.ref).length > 1) { hint(row, `In „${part.name}“ stecken mehrere Dokumente.`); mark(email, 'pay', part.ref, 'hint'); continue; }
    try { await give(email, role, row, part); } catch (e) {
      mark(email, 'pay', part.ref, 'error');
      if (done(seen(email, 'pay', part.ref))) hint(row, `Übergabe an die Finanzen ging nicht (finance_error): ${e.message}`);
      else { row.payWait = true; row.payNext = new Date(+at + PAUSE).toISOString(); Object.assign(row, { code: 'finance_error', problem: `Finanzen (finance_error): ${e.message}`.slice(0, 200) }); }
    }
  }
}

module.exports = { handle };
