'use strict';
/**
 * The mail of an action: a draft in the person's own Gmail. It is read, may be changed, and goes out only by the click of that person
 * (routes/table.js PERSON). Gmail deletes a draft when it is sent, so a second click can never send it twice.
 */
const crypto = require('crypto');
const { tx } = require('./db');
const { fail } = require('./errors');
const { load } = require('./access');
const gateway = require('./gateway');
const events = require('./events');
const tasks = require('./tasks');
const mailText = require('./mail-text');

const GONE = 'Der Entwurf liegt nicht mehr in deinem Gmail. Er wurde dort wohl schon gesendet oder gelöscht. Bitte unter „Gesendet“ nachsehen und die Aktion dann abhaken.';
const busy = new Set();
/** After a failed attempt that had already saved the person's change: what they saw → what lies in Gmail since. */
const saved = new Map();

function find(ref, id, actor) {
  const c = load(ref, actor); const t = tasks.row(c, id);
  if (t.kind !== 'mail') throw fail('Diese Aktion hat keine E-Mail');
  if (t.done_at) throw fail('Diese Aktion ist schon erledigt', 409);
  if (t.created_by !== actor.email) throw fail('Der Entwurf liegt im Postfach einer anderen Person', 403);
  return { c, t };
}

async function draft(t, actor) {
  let raw;
  try { raw = await gateway.callTool(actor.email, 'google_gmail_getDraft', { draftId: t.draft_id }); } catch (e) {
    if (e.fromTool && /\b404\b|not found/i.test(e.message)) throw fail(GONE, 410);
    throw fail(`Gmail ist gerade nicht erreichbar: ${e.message}`.slice(0, 300), 502);
  }
  const d = JSON.parse(raw); const { own, below } = mailText.split(d.html ? d.body : mailText.fromPlain(d.body));
  const rev = crypto.createHash('sha256').update(JSON.stringify([d.to, d.cc, d.bcc, d.subject, d.body, d.attachments])).digest('hex').slice(0, 24);
  return { d, below, shown: { to: d.to, cc: d.cc, subject: d.subject, html: mailText.sanitize(own), below: mailText.sanitize(below), attachments: (d.attachments || []).map((a) => a.filename), rev } };
}

const read = async (ref, id, actor) => (await draft(find(ref, id, actor).t, actor)).shown;

/** input: rev of what was seen, to, cc, subject as the person leaves them, and html only if the text was changed. */
async function send(ref, id, input, actor) {
  const { c, t } = find(ref, id, actor);
  if (busy.has(t.id)) throw fail('Die E-Mail wird gerade gesendet', 409);
  busy.add(t.id);
  try {
    const { d, below, shown } = await draft(t, actor);
    if (input.rev !== shown.rev && saved.get(t.id) !== `${input.rev} ${shown.rev}`) throw fail('Der Entwurf wurde inzwischen in Gmail geändert. Bitte neu öffnen und noch einmal ansehen.', 409);
    const next = Object.fromEntries(['to', 'cc', 'subject'].map((k) => [k, input[k] === undefined ? shown[k] : String(input[k]).replace(/[\r\n]+/g, ' ').trim()]));
    next.html = input.html === undefined ? shown.html : mailText.sanitize(input.html);
    if (!/@/.test(next.to)) throw fail('Empfänger fehlt');
    if (!next.subject || !mailText.toText(next.html)) throw fail('Betreff und Text dürfen nicht leer sein');
    // the case number stays in the subject: the answer finds its case by it
    if (!next.subject.includes(c.number)) next.subject = `${next.subject} [${c.number}]`;
    if (['to', 'cc', 'subject', 'html'].some((k) => next[k] !== shown[k])) {
      const same = next.html === shown.html; const body = same ? d.body : next.html + below;
      try { await gateway.callTool(actor.email, 'google_gmail_updateDraft', { draftId: t.draft_id, to: next.to, ...(next.cc ? { cc: next.cc } : {}), ...(d.bcc ? { bcc: d.bcc } : {}), subject: next.subject, body, html: !same || !!d.html, signature: false }); } catch (e) { throw fail(`Nicht gesendet, die Änderung ließ sich nicht speichern: ${e.message}`.slice(0, 300), 502); }
    }
    try { await gateway.callTool(actor.email, 'google_gmail_sendDraft', { draftId: t.draft_id }); } catch (e) {
      await draft(t, actor).then((now) => saved.set(t.id, `${input.rev} ${now.shown.rev}`), () => {});
      throw fail(e.fromTool ? `Gmail hat nicht gesendet: ${e.message}`.slice(0, 300) : 'Keine Antwort von Gmail. Bitte dort unter „Gesendet“ nachsehen, bevor du es noch einmal versuchst.', 502);
    }
    saved.delete(t.id);
    return tx(() => {
      tasks.finish(c, t, actor, 'Gesendet');
      events.add(c.id, actor, { kind: 'letter', text: `E-Mail gesendet an ${next.to}: ${next.subject}\n\n${mailText.toText(next.html)}` });
      return require('./view').detail(c, actor);
    });
  } finally { busy.delete(t.id); }
}

module.exports = { read, send };
