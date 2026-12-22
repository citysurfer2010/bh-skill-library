'use strict';
/**
 * Documents from our templates: Google Docs in the Drive folder "03_Vorlagen" with {{…}} for the values. A script fills them,
 * so nobody (and no model) has to read or write the text. Nothing is sent; the result is a Doc to check.
 */
const apps = require('./apps');
const gateway = require('./gateway');
const events = require('./events');
const { valuesOf, LABELS, PROPOSALS } = require('./document-values');
const { only } = require('./values');
const { today } = require('./dates');
const { fail } = require('./errors');

const FOLDER = '03_Vorlagen';
const DRAFTS = 'Erstellte Dokumente';
const DOC = 'application/vnd.google-apps.document';
const DIR = 'application/vnd.google-apps.folder';

/** "• Name\n  id: X\n  type — date" → [{ name, id, type }] */
const entries = (text) => [...String(text).matchAll(/^• (.+)\n\s+id: (\S+)\n\s+(\S+)/gm)].map(([, name, id, type]) => ({ name, id, type }));
async function search(user, query) {
  try { return entries(await gateway.callTool(user.email, 'google_drive_search', { query: `${query} and trashed = false`, pageSize: 100 })); } catch (e) { throw fail(`Google Drive antwortet nicht: ${e.message}`.slice(0, 300), 502); }
}

async function folder(user) {
  const hits = await search(user, `name = '${FOLDER}' and mimeType = '${DIR}'`);
  if (!hits.length) throw fail(`Der Ordner „${FOLDER}“ fehlt in Google Drive`, 404);
  if (hits.length > 1) throw fail(`Den Ordner „${FOLDER}“ gibt es in Google Drive mehrmals`, 409);
  return hits[0].id;
}

async function templates(user) {
  const id = await folder(user);
  const items = (await search(user, `'${id}' in parents and mimeType = '${DOC}'`)).filter((t) => !t.name.startsWith('#')).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return { folder: `https://drive.google.com/drive/folders/${id}`, folder_id: id, items: items.map(({ name, id: doc }) => ({ id: doc, name })), placeholders: LABELS };
}

async function pick(wanted, user) {
  const all = await templates(user); const low = String(wanted || '').trim().toLowerCase();
  if (!low) throw fail('Vorlage fehlt');
  const exact = all.items.filter((t) => t.id === wanted || t.name.toLowerCase() === low);
  const hits = exact.length ? exact : all.items.filter((t) => t.name.toLowerCase().includes(low));
  if (hits.length !== 1) throw fail(`${hits.length ? 'Mehrere Vorlagen passen' : 'Diese Vorlage gibt es nicht'}. Vorhanden: ${all.items.map((t) => t.name).join(', ')}`, hits.length ? 409 : 404);
  return { ...hits[0], folder_id: all.folder_id };
}

/** What a template asks for and what is known: { fields: [{ name, label, value }] }, value '' = to be typed. */
async function fields(ref, query, user) {
  const template = await pick(query.template, user);
  const [found, { values }] = await Promise.all([gateway.callTool(user.email, 'google_docs_templateFields', { documentId: template.id }).then(JSON.parse), valuesOf(ref, user)]);
  return { template: { id: template.id, name: template.name }, fields: found.fields.map((name) => ({ name, label: LABELS[name] || '', value: values[name] || PROPOSALS[name] || '', ...(!values[name] && PROPOSALS[name] ? { proposed: true } : {}) })) };
}

/** The folder of the tenancy, else the drafts beside the templates. */
async function target(data, template, user) {
  const last = data.tenants[0]?.last_name;
  if (data.flat && last) {
    const hit = await gateway.callTool(user.email, 'google_drive_filing_target', { property: `${data.flat.street}, ${data.unit.unit_no}`, kind: 'mieter', tenant: last }).then(JSON.parse).catch(() => null);
    if (hit?.id) return { id: hit.id, path: Array.isArray(hit.path) ? hit.path.join(' / ') : String(hit.path || '') };
  }
  const [drafts] = await search(user, `'${template.folder_id}' in parents and name = '${DRAFTS}' and mimeType = '${DIR}'`);
  return { id: drafts?.id || template.folder_id, path: drafts ? `${FOLDER} / ${DRAFTS}` : FOLDER };
}

/** A letter goes to BH Versand as a draft at once, so that it can be looked at and sent there; a contract is signed, not posted. */
async function toDispatch(out, template, data, values, user) {
  const [, zip = '', city = ''] = /^(\d{4,5})\s+(.+)$/.exec(values.Mieter_Ort || '') || [];
  const recipients = data.tenants.map((t) => ({ contact: t.number || '', name: t.name, email: t.email || '', street: values.Mieter_Strasse || '', zip, city }));
  const title = `${template.name.replace(/^Brief\s+/, '')}${data.flat ? `, ${data.flat.street}, ${data.unit.unit_no}` : ''}`;
  const body = `${values.Mieter_Anrede || 'Sehr geehrte Damen und Herren,'}\n\nanbei erhalten Sie unser Schreiben als PDF.\n\nMit freundlichen Grüßen\n${values.Vermieter_Name || ''}`.trim();
  try {
    const s = await apps.post('dispatch', '/letters/document', { document_id: out.id, link: out.link, title, body, recipients, context: data.agreement.number, unit_key: data.unit?.finance_unit_key || data.unit?.number || '', external_key: `document:${out.id}` }, user);
    return { shipment: s.number };
  } catch (e) { return { dispatch_problem: `Der Brief ist fertig, liegt aber noch nicht in BH Versand: ${e.message}` }; }
}

/** input: { template (name or id), values: { Name: text } }; typed values win over recorded ones. */
async function create(ref, input, user) {
  only(input, ['template', 'values']);
  const typed = input.values || {};
  if (typeof typed !== 'object' || Array.isArray(typed) || Object.values(typed).some((v) => !['string', 'number'].includes(typeof v) || String(v).length > 5000)) throw fail('values: je Platzhalter ein Text');
  const template = await pick(input.template, user);
  const data = await valuesOf(ref, user);
  const to = await target(data, template, user);
  const letter = /^Brief\b/.test(template.name); const values = { ...data.values, ...typed };
  const name = `${today().slice(2).replace(/-/g, '')}_${template.name}_${data.values.Mieter_Name || data.agreement.number}`;
  let out;
  try {
    out = JSON.parse(await gateway.callTool(user.email, 'google_docs_fillTemplate', { templateId: template.id, values, name, parentId: to.id, letter }));
  } catch (e) {
    const missing = /es fehlen Werte: (.+)/.exec(e.message)?.[1];
    if (missing) throw fail(`Nicht erstellt, diese Angaben fehlen: ${missing.trim()}`, 409, { code: 'missing', fields: missing.trim().split(', ') });
    throw fail(`Das Dokument ließ sich nicht erstellen: ${e.message}`.slice(0, 300), 502);
  }
  events.add('agreement', data.agreement.id, user, { kind: 'change', field: 'document', next: out.name });
  return { id: out.id, name: out.name, link: out.link, folder: to.path, template: template.name, ...(out.hint ? { hint: out.hint } : {}), ...(letter ? await toDispatch(out, template, data, values, user) : {}) };
}

module.exports = { templates, fields, create };
