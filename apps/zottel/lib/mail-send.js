'use strict';
/**
 * A mail in state "todo": decide once what of it goes to the DMS (an order "DMS/Ablegen" takes everything and the mail
 * itself as PDF), then hand over one file after the other within the budget of the run. Every failure keeps a code and a
 * text. What may pass (Gmail or the DMS not answering) is tried three times, then daily for 14 days.
 */
const mailDms = require('./mail-dms');
const sort = require('./mail-sort');
const senders = require('./mail-senders');
const { seen, mark, MAX_TRIES } = require('./seen');

const MIN = 60_000; const DAY = 24 * 60 * MIN;
const RETRY_FOR = 14 * DAY;
const PASSING = new Set(['dms_unreachable', 'dms_error', 'gmail_download', 'mail_pdf', 'gmail_read']);
const REFUSED = new Set([400, 413, 415, 422]);
const TOO_LARGE = 'Die Datei ist größer als 20 MB';

/** Counts a failed try on a part (or the row) → true when it is given up. */
function failed(item, code, at, final) {
  item.tries = (item.tries || 0) + 1;
  item.failedSince ||= at.toISOString();
  return !!final || (item.tries >= MAX_TRIES && (!PASSING.has(code) || at - Date.parse(item.failedSince) >= RETRY_FOR));
}
function fail(part, code, reason, at, final) {
  Object.assign(part, { code, reason: `${String(reason).slice(0, 200)} (${code})`, after: new Date(+at + (part.tries >= MAX_TRIES - 1 ? DAY : 30 * MIN)).toISOString() });
  if (failed(part, code, at, final)) part.status = 'failed';
}
const succeeded = (item) => { for (const k of ['tries', 'failedSince', 'after', 'code', 'reason']) delete item[k]; };
const ownOf = (email, row, mail) => !!row.own || senders.isOwn(email, mail.from);

/** The parts of a mail; what was handed over before stays as it is. */
async function parts(email, row, mail, at) {
  const before = row.parts || []; const count = new Map(); const out = []; const open = [];
  const own = ownOf(email, row, mail);
  for (const a of mail.attachments) {
    const key = `${a.name}|${a.size}`; const nth = count.get(key) || 0; count.set(key, nth + 1);
    const old = before.find((p) => !p.whole && p.name === a.name && p.size === a.size && (p.nth || 0) === nth);
    if (old?.status === 'sent' && !old.missing) { out.push(old); continue; } // what the DMS lost goes again
    const part = { name: a.name, mime: a.mime, size: a.size, nth, status: 'todo' };
    const rule = sort.fixedRule(a, own);
    if (rule?.code === 'unsupported' && (row.asked || own)) fail(part, 'type_unsupported', rule.reason, at, true);
    else if (rule) Object.assign(part, { status: 'dropped', reason: rule.reason, ...(rule.code === 'noise' ? { noise: true } : {}) });
    else open.push(part);
    out.push(part);
  }
  if (!row.asked && !row.adopted) (await sort.judge(email, { id: row.id, ...mail }, open, own)).forEach((v, i) => Object.assign(open[i], v.keep ? (v.note ? { note: v.note } : {}) : { status: 'dropped', reason: v.reason }));
  for (const p of open) if (p.status === 'todo' && p.size > mailDms.MAX_BYTES) fail(p, 'too_large', TOO_LARGE, at, true);
  // Nothing of a mail may vanish silently: the list of Gmail and what could be read of it must agree.
  // "has:attachment" with nothing listed: pictures inside the text. Worth a look only for own mails and orders.
  const unlisted = row.hasAttachment && !mail.attachments.length;
  if (unlisted && !own && !row.asked) out.push({ name: '', status: 'dropped', reason: 'nur eingebettete Bilder, kein Dokument' });
  if (mail.announced !== mail.attachments.length || (unlisted && (own || row.asked))) out.push({ name: 'Anhänge', status: 'failed', code: 'attachments_unread', reason: 'Nicht alle Anhänge der Mail ließen sich lesen (attachments_unread)' });
  if (row.asked) out.unshift(before.find((p) => p.whole && p.status === 'sent' && !p.missing) || { name: 'E-Mail als PDF', mime: 'application/pdf', whole: true, status: 'todo' });
  return out;
}

/** → { name, mime, bytes } of a part, fetched now */
async function fetchFile(email, row, part, mail) {
  if (part.whole) return { ...(await mailDms.mailPdf(email, row.id)), mime: 'application/pdf' };
  const att = mailDms.find(mail.attachments, part);
  if (!att) throw new Error('Anhang nicht mehr in der Mail gefunden');
  return { name: part.name, mime: part.mime, bytes: await mailDms.download(email, row.id, att.id) };
}

/** What the content shows wins over the declared type → false when the file is left out. */
async function byContent(email, row, part, file, mail, at) {
  const mime = sort.sniff(file.bytes);
  if (mailDms.TYPES.has(mime)) file.mime = part.mime = mime;
  const noise = await sort.contentRule(file.bytes, file.mime, ownOf(email, row, mail));
  if (noise) { Object.assign(part, { status: 'dropped', reason: noise, noise: true }); return false; }
  if (mailDms.TYPES.has(file.mime)) return true;
  const reason = 'Dateityp kann nicht ins DMS (nur PDF und Bilder)';
  if (row.asked || ownOf(email, row, mail)) fail(part, 'type_unsupported', reason, at, true);
  else Object.assign(part, { status: 'dropped', reason });
  return false;
}

async function post(email, role, row, part, file, mail) {
  const paymentId = (seen(email, 'mail', row.id) || seen(email, 'pay-mail', row.id))?.payment_id;
  const out = await mailDms.hand(email, role, { file, ref: part.ref, whole: part.whole, paymentId, mail: { subject: row.subject, from: row.sender, url: mailDms.mailUrl(email, row.id), ...(ownOf(email, row, mail) ? { own_scan: true } : {}) } });
  const status = out.duplicate ? (['filed', 'working'].includes(out.status) ? out.status : 'review') : 'working';
  Object.assign(part, { status: 'sent', dms: status, number: out.number, ...(out.duplicate ? { dup: true } : {}) });
  if (status === 'review') part.problem = out.problem;
  mark(email, 'dms', part.ref, status === 'filed' ? 'duplicate' : 'sent');
}

/** → false when the DMS takes nothing right now (no inbox folder, a run in progress). */
async function send(email, role, row, part, mail, at) {
  let file;
  try {
    file = await fetchFile(email, row, part, mail);
    if (!part.whole && !(await byContent(email, row, part, file, mail, at))) return true;
  } catch (e) { fail(part, part.whole ? 'mail_pdf' : 'gmail_download', e.message, at); return true; }
  part.ref = part.whole ? mailDms.wholeRef(row.id) : mailDms.refOf(row.id, file.bytes);
  if (file.bytes.length > mailDms.MAX_BYTES) { fail(part, 'too_large', TOO_LARGE, at, true); return true; }
  const known = seen(email, 'dms', part.ref)?.outcome;
  if (!row.asked && ['sent', 'duplicate'].includes(known)) { succeeded(part); Object.assign(part, { status: 'sent', dms: known === 'duplicate' ? 'filed' : 'working', sentAt: at.toISOString() }); return true; } // handed over before
  try {
    await post(email, role, row, part, file, mail);
    succeeded(part); part.sentAt = at.toISOString();
  } catch (e) {
    if (e.status === 409) {
      row.code = /Eingangsordner/.test(e.message) ? 'dms_no_inbox' : 'dms_busy'; row.problem = `${e.message} (${row.code})`;
      return false;
    }
    const code = REFUSED.has(e.status) ? 'dms_rejected' : !e.status ? 'dms_unreachable' : e.status >= 500 ? 'dms_error' : 'dms_denied';
    fail(part, code, e.message, at, code === 'dms_rejected');
  }
  return true;
}

/** The same file once more: the DMS takes it once and says where it stands (for a duplicate of another mail). */
async function again(email, role, row, part) {
  const mail = await mailDms.read(email, row.id);
  const file = await fetchFile(email, row, part, mail);
  await post(email, role, row, part, file, mail);
}

function readFailed(row, e, at) {
  Object.assign(row, { code: 'gmail_read', problem: `Mail nicht lesbar (gmail_read): ${e.message}`.slice(0, 200) });
  if (!failed(row, 'gmail_read', at)) return;
  // Given up: what is known about the mail stays, the rest counts as failed.
  row.parts = (row.parts || []).map((p) => (p.status === 'todo' ? { ...p, status: 'failed', code: 'gmail_read', reason: row.problem } : p));
  if (!row.parts.some((p) => p.status === 'failed')) row.parts.push({ name: 'E-Mail', status: 'failed', code: 'gmail_read', reason: row.problem });
  delete row.problem; delete row.rebuild;
}

/** budget = { files, until, at }. Changes the row. */
async function process(email, role, row, budget) {
  delete row.code; delete row.problem;
  const { at } = budget;
  let mail;
  try { mail = await mailDms.read(email, row.id); } catch (e) { if (mailDms.isGone(e)) row.gone = true; else readFailed(row, e, at); return; }
  delete row.tries; delete row.failedSince;
  row.sender = mail.from || row.sender; row.subject = mail.subject === '(kein Betreff)' ? '' : mail.subject || row.subject;
  if (!row.parts || row.rebuild) { row.parts = await parts(email, row, mail, at); delete row.rebuild; }
  for (const part of row.parts.filter((p) => p.status === 'todo' && !(Date.parse(p.after) > at))) {
    if (budget.files <= 0 || Date.now() > budget.until) break;
    budget.files -= 1;
    if (!(await send(email, role, row, part, mail, at))) break;
  }
}

module.exports = { process, again };
