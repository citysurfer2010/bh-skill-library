'use strict';
/** How far the DMS is with the files of a mail; payable documents go on to finance. Nothing stays "working" for ever. */
const dms = require('./dms-client');
const mailDms = require('./mail-dms');
const pay = require('./mail-pay');
const sender = require('./mail-send');

const DAY = 24 * 3600_000;
const END_AFTER = 60 * DAY;

const statusOf = (docs) => (docs.some((d) => d.status === 'working') ? 'working' : docs.some((d) => d.status === 'review') ? 'review' : 'filed');

async function check(email, role, row, at) {
  let docs;
  try { docs = (await dms.ofMail(email, role, row.id)).documents || []; } catch (e) {
    Object.assign(row, { code: 'status_check', problem: `Stand im DMS nicht abrufbar (status_check): ${e.message}`.slice(0, 200) });
    return;
  }
  delete row.code; delete row.problem;
  row.checked = true;
  for (const part of row.parts.filter((p) => p.status === 'sent')) {
    const mine = docs.filter((d) => d.part === part.ref);
    part.sentAt ||= at.toISOString();
    if (mine.length) {
      part.dms = statusOf(mine);
      delete part.missing;
      part.problem = mine.find((d) => d.problem)?.problem;
    } else if (part.dup) {
      // A duplicate belongs to another mail, so it is not in the answer: handing it over again says where it stands.
      if (part.dms !== 'filed' && at - Date.parse(part.sentAt) >= DAY) {
        part.sentAt = at.toISOString();
        await sender.again(email, role, row, part).catch((e) => Object.assign(row, { code: 'status_check', problem: `Stand im DMS nicht abrufbar (status_check): ${e.message}`.slice(0, 200) }));
      }
    } else if (part.dms === 'working' && at - Date.parse(part.sentAt) > DAY) Object.assign(part, { dms: 'review', missing: true, problem: 'Das DMS kennt den Beleg nicht (dms_missing)' });
  }
  if (!row.subject) row.subject = await mailDms.read(email, row.id).then((m) => m.subject, () => ''); // a mail taken over from before
  await pay.handle(email, role, row, docs, at);
}

/** After 60 days whatever is still open goes to the person, with the reason. */
function expire(row, at) {
  if (!row.since || at - Date.parse(row.since) <= END_AFTER) return;
  for (const p of row.parts || []) {
    if (p.status === 'todo') Object.assign(p, { status: 'failed', code: 'dms_timeout', reason: 'Seit 60 Tagen nicht übergeben (dms_timeout)' });
    if (p.status === 'sent' && p.dms === 'working') Object.assign(p, { dms: 'review', problem: 'Seit 60 Tagen nicht fertig (dms_timeout)' });
  }
  if (row.payWait) { row.hint = 'Rechnung bitte prüfen: Die Übergabe an die Finanzen kam in 60 Tagen nicht zustande.'; delete row.payWait; }
  row.checked = true;
}

module.exports = { check, expire, END_AFTER };
