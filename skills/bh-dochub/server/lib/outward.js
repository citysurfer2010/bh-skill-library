'use strict';
/**
 * send, remind, void: they reach other people. Without confirm only a preview with a check value; executing needs
 * confirm:true and the value of exactly that preview. A check value works once; an unclear answer is never retried.
 */
const crypto = require('crypto');
const read = require('./dochub/read.js');
const write = require('./dochub/write.js');
const guard = require('./dochub/guard.js');
const { CAN_SIGN, LABEL } = require('./dochub/state.js');
const { berlin } = require('./names.js');

const checkOf = (content) => crypto.createHmac('sha256', process.env.BH_ACT_AS_SECRET || 'dochub').update(JSON.stringify(content)).digest('hex').slice(0, 16);

async function gate(args, content, lines, execute) {
  const check = checkOf(content);
  if (args.confirm !== true) return [...lines, `Vorschau, nichts ausgeführt. Nur nach ausdrücklichem Ja des Inhabers: confirm:true, check:"${check}".`].join('\n');
  if (args.check !== check) throw new Error('check passt nicht zu dieser Vorschau (etwas hat sich geändert oder es fehlt). Erst Vorschau zeigen und neu fragen.');
  const used = guard.read().used || [];
  if (used.includes(check)) throw new Error('Mit diesem check wurde schon ausgeführt. Stand mit dochub_status prüfen, nicht wiederholen.');
  guard.write({ used: [...used, check].slice(-50) });
  // Free again only when DocHub clearly refused; after anything unclear the value stays used.
  const release = () => guard.write({ used: (guard.read().used || []).filter((x) => x !== check) });
  try {
    const result = await execute();
    if (result.release) release();
    return result.text;
  } catch (e) {
    if (e.unclear) return `Unklar, ob es ausgeführt wurde (${e.message}). NICHT wiederholen; erst mit dochub_status oder in DocHub prüfen.`;
    if (e.status >= 400 && e.status < 500) release();
    throw e;
  }
}

/** The newest state of a document from the activities (verified way to its signature request). */
async function stateOf(id) {
  return (await read.documents()).find((d) => d.id === String(id)) || null;
}

async function send(args) {
  const doc = await read.document(args.document);
  const state = await stateOf(doc.id);
  if (state?.state === 'unknown') throw new Error('Der Stand der vorhandenen Anfrage ist unbekannt; in DocHub prüfen. Nichts wird gesendet.');
  if ((state?.signRequest && state.state !== 'voided') || (!state?.signRequest && doc.requestId)) throw new Error('Für dieses Dokument gibt es schon eine Anfrage (dochub_status, dochub_remind)');
  if (!doc.roles.length) throw new Error('Keine Empfänger am Dokument; erst dochub_prepare');
  const bare = doc.roles.filter((r) => !doc.fields.some((f) => f.role === r.id));
  if (bare.length) throw new Error(`Ohne Unterschriftsfeld: ${bare.map((r) => r.email).join(', ')}. Erst in DocHub Felder setzen (${doc.url}).`);
  const subject = String(args.subject || `Bitte unterschreiben: ${doc.title}`).replace(/\s+/g, ' ').trim(); // one line: it cannot imitate other lines of the preview
  if (args.message && typeof args.message !== 'string') throw new Error('message: Text erwartet.');
  const message = args.message || `Hallo,\n\nbitte unterschreibe das Dokument „${doc.title}“.\n\nViele Grüße`;
  const content = {
    act: 'send', after: state?.signRequest?.id || '', id: doc.id, title: doc.title, updated: doc.updatedAt,
    pages: doc.pages.map((p) => [p.id, p.updatedAt]), roles: doc.roles.map((r) => [r.id, r.email]),
    fields: doc.fields.map((f) => [f.id, f.role, f.page, f.type, f.x, f.y, f.width, f.height]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    subject, message,
  };
  const lines = [`Anfrage senden: ${doc.title}`, `Empfänger: ${doc.roles.map((r) => r.email).join(', ')}`, `Felder: ${doc.fields.length}`, `Betreff: ${subject}`, `Text: ${message}`, `Prüfen: ${doc.url}`,
    ...(state ? [] : ['Hinweis: Das Dokument steht nicht unter den letzten Vorgängen; eine sehr alte Anfrage wäre nicht erkennbar.']),
    await read.quota().catch(() => 'Gratis-Kontingent nicht abrufbar.')];
  return gate(args, content, lines, async () => {
    await write.createSignRequest({ documentId: doc.id, title: doc.title, roles: doc.roles, subject, message });
    return { text: `Anfrage an ${doc.roles.length} Person(en) gesendet: ${doc.title}` };
  });
}

async function open(id) {
  const state = await stateOf(id);
  if (!state) throw new Error('Dokument nicht unter den letzten Vorgängen gefunden');
  if (!state.signRequest) throw new Error('Für dieses Dokument läuft keine Anfrage');
  if (state.state !== 'waiting') throw new Error(`Für dieses Dokument läuft keine Anfrage (Stand: ${LABEL[state.state]})`);
  return state;
}

/** One reminder per person; a failure of one does not hide what happened to the others. */
async function remindEach(requestId, who) {
  const results = [];
  for (const s of who) {
    try { await write.resend(requestId, s.id); results.push({ email: s.email, sent: true }); } catch (e) {
      const refused = e.status >= 400 && e.status < 500 && !e.unclear;
      results.push({ email: s.email, refused, note: refused ? `abgelehnt (${e.message})` : `unklar, NICHT wiederholen (${e.message})` });
    }
  }
  return {
    release: results.every((r) => r.refused),
    text: results.map((r) => (r.sent ? `Erinnert: ${r.email}` : `Nicht sicher erinnert: ${r.email}, ${r.note}`)).join('\n'),
  };
}

async function remind(args) {
  const d = await open(args.document);
  const email = String(args.email || '').toLowerCase();
  const who = d.signers.filter((s) => CAN_SIGN.has(s.status) && (!email || s.email.toLowerCase() === email));
  if (!who.length) throw new Error('Niemand passt, der noch unterschreiben kann');
  return gate(args, { act: 'remind', day: berlin(), id: d.signRequest.id, who: who.map((s) => s.id) },
    [`Erinnerung senden: ${d.title}`, `Empfänger: ${who.map((s) => s.email).join(', ')}`, 'Text: Standard-Erinnerung von DocHub'],
    () => remindEach(d.signRequest.id, who));
}

async function voidRequest(args) {
  const d = await open(args.document);
  return gate(args, { act: 'void', id: d.signRequest.id }, [`Anfrage zurückziehen: ${d.title}`, `Empfänger: ${d.signers.map((s) => s.email).join(', ')}`, 'Die Unterschriftslinks werden ungültig; das lässt sich nicht rückgängig machen.'],
    async () => { await write.voidRequest(d.signRequest.id); return { text: `Zurückgezogen: ${d.title}` }; });
}

module.exports = { send, remind, voidRequest };
