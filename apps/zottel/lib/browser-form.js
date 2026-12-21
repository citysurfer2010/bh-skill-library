'use strict';
/**
 * Online forms through the central browser (skills/bh-browser). Reading, filling and navigating run without a card.
 * Sending goes only through submit_form: Zottel reads the filled page, takes a screenshot and shows a card with the
 * page and the values; browser_submit is called only after the click on "Absenden". Uploads, screenshots, the
 * submit call itself and the portal calls of BH Keys (login, download) are internal: the model cannot reach them through use_tool.
 */
const store = require('./store');
const gateway = require('./gateway');
const { publish } = require('./events');

const TOOL = 'zottel_submit_form';
// Only these flows may call them; through use_tool the model could send a form without the card.
const INTERNAL = new Set(['browser_submit', 'browser_upload', 'browser_screenshot', 'browser_login', 'browser_download']);
const LOOKING = new Set(['browser_open', 'browser_read', 'browser_close', 'browser_job_status', 'browser_job_list']);
const FREE = new Set([...LOOKING, 'browser_fill', 'browser_click', 'browser_job_start', 'browser_job_cancel']);
const MISSING = 'Fehler: Es fehlen Angaben.';

const DEFINITIONS = [
  { type: 'function', function: { name: 'submit_form', description: 'Submit the online form that is open in the browser (after browser_open, browser_fill and browser_click). Shows the person a card with a screenshot of the filled form, the page and the values; the form is sent only after the person taps "Absenden". Call it once the form is filled completely; ref is the ref of the button that sends (kind "submit" in the page result).', parameters: { type: 'object', required: ['ref'], properties: { ref: { type: 'string', description: 'Ref of the sending button, e.g. "f12"' } } } } },
  { type: 'function', function: { name: 'form_upload', description: 'Put a file from Google Drive into a file field of the open online form (ref of the field with type "file" from browser_read). Takes the Drive id of a PDF or Google Doc.', parameters: { type: 'object', required: ['ref', 'driveFileId'], properties: { ref: { type: 'string', description: 'Ref of the file field' }, driveFileId: { type: 'string', description: 'Drive id of the file' } } } } },
];

const isSubmitForm = (tool) => tool === TOOL;
const isInternal = (name) => INTERNAL.has(name);
const isFree = (name) => FREE.has(name);
const isBrowser = (name) => /^browser_/.test(name);
/** Looking a page up and reading the status of a job also works in the mode "Nur schauen". */
const lookBlocked = (name) => !LOOKING.has(name);
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };

/** Addresses a call would open: they must come from a search or from the person (see knownPage in tool-run). */
function urlsOf(name, args) {
  if (name === 'browser_open') return [String(args?.url || '')];
  if (name === 'browser_job_start') return (Array.isArray(args?.steps) ? args.steps : []).filter((s) => s?.op === 'open').map((s) => String(s.url || ''));
  return [];
}
/** An error text when the call is not allowed for the model, else null. */
function check(name, args) {
  if (name === 'browser_job_start' && (Array.isArray(args?.steps) ? args.steps : []).some((s) => s?.op === 'upload' || s?.op === 'screenshot')) return 'Fehler: Dateien gehen nur mit form_upload, Bildschirmfotos macht Zottel selbst. Lass diese Schritte weg.';
  return null;
}
/** The model never gets screenshots: they are large and it cannot read them. */
const prepare = (name, args) => (name === 'browser_job_status' ? { ...args, screenshot: false } : args);

const BOOLS = { true: 'Ja', false: 'Nein' };
/** What the person sees for one field: its label and the value as typed, never a password. */
function shown(f) {
  if (f.type === 'password' || f.type === 'file' && !f.value) return null;
  let v = f.value;
  if (f.type === 'checkbox') v = v ? BOOLS.true : null;
  else if (f.type === 'select') { const label = (value) => f.options?.find((o) => o.value === value)?.label || value; v = Array.isArray(v) ? v.map(label).join(', ') : v === '' ? null : label(v); }
  else if (f.type === 'date') v = String(v || '').split('-').reverse().join('.');
  return v === null || v === undefined || v === '' ? null : { label: f.label || f.ref, value: String(v).slice(0, 500) };
}
const isEmpty = (f) => f.type !== 'password' && f.type !== 'checkbox' && (f.value === '' || (Array.isArray(f.value) && !f.value.length) || (f.type === 'select' && f.options?.[0]?.value === f.value && f.value === ''));

/** → { content } when nothing waits, or null after the card is shown. */
async function propose(chat, email, call, args, lookOnly) {
  if (lookOnly) return { content: lookOnly };
  if (!args.ref) return { content: `${MISSING} ref des Absenden-Knopfs fehlt.` };
  publish(chat.id, { type: 'tool', state: 'start', name: TOOL, action: false });
  const fail = (content) => { publish(chat.id, { type: 'tool', state: 'failed', name: TOOL, action: false }); return { content }; };
  try {
    const page = parse(await gateway.callTool(email, 'browser_read', {}));
    if (!page) return fail('Fehler: Die Seite ließ sich nicht lesen. Öffne das Formular mit browser_open.');
    if (page.blocker) return fail(`Fehler: ${page.blocker.message} Nichts wurde abgeschickt. Sag dem User, dass er die Seite selbst öffnen muss: ${page.url}`);
    const button = (page.buttons || []).find((b) => b.ref === String(args.ref));
    if (!button) return fail('Fehler: Diesen Knopf gibt es auf der Seite nicht. Lies die Seite mit browser_read und nimm den ref eines Knopfs mit kind "submit".');
    if (button.kind !== 'submit') return fail(`Fehler: „${button.text}“ schickt nichts ab. Zum Weitergehen nimm browser_click.`);
    const shot = parse(await gateway.callTool(email, 'browser_screenshot', {}));
    if (!shot?.base64) return fail('Fehler: Vom Formular ließ sich kein Bildschirmfoto machen. Nichts wurde abgeschickt.');
    const fields = (page.fields || []).map(shown).filter(Boolean);
    const open = (page.fields || []).filter((f) => f.required && f.type !== 'password' && (f.type === 'checkbox' ? !f.value : isEmpty(f))).map((f) => f.label || f.ref);
    const card = store.addCard(chat.id, { tool: TOOL, args: { page: page.title || page.url, address: page.url, button: button.text, fields, _ref: button.ref, _url: page.url }, toolCallId: call.id, hint: open.length ? `Pflichtfelder noch leer: ${open.join(', ')}. Die Seite wird sie vermutlich ablehnen.` : null });
    store.addCardFile(card.id, 'Formular.png', 'image/png', Buffer.from(shot.base64, 'base64'));
    publish(chat.id, { type: 'tool', state: 'done', name: TOOL, action: false });
    publish(chat.id, { type: 'card', card: store.cardById(card.id) });
    return null;
  } catch (e) { return fail(`Fehler: ${e.message}`); }
}

/** After the click: the form is sent. The model learns what the next page says. */
async function submit(email, card) {
  const a = card.args;
  const page = parse(await gateway.callTool(email, 'browser_submit', { ref: a._ref, expectUrl: a._url }));
  if (!page) throw new Error('Der Browser hat nicht geantwortet. Ob das Formular ankam, ist unklar: Seite prüfen.');
  const text = String(page.text || '').slice(0, 2500);
  return `Der Absenden-Knopf wurde gedrückt. Die Seite danach: „${page.title || ''}“ (${page.url}).\n${text}\n\nSag nur, dass es angekommen ist, wenn die Seite das bestätigt; sonst sag, was sie meldet (Fehler, fehlende Angaben).${page.blocker ? `\n${page.blocker.message}` : ''}`;
}

/** A file from Drive into a file field of the open form. Fills only; sending still needs the card. */
async function upload(chat, email, args, lookOnly) {
  if (lookOnly) return { content: lookOnly };
  if (!args.ref || !args.driveFileId) return { content: `${MISSING} ref und driveFileId.` };
  publish(chat.id, { type: 'tool', state: 'start', name: 'form_upload', action: true });
  try {
    const file = parse(await gateway.callTool(email, 'google_drive_pdfBytes', { fileId: String(args.driveFileId) }));
    if (!file?.base64) throw new Error('Die Datei ließ sich nicht aus Drive laden (es gehen PDFs und Google-Dokumente)');
    await gateway.callTool(email, 'browser_upload', { ref: String(args.ref), filename: file.filename || 'Datei.pdf', base64: file.base64 });
    publish(chat.id, { type: 'tool', state: 'done', name: 'form_upload', action: true });
    return { content: `Hochgeladen: ${file.filename || 'Datei.pdf'}. Lies die Seite mit browser_read, um das Ergebnis zu sehen.` };
  } catch (e) {
    publish(chat.id, { type: 'tool', state: 'failed', name: 'form_upload', action: true });
    return { content: `Fehler: ${e.message}` };
  }
}

module.exports = { TOOL, DEFINITIONS, isSubmitForm, isInternal, isFree, isBrowser, lookBlocked, urlsOf, check, prepare, propose, submit, upload, shown };
