'use strict';
/** Changing DocHub: upload, signers, fields, and the three requests that act outward. None of them is ever repeated. */
const crypto = require('crypto');
const { config, request } = require('./session.js');
const { entityId } = require('./read.js');

async function byFingerprint(md5) {
  try {
    const answer = await request('POST', '/api/v1/documents/source-with-upload-fingerprint', { write: false, body: { source: { upload_fingerprint: md5 } } });
    return answer?.data?.id || '';
  } catch (e) { if (e.status === 404) return ''; throw e; }
}

/** The file storage DocHub names; it gets the form fields and the file, nothing of the session. */
async function store(bytes, filename) {
  const { url, fields } = await request('POST', '/api/v1/s3-direct', { body: { import_type: 'document', filename } });
  const target = new URL(url);
  if (!config.uploadHosts.test(target.hostname) || (config.secure && target.protocol !== 'https:')) throw new Error('Unerwartetes Upload-Ziel');
  const form = new FormData();
  for (const [k, v] of Object.entries(fields || {})) form.append(k, v);
  form.append('Content-Type', 'application/pdf'); // the storage's policy asks for it
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), filename);
  const res = await fetch(target, { method: 'POST', body: form, redirect: 'manual', signal: AbortSignal.timeout(60_000) });
  if (res.status >= 300) throw new Error(`Upload antwortet ${res.status}`);
  return String(fields.key).replace('${filename}', filename);
}

/** → { id, reused }: the same file is not uploaded twice. */
async function upload(bytes, filename) {
  const md5 = crypto.createHash('md5').update(bytes).digest('hex');
  const known = await byFingerprint(md5);
  if (known) return { id: known, reused: true };
  const key = await store(bytes, filename);
  const owner = await entityId();
  await request('POST', '/api/v1/import-source-file-tasks', { body: { data: { type: 'import-source-file-tasks', attributes: {
    's3-direct-key': key, 'create-document-params': { title: filename.replace(/\.pdf$/i, ''), privacy: 'PRIVATE', is_template: false, owner_entity_id: owner, creates_document: true },
  } } } });
  for (let i = 0; i < 10; i += 1) {
    await new Promise((r) => setTimeout(r, config.pollMs));
    const id = await byFingerprint(md5);
    if (id) return { id, reused: false };
  }
  throw new Error('Upload angenommen, das Dokument ist noch nicht da; nicht erneut hochladen, später in dochub_list nachsehen');
}

const addRoles = (documentId, emails) => request('POST', '/api/v1/document-roles/create-with-emails', { body: { document_id: documentId, emails, badge_colors: [] } });

/** fields: [{ pageId, roleId, type: 'dhSignature'|'dhAutoDate', x, y, width, height }]; y counts from the bottom of the page. */
const addFields = (fields) => request('POST', '/api/v1/formfields/create-many', { body: { data: fields.map((f) => ({
  type: 'formfields',
  attributes: { ff_type: f.type, width: f.width, height: f.height, mbox_offset_x: f.x, mbox_offset_y: f.y, is_required: true, multiline: false },
  relationships: { page: { data: { type: 'pages', id: f.pageId } }, document_role: { data: { type: 'document-role', id: f.roleId } } },
})) } });

async function createSignRequest({ documentId, title, roles, subject, message }) {
  const owner = await entityId();
  return request('POST', '/api/v1/sign-requests/create-with-document-roles', { body: {
    document_id: documentId, owner_entity_id: owner, title, has_queue: false,
    document_roles: roles.map((r, i) => ({ id: r.id, queue_position: i + 1, is_enabled: true, email: r.email, signer_type: 'default', require_verification: false })),
    new_sign_request_copy: { privacy: 'PRIVATE', owner_entity_id: owner }, email_content: { subject, body: message },
    reminders_enabled: false, sender_receives_final_copy: true, draw_only_signatures: false,
  } });
}

const resend = (id, signerId) => request('POST', '/api/v1/sign-requests/resend-email', { body: { id, signer_id: signerId } });
const voidRequest = (id) => request('POST', `/api/v1/sign-requests/${encodeURIComponent(id)}/void`, { body: {} });

module.exports = { upload, addRoles, addFields, createSignRequest, resend, voidRequest };
