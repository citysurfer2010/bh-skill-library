'use strict';
/** The photos_pdf tool: makes the PDF at once, shows it on a card, and saves it to Drive only after yes. */
const store = require('./store');
const gateway = require('./gateway');
const photoPdf = require('./photo-pdf');
const { publish } = require('./events');

const TOOL = 'zottel_photos_pdf';
const UPLOAD = 'google_drive_upload_file';
const DEFINITION = { type: 'function', function: { name: 'photos_pdf', description: 'Turn photos the user sent into one clean PDF: found, straightened and cut to the paper or card, compressed. The user sees it on a card and saves it to Google Drive with one tap. Use the Foto-Id values shown next to the photos.', parameters: { type: 'object', required: ['photos', 'kind', 'name'], properties: {
  photos: { type: 'array', items: { type: 'string' }, description: 'Foto-Id values in page order, e.g. front before back' },
  kind: { type: 'string', enum: photoPdf.KINDS, description: 'id-card: ID card, health insurance card, driving licence, bank card; front and back at real size on one A4 page. document: letters, receipts, forms; one A4 page each. photo: keep the whole picture.' },
  name: { type: 'string', description: 'File name with .pdf, e.g. "Personalausweis Anne Biskup.pdf"' },
  parentId: { type: 'string', description: 'Drive folder id, if the user named a folder' },
} } } };

const pdfName = (name) => { const n = String(name || 'Fotos').replace(/[\u0000-\u001f\\/]/g, '_').trim().slice(0, 120) || 'Fotos'; return /\.pdf$/i.test(n) ? n : `${n}.pdf`; };
const isPhotoPdf = (tool) => tool === TOOL;

/** → { content } when nothing waits, or null after the card is shown. */
async function propose(chat, email, call, args, lookOnly) {
  if (lookOnly) return { content: lookOnly };
  const ids = Array.isArray(args.photos) ? args.photos.map(String) : [];
  if (!ids.length) return { content: 'Fehler: photos fehlt, gib die Foto-Id der Bilder an.' };
  const photos = store.photosOf(chat.id, ids.slice(0, photoPdf.MAX_PHOTOS + 1));
  const missing = ids.filter((id, i) => !photos[i]);
  if (missing.length) return { content: `Fehler: Diese Fotos gibt es in diesem Gespräch nicht (mehr): ${missing.join(', ')}. Bilder werden 7 Tage aufbewahrt, danach muss der User sie neu schicken.` };
  publish(chat.id, { type: 'tool', state: 'start', name: TOOL, action: false });
  let made;
  try { made = await photoPdf.make(photos, args.kind); } catch (e) {
    publish(chat.id, { type: 'tool', state: 'failed', name: TOOL, action: false });
    return { content: `Fehler: ${e.message}` };
  }
  publish(chat.id, { type: 'tool', state: 'done', name: TOOL, action: false });
  const name = pdfName(args.name);
  const shown = { name, kind: args.kind, pages: made.pages, photos: photos.length, cut: made.cut, size: made.pdf.length, ...(args.parentId ? { parentId: String(args.parentId) } : {}) };
  const card = store.addCard(chat.id, { tool: TOOL, args: shown, toolCallId: call.id, hint: args.kind !== 'photo' && made.cut < photos.length ? 'Nicht jedes Foto ließ sich zuschneiden, dort steht das ganze Bild.' : null });
  store.addCardFile(card.id, name, 'application/pdf', made.pdf);
  made.previews.forEach((p, i) => store.addCardFile(card.id, `Seite ${i + 1}.jpg`, 'image/jpeg', p));
  publish(chat.id, { type: 'card', card: store.cardById(card.id) });
  return null;
}

/** After yes: the PDF goes to Drive. */
async function save(email, card, data) {
  const file = store.cardFiles(card.id).find((f) => f.mime === 'application/pdf');
  const bytes = file && data(file.id);
  if (!bytes) throw new Error('Das PDF ist nicht mehr da, bitte neu erstellen lassen');
  return gateway.callTool(email, UPLOAD, { content: bytes.toString('base64'), contentEncoding: 'base64', fileName: card.args.name, mimeType: 'application/pdf', ...(card.args.parentId ? { parentId: card.args.parentId } : {}) });
}

module.exports = { DEFINITION, TOOL, propose, save, isPhotoPdf, pdfName };
