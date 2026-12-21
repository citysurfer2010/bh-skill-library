'use strict';
/**
 * The title of a document (docs/METADATA.md): composed from the name template of its level (lib/name-templates.js, engine lib/templates.js).
 * Start value „<Dokumentart> [<Nummer>] – <Bezug>“; invoices are named by the service. The model delivers only the building blocks
 * (doc_type, subject, invoice_no, period), the title is composed here, so it looks the same everywhere.
 */
const nameTemplates = require('./name-templates');

/** doc: a document row with `links` ([{ kind, label }]) */
const title = (doc) => nameTemplates.renderTitle(doc);

module.exports = { title };
