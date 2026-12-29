'use strict';
/**
 * Google access of the calling person: the gateway starts one process per person with its own HOME, and the client of
 * skills/bh-google-workspace reads the login from there (same pattern as bh-family-calendar). Tests replace these functions.
 */
const google = () => '../../../bh-google-workspace/server/lib';

const io = {
  json: (...a) => require(`${google()}/gapi.js`).gapiJSON(...a),
  driveFile: (...a) => require(`${google()}/drive-bytes.js`).driveFile(...a),
  driveMeta: (...a) => require(`${google()}/drive-bytes.js`).meta(...a),
  attachments: (payload) => require(`${google()}/gmail-helpers.js`).listAttachments(payload),
  pdfText: (bytes) => require('./pdftext.js').pdfText(bytes),
};

/** Google call that must succeed; the message of Google goes on to the person. */
async function google_(method, url, body, headers) {
  const r = await io.json(method, url, body, headers);
  if (r.status < 200 || r.status >= 300) throw new Error(`Google antwortet mit ${r.status}: ${String(r.data?.error?.message || '').slice(0, 200)}`);
  return r.data;
}

module.exports = { io, google: google_ };
