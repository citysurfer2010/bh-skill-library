'use strict';
/** A documents row as the API shows it, and who may see which row (confidential, 21.12.2026). */
const categories = require('./categories');
const docTypes = require('./doc-types');

const CHANNELS = { drive_inbox: 'Drive-Eingang', import: 'Übernahme', mail: 'E-Mail', upload: 'Hochgeladen', scan: 'Scan', app: 'Andere App' };
const DIRECTIONS = { in: 'Eingang', out: 'Ausgang', internal: 'Intern' };
const TAX_USES = { anlage_v: 'Anlage V (Vermietung)', krankheit: 'Krankheitskosten', haushaltsnah_35a: 'Haushaltsnahe Leistungen (§ 35a)', vorsorge: 'Vorsorge', werbungskosten: 'Werbungskosten' };

// columns of the first version that stay in an old database but are not part of a document any more
const GONE = ['sub_cat', 'property', 'property_key', 'property_label', 'person', 'contract', 'creditor', 'payment_id'];
const clean = (r) => { const o = { ...r }; for (const k of [...GONE, 'manual']) delete o[k]; return o; }; // manual: internal (documents.manualOf)
const WAITING = /^Noch nicht (hochgeladen|gelesen)$/; // a placeholder or a file of a drop folder that is just being taken up (mail, upload)
// a timeout or text that is incomplete for a technical reason is tried again on its own, until then the document is in work
const TECHNICAL = /timeout|zeit(ü|ue)berschreitung|^Text unvollständig/i;
const retried = (r) => r.tries > 0 && r.tries < 3 && TECHNICAL.test(r.problem || '');
/** SQL of the same rule: such rows are not yet „Zu prüfen“ */
const RETRIED_SQL = "(status = 'error' AND tries IN (1, 2) AND (problem LIKE '%timeout%' OR problem LIKE '%eitüberschreitung%' OR problem LIKE '%eitueberschreitung%' OR problem LIKE 'Text unvollständig%'))";
// the panel shows these itself (public/components/bh-document-viewer*.js), everything else stays in the Drive frame
const VIEWABLE = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
function viewType(r) {
  if (!r.drive_id || r.drive_id.startsWith('pending:')) return '';
  const ext = /\.([a-z0-9]{2,5})$/i.exec(r.file_name || '')?.[1].toLowerCase();
  if (ext) return VIEWABLE[ext] || '';
  return Object.values(VIEWABLE).includes(r.mime) ? r.mime : '';
}
const row = (r) => (r ? { ...clean(r), in_progress: r.status === 'error' && (WAITING.test(r.problem || '') || retried(r)), uncertain: JSON.parse(r.uncertain || '[]'), hints: JSON.parse(r.hints || '[]'), confidential: !!r.confidential, channel_label: CHANNELS[r.channel] || r.channel,
  view_type: viewType(r), main_label: categories.labelOf(r.main_cat), type_label: docTypes.labelOf(r.main_cat, r.doc_type), preview_url: r.drive_id && !r.drive_id.startsWith('pending:') ? `https://drive.google.com/file/d/${r.drive_id}/preview` : '' } : null);

/** viewer { email, role }: confidential documents only for admins and their owner. No viewer = the system itself (intake). */
const canSee = (d, viewer) => !viewer || !d.confidential || viewer.role === 'admin' || d.owner === viewer.email;
/** SQL part and arguments for the same rule in lists */
const visibleSql = (viewer, alias = '') => (!viewer || viewer.role === 'admin' ? { sql: '1 = 1', args: [] } : { sql: `(${alias}confidential = 0 OR ${alias}owner = ?)`, args: [viewer.email] });

module.exports = { row, canSee, visibleSql, RETRIED_SQL, CHANNELS, DIRECTIONS, TAX_USES };
