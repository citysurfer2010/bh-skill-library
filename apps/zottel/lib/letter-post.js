'use strict';
/**
 * Letters by post (LetterXpress): the PDF from Drive is checked first without sending (address in the window field,
 * pages, price), shown on a card, and goes to print only after the click on "Per Post senden". Costs money, so never
 * by word and never "always allowed".
 */
const { PDFDocument } = require('pdf-lib');
const store = require('./store');
const gateway = require('./gateway');
const { publish } = require('./events');

const TOOL = 'zottel_post_letter';
const REGISTERED = { none: 'Standardbrief', einwurf: 'Einschreiben Einwurf', einschreiben: 'Einschreiben' };
// Only this card may call these; through use_tool the model would have to pass the whole PDF.
const INTERNAL = new Set(['google_drive_pdfBytes', 'letterxpress_check_letter', 'letterxpress_send_letter']);
const DEFINITION = { type: 'function', function: { name: 'post_letter', description: 'Send a letter by post (printed, enveloped and posted by LetterXpress; costs money). Takes a PDF or Google Doc in Drive, usually the PDF from google_docs_createLetter. Checks the address in the window field and the price first and shows a card; the letter goes out only after the user taps "Per Post senden".', parameters: { type: 'object', required: ['driveFileId'], properties: {
  driveFileId: { type: 'string', description: 'Drive id of the letter (PDF or Google Doc)' },
  registered: { type: 'string', enum: Object.keys(REGISTERED), description: 'einwurf = Einschreiben Einwurf (proof of delivery into the mailbox), einschreiben = handed over against signature. Default none.' },
  color: { type: 'boolean', description: 'Colour print, default black and white' },
  duplex: { type: 'boolean', description: 'Both sides, default one side' },
  dispatchDate: { type: 'string', description: 'Only if the person wants a later date: YYYY-MM-DD' },
} } } };

const isPostLetter = (tool) => tool === TOOL;
const isInternal = (name) => INTERNAL.has(name);
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
// LetterXpress reads the whole window: the small sender line ("Name · Straße · Ort") comes first, then the recipient.
const recipientOf = (address) => { const parts = String(address || '').split(/,\s*/).map((p) => p.trim()).filter(Boolean); return (parts[0]?.includes(' · ') ? parts.slice(1) : parts).join(', '); };
const plausible = (address, abroad) => !!address && (abroad || /\b\d{5}\b/.test(address)) && !/sehr geehrte|liebe |betreff|hallo /i.test(address);
const euro = (n) => `${Number(n).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/** → { content } when nothing waits, or null after the card is shown. */
async function propose(chat, email, call, args, lookOnly) {
  if (lookOnly) return { content: lookOnly };
  const reg = args.registered && args.registered !== 'none' ? String(args.registered) : 'none';
  if (!REGISTERED[reg]) return { content: 'Fehler: registered muss none, einwurf oder einschreiben sein.' };
  if (args.dispatchDate && !/^\d{4}-\d{2}-\d{2}$/.test(args.dispatchDate)) return { content: 'Fehler: dispatchDate im Format JJJJ-MM-TT.' };
  const options = { color: !!args.color, duplex: !!args.duplex };
  publish(chat.id, { type: 'tool', state: 'start', name: TOOL, action: false });
  try {
    const file = parse(await gateway.callTool(email, 'google_drive_pdfBytes', { fileId: String(args.driveFileId || '') }));
    if (!file?.base64) throw new Error('Der Brief ließ sich nicht aus Drive laden');
    const pdf = Buffer.from(file.base64, 'base64');
    const pages = (await PDFDocument.load(pdf, { ignoreEncryption: true })).getPageCount();
    const check = parse(await gateway.callTool(email, 'letterxpress_check_letter', { pdfBase64: file.base64, ...options, registered: reg }));
    // A real address has a postcode and no salutation; anything else was read from the wrong place (08.12.2026).
    const recipient = recipientOf(check?.address);
    if (!plausible(recipient, args.international)) {
      publish(chat.id, { type: 'tool', state: 'failed', name: TOOL, action: false });
      return { content: `Fehler: LetterXpress findet im Brief keine Anschrift im Adressfeld (Fenster oben links, DIN 5008)${check?.address ? `, gelesen wurde dort „${String(check.address).slice(0, 120)}“` : ''}. Nicht gesendet. Lege den Brief mit google_docs_createLetter neu an und prüfe die Empfängeranschrift.` };
    }
    if (check.problem) {
      publish(chat.id, { type: 'tool', state: 'failed', name: TOOL, action: false });
      return { content: `Fehler: ${check.problem}. Nicht gesendet. Rufe google_docs_fitLetter mit der ID des Google-Dokuments auf (der Text bleibt gleich), dann passt die Anschrift, und sende danach das neue PDF.` };
    }
    const [price, balance] = await Promise.all([
      gateway.callTool(email, 'letterxpress_price', { pages, ...options, registered: reg }).then(parse),
      gateway.callTool(email, 'letterxpress_balance', {}).then(parse).catch(() => null),
    ]);
    publish(chat.id, { type: 'tool', state: 'done', name: TOOL, action: false });
    const shown = { file: file.filename, address: recipient, pages, shipping: REGISTERED[reg], registered: reg, ...options, price: price?.price ?? check.price, balance: balance?.balance ?? null, ...(args.dispatchDate ? { dispatchDate: args.dispatchDate } : {}) };
    const short = shown.balance !== null && shown.price !== null && shown.balance < shown.price;
    const card = store.addCard(chat.id, { tool: TOOL, args: shown, toolCallId: call.id, hint: short ? `Das Guthaben reicht nicht (${euro(shown.balance)}). Bitte zuerst im LetterXpress-Kundenbereich aufladen.` : null });
    store.addCardFile(card.id, file.filename, 'application/pdf', pdf);
    publish(chat.id, { type: 'card', card: store.cardById(card.id) });
    return null;
  } catch (e) {
    publish(chat.id, { type: 'tool', state: 'failed', name: TOOL, action: false });
    return { content: `Fehler: ${e.message}` };
  }
}

/** After the click: the letter goes to print. */
async function send(email, card, data) {
  const file = store.cardFiles(card.id).find((f) => f.mime === 'application/pdf');
  const bytes = file && data(file.id);
  if (!bytes) throw new Error('Der Brief ist nicht mehr da, bitte neu vorbereiten lassen');
  const a = card.args;
  const out = await gateway.callTool(email, 'letterxpress_send_letter', { pdfBase64: bytes.toString('base64'), filename: a.file, registered: a.registered, color: !!a.color, duplex: !!a.duplex, ...(a.dispatchDate ? { dispatchDate: a.dispatchDate } : {}), notice: `Zottel ${email}`.slice(0, 255) });
  return `${out}\n\nDer Brief ist an LetterXpress übergeben. Innerhalb von 15 Minuten lässt er sich noch mit letterxpress_cancel_job stornieren.`;
}

module.exports = { recipientOf, DEFINITION, TOOL, REGISTERED, propose, send, isPostLetter, isInternal };
