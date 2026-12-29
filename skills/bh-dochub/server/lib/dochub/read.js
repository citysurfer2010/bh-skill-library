'use strict';
/** Reading from DocHub: documents with their signature requests (from the activities), one document, the free quota. */
const { login, request, download } = require('./session.js');
const guard = require('./guard.js');
const { stateOfRequest } = require('./state.js');

const enc = encodeURIComponent;
/** An attribute in whatever spelling the answer uses: compiled-pdf-id, compiled_pdf_id, compiledPdfId. */
function attr(obj, name) {
  const parts = name.split('-');
  const spellings = [name, parts.join('_'), parts.map((p, i) => (i ? p[0].toUpperCase() + p.slice(1) : p)).join('')];
  return spellings.map((k) => obj?.[k]).find((v) => v !== undefined && v !== null);
}
const rel = (item, name) => item?.relationships?.[name]?.data;

async function entityId() {
  const find = (p) => rel(p?.data, 'entity')?.id || attr(p?.data?.attributes, 'entity-id') || attr(p, 'entity-id')
    || (p?.included || []).find((i) => /^entit(y|ies)$/.test(i.type) && !/organization/i.test(attr(i.attributes, 'entity-type') || ''))?.id;
  const id = find(await login()) || find(await request('GET', '/api/v1/users/current-user'));
  if (!id) throw new Error('DocHub: eigene Konto-Kennung nicht gefunden');
  return String(id);
}

const urlOf = (d) => (d.ownerSlug ? `https://dochub.com/${d.ownerSlug}/${d.id}/${enc(d.slug || d.title)}` : 'https://dochub.com/dashboard');

/** The request a document names now; older activities of the same document never change what it says. */
function currentRequest(d, sr, srId, signers) {
  const status = String(sr?.attributes?.status || '');
  d.signRequest = { id: srId, status, bornAt: attr(sr?.attributes, 'created-at') || '' };
  d.state = stateOfRequest(status);
  if (d.state === 'done') d.compiledPdfId = String(attr(sr?.attributes, 'compiled-pdf-id') || '');
  d.signers = signers.filter((s) => rel(s, 'sign-request')?.id === srId)
    .map((s) => ({ id: s.id, email: s.attributes?.email || '', status: String(s.attributes?.status || '') }));
}

/** What an activity adds to the current request. Newest first: behind its creation or a withdrawal all is older. */
function addActivity(d, act, at) {
  const kind = String(attr(act.attributes, 'activity-type') || '');
  const own = rel(act, 'sign-request')?.id || attr(act.attributes?.parameters, 'sign-request-id');
  const early = d.signRequest.bornAt && at < new Date(d.signRequest.bornAt);
  const current = !early && (own ? String(own) === String(d.signRequest.id) : !d.older);
  if (current && /EXPIRED$/.test(kind) && d.state === 'waiting') d.state = 'expired';
  if (current && d.state === 'done' && /FINALIZED?$/.test(kind)) {
    d.compiledPdfId ||= String(attr(act.attributes?.parameters, 'compiled-pdf-id') || '');
    d.doneAt ||= at;
  }
  if (/(CREATED?|VOID(ED)?)$/.test(kind)) d.older = true;
}

/** Folds one page of activities into the documents, newest activity first. */
function fold(answer, docs) {
  const included = answer.included || [];
  const byType = (t) => included.filter((i) => i.type.replace(/-/g, '') === t);
  const byId = (t, id) => byType(t).find((i) => i.id === id);
  for (const act of answer.data || []) {
    const docId = rel(act, 'document')?.id;
    const doc = byId('documents', docId);
    if (!doc) continue;
    const srId = rel(doc, 'sign-request')?.id; // the document names its current request
    const d = docs.get(docId) || {
      id: docId, title: doc.attributes?.title || 'Ohne Titel', slug: doc.attributes?.slug, ownerSlug: byId('entities', rel(doc, 'owner-entity')?.id)?.attributes?.slug,
      createdAt: new Date(attr(doc.attributes, 'created-at') || 0), at: null, state: 'draft', signRequest: null, compiledPdfId: '', signers: [],
    };
    docs.set(docId, d);
    const at = new Date(attr(act.attributes, 'created-at') || d.createdAt);
    d.at = d.at && d.at > at ? d.at : at;
    if (srId && !d.signRequest) currentRequest(d, byId('signrequests', srId), srId, byType('signers'));
    if (d.signRequest) addActivity(d, act, at);
  }
}

/** → documents of the account, at most `pages` × 25 activities. */
async function documents(pages = 3) {
  guard.assertOwner();
  const entity = await entityId();
  const docs = new Map();
  for (let page = 1; page <= pages; page += 1) {
    const answer = await request('GET', `/api/v1/document-activities?entity_id=${enc(entity)}&page=${page}&per-page=25`);
    fold(answer, docs);
    if (page >= Number(attr(answer.meta, 'total-pages') || 1)) break;
  }
  return [...docs.values()];
}

const number = (obj, name) => Number(attr(obj, name) || 0);

function pageOf(p) {
  const a = p.attributes || {};
  const width = Number(a.width); const height = Number(a.height);
  const [left, bottom, right, top] = ['crop-left', 'crop-bottom', 'crop-right', 'crop-top'].map((n) => number(a, n));
  return {
    id: p.id, number: number(a, 'document-page-num'), width, height, updatedAt: String(attr(a, 'updated-at') || ''),
    rotated: number(a, 'orientation') % 360 !== 0,
    cropped: left > 1 || bottom > 1 || (right > 0 && Math.abs(right - width) > 1) || (top > 0 && Math.abs(top - height) > 1),
  };
}

function fieldOf(f) {
  const a = f.attributes || {};
  const role = f.relationships?.['document-role'] || f.relationships?.document_role || f.relationships?.documentRole;
  return {
    id: f.id, role: role?.data?.id || '', page: rel(f, 'page')?.id || '', type: String(attr(a, 'ff-type') || ''),
    x: number(a, 'mbox-offset-x'), y: number(a, 'mbox-offset-y'), width: number(a, 'width'), height: number(a, 'height'),
  };
}

const MAX_PAGES = 80;

/** DocHub names the fields only at each page, never at the document. */
async function fieldsOf(pages) {
  if (pages.length > MAX_PAGES) throw new Error(`Das Dokument hat mehr als ${MAX_PAGES} Seiten, die Felder sind nicht prüfbar`);
  const out = [];
  for (let i = 0; i < pages.length; i += 4) {
    const answers = await Promise.all(pages.slice(i, i + 4).map((p) => request('GET', `/api/v1/pages/${enc(p.id)}`)));
    for (const a of answers) out.push(...(a.included || []).filter((f) => f.type.replace(/-/g, '') === 'formfields' && !f.attributes?.deleted).map(fieldOf));
  }
  return out;
}

/** → one document with its roles, fields and pages; requestId names its current request, if any. */
async function document(id) {
  if (!/^[\w-]{1,64}$/.test(String(id))) throw new Error('Ungültige DocHub-Dokument-Kennung');
  const answer = await request('GET', `/api/v1/documents/${id}?include=pages,document-roles,owner-entity`);
  const of = (t) => (answer.included || []).filter((i) => i.type.replace(/-/g, '') === t);
  const a = answer.data?.attributes || {};
  const pages = of('pages').map(pageOf).sort((x, y) => x.number - y.number);
  return {
    id: String(id), title: a.title || 'Ohne Titel', url: urlOf({ id, title: a.title || '', slug: a.slug, ownerSlug: of('entities')[0]?.attributes?.slug }),
    updatedAt: String(attr(a, 'updated-at') || ''), requestId: rel(answer.data, 'sign-request')?.id || '',
    roles: of('documentroles').map((r) => ({ id: r.id, email: String(r.attributes?.email || '').toLowerCase() })).filter((r) => r.email),
    fields: await fieldsOf(pages), pages,
  };
}

/** → "x von 3 im Monat", or '' when DocHub does not say. */
async function quota() {
  const answer = await request('GET', `/api/v1/features/completed_documents_basic_export-${enc(await entityId())}`);
  const a = answer.data?.attributes || answer.attributes || {};
  if (!Number.isFinite(Number(a.limit))) return '';
  const full = Number(a.count) >= Number(a.limit);
  return `DocHub Gratis-Tarif: ${a.count} von ${a.limit} fertigen Dokumenten diesen Monat genutzt${full ? '; Grenze erreicht, die Fertigstellung kann gesperrt sein' : ''}.`;
}

/** The finished PDF of a document. */
async function finishedPdf(doc, max) {
  if (!/^[\w-]{1,64}$/.test(doc.compiledPdfId)) throw new Error('DocHub nennt kein fertiges PDF');
  const answer = await request('GET', `/api/v1/compiled-pdfs/${doc.compiledPdfId}`);
  const name = attr(answer.data?.attributes, 'url-file-name');
  if (!name) throw new Error('DocHub nennt keinen Dateinamen für das PDF');
  return download(`/pdf/${doc.compiledPdfId}/${enc(name)}.pdf`, max);
}

module.exports = { documents, document, quota, finishedPdf, entityId, urlOf, attr };
