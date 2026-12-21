'use strict';
/** /api/name-templates (admins only, same origin like the other routes of the DMS): templates for title and file name per level, preview, applying. */
const express = require('express');
const { getDb } = require('../lib/db');
const documents = require('../lib/documents');
const categories = require('../lib/categories');
const templates = require('../lib/templates');
const fields = require('../lib/template-fields');
const nameTemplates = require('../lib/name-templates');
const nameApply = require('../lib/name-apply');

const SAMPLE = { number: 'D000001', main_cat: 'immobilien', doc_type: 'invoice', sender_name: 'Muster Heizung GmbH', subject: 'Heizungswartung', invoice_no: 'R-77', contract_no: '', doc_date: '2026-11-03',
  period_from: null, period_to: null, tax_year: 2026, gross_cents: 11900, links: [{ kind: 'unit', label: 'Musterstraße 3a WE 27' }, { kind: 'contact', label: 'Erika Mustermann' }] };

const label = (scope, key) => (scope === 'default' ? 'Standard' : scope === 'category' ? categories.labelOf(key) : require('../lib/doc-types').labelOf(key.split('/')[0], key.split('/')[1]));
function level(scope, key) {
  const { category, type } = nameTemplates.checkLevel(scope, key); const own = nameTemplates.rowOf(scope, key);
  return { scope, key, label: label(scope, key), own: { title_tpl: own?.title_tpl ?? null, file_tpl: own?.file_tpl ?? null }, inherits: nameTemplates.resolve(category, type, { scope, key }) };
}
function levels() {
  const out = [level('default', '')];
  for (const c of categories.tree()) { out.push(level('category', c.code)); for (const t of c.types) out.push({ ...level('doc_type', `${c.code}/${t.code}`), category: c.code }); }
  return out;
}

/** the document the preview shows: a given number, else the newest of the level, else made-up data */
function sampleFor(scope, key, number, viewer) {
  if (number) { const d = documents.get(number, viewer); if (!d) throw Object.assign(new Error('Dokument nicht gefunden'), { status: 404 }); return d; }
  const [category, type] = String(key).split('/'); const q = scope === 'default' ? ['', []] : scope === 'category' ? ['WHERE main_cat = ?', [key]] : ['WHERE main_cat = ? AND doc_type = ?', [category, type]];
  const hit = getDb().prepare(`SELECT id FROM documents ${q[0]} ORDER BY id DESC LIMIT 1`).get(...q[1]);
  return (hit && documents.get(hit.id, viewer)) || { ...SAMPLE, ...(scope === 'default' ? {} : { main_cat: category || key, doc_type: type || '' }), sample: true };
}

function buildRouter({ wrap, user }) {
  const r = express.Router();
  const need = (b) => { const scope = String(b.scope || ''); const key = String(b.key ?? ''); nameTemplates.checkLevel(scope, key); return { scope, key }; };
  r.get('/name-templates', wrap(() => ({ placeholders: fields.list(), builtin: nameTemplates.BUILTIN, levels: levels() })));
  r.put('/name-templates', wrap((req) => { const { scope, key } = need(req.body || {}); nameTemplates.save(scope, key, { title_tpl: req.body.title_tpl, file_tpl: req.body.file_tpl }, req.user.email); return level(scope, key); }));
  r.post('/name-templates/preview', wrap((req) => {
    const b = req.body || {}; const { scope, key } = need(b); const doc = sampleFor(scope, key, b.document, user(req)); const out = { sample: !!doc.sample, document: doc.sample ? null : { number: doc.number, title: doc.title, file_name: doc.file_name } };
    const inherited = nameTemplates.resolve(doc.main_cat || null, doc.doc_type || null, { scope, key });
    for (const [f, name, render] of [['title_tpl', 'title', (t) => nameTemplates.renderTitle(doc, { title_tpl: t })], ['file_tpl', 'file', (t) => `${nameTemplates.renderFile(doc, { file_tpl: t })}.pdf`]]) {
      try { const own = String(b[f] ?? '').trim(); if (own) templates.validate(own); out[name] = render(own || inherited[f].value); } catch (e) { out[`${name}Error`] = e.message; }
    }
    return out;
  }));
  r.get('/name-templates/impact', wrap((req) => { const { scope, key } = need(req.query); return nameApply.impact(scope, key); }));
  r.post('/name-templates/apply', wrap((req) => { const { scope, key } = need(req.body || {}); return nameApply.apply(scope, key, req.body.after); }));
  return r;
}

module.exports = { buildRouter };
