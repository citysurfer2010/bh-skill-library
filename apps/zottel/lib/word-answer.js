'use strict';
/**
 * Cards answered in words, typed or dictated: a clear yes runs the card, a clear no rejects it,
 * anything else is a change wish: the open cards are dropped and the text goes to Zottel.
 * A mail that would go out still needs the click on "Senden".
 */
const store = require('./store');
const mailCard = require('./mail-card');
const eventCard = require('./event-card');
const dochubCard = require('./dochub-card');
const { publish } = require('./events');

const YES = new Set('ja jo jep jap jawohl yes ok okay okey oki passt mach machs machen los gerne gern einverstanden genau ausführen anlegen ändern speichern stimmt richtig super prima perfekt top gut fein'.split(' '));
const NO = new Set('nein nö noe ne nee no nicht abbrechen abbruch stopp stop lass verwerfen ablehnen vergiss falsch'.split(' '));
const FILL = new Set('das so es bitte danke einfach alles klar dann mal ruhig auch doch jetzt sein bleiben genauso gerade sofort zottel'.split(' '));
const MAX_WORDS = 6;

/** 'yes', 'no' or null for a change wish. */
function kind(text) {
  const words = String(text).toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!words.length || words.length > MAX_WORDS || words.some((w) => !YES.has(w) && !NO.has(w) && !FILL.has(w))) return null;
  const yes = words.some((w) => YES.has(w)); const no = words.some((w) => NO.has(w));
  if (yes === no) return null;
  return yes ? 'yes' : 'no';
}

const sends = (card) => mailCard.isMail(card.tool) && !/_createDraft$/.test(card.tool);

/** The card checks a click would get. Returns an error text or null. */
function problem(card, args) {
  if (card.mail) return mailCard.problem({ to: card.args.to, cc: card.args.cc || '', bcc: card.args.bcc || '', ...args });
  if (card.event) return eventCard.problem(card.tool, card.args, args);
  return null;
}

/**
 * values: what the open cards show right now, by card id (unsaved edits included).
 * Returns { answer } or { error, status }.
 */
async function answer(chat, email, text, values, agent) {
  const open = store.cardsOf(chat.id).filter((c) => c.status === 'pending');
  const said = kind(text);
  if (said === 'yes') {
    if (open.length > 1) return { status: 409, error: 'Es sind mehrere Karten offen. Bitte auf der Karte antworten, welche gelten soll.' };
    const [card] = open;
    if (sends(card)) return { status: 409, error: 'Eine E-Mail geht nur mit „Senden“ auf der Karte raus.' };
    if (card.tool === 'zottel_submit_form') return { status: 409, error: 'Ein Formular geht nur mit „Absenden“ auf der Karte raus.' };
    if (dochubCard.isGated(card.tool)) return { status: 409, error: 'Bei DocHub zählt nur der Knopf auf der Karte.' };
    if (card.tool === 'zottel_post_letter') return { status: 409, error: 'Ein Brief geht nur mit „Per Post senden“ auf der Karte raus.' };
    const args = values?.[card.id] && typeof values[card.id] === 'object' ? values[card.id] : undefined;
    const wrong = args && problem(card, args);
    if (wrong) return { status: 400, error: wrong };
    agent.decide(card, email, 'once', args).catch((e) => console.error(`[zottel] ${e.message}`));
    return { answer: 'yes' };
  }
  if (said === 'no') {
    (async () => { for (const card of open) await agent.decide(card, email, 'reject'); })().catch((e) => console.error(`[zottel] ${e.message}`));
    return { answer: 'no' };
  }
  for (const card of open) {
    store.finishCard(card.id, 'rejected', null); store.dropCardFiles(card.id);
    store.addMessage(chat.id, { role: 'tool', content: 'Nicht ausgeführt. Der User möchte es anders, siehe seine nächste Nachricht. Lege bei Bedarf eine neue Karte mit der Änderung vor.', toolCallId: card.tool_call_id, toolName: card.tool });
    publish(chat.id, { type: 'card', card: store.cardById(card.id) });
  }
  return { answer: 'change' };
}

module.exports = { kind, answer };
