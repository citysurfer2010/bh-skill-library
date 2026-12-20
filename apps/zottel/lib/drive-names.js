'use strict';
/**
 * Drive attachments keep their name from Drive. 18.12.2026: the model copied a long file name by hand and
 * misspelled a street name in it. Reading only; if Drive does not answer, the given name stays.
 */
const gateway = require('./gateway');
const mailCard = require('./mail-card');

const GOOGLE = 'application/vnd.google-apps.';

async function nameOf(email, fileId) {
  try {
    const m = JSON.parse(await gateway.callTool(email, 'google_drive_get_file_metadata', { fileId, format: 'json' }));
    if (typeof m?.name !== 'string' || !m.name.trim()) return null;
    // Google Docs go out as PDF (see drive-bytes in the Google service).
    return String(m.mimeType || '').startsWith(GOOGLE) && !/\.pdf$/i.test(m.name) ? `${m.name}.pdf` : m.name;
  } catch { return null; }
}

/** → the arguments with every Drive attachment named as in Drive. */
async function apply(email, tool, args) {
  if (!mailCard.isComposer(tool) || !Array.isArray(args?.attachments)) return args;
  const attachments = await Promise.all(args.attachments.map(async (a) => {
    if (!a || typeof a !== 'object' || !/^[\w-]{10,}$/.test(String(a.driveFileId || ''))) return a;
    const name = await nameOf(email, a.driveFileId);
    return name ? { ...a, filename: name } : a;
  }));
  return { ...args, attachments };
}

module.exports = { apply };
