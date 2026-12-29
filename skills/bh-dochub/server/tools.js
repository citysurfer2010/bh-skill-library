'use strict';
/**
 * The tools for DocHub. send, remind and void reach other people and need a preview first. There is deliberately no tool
 * that signs and none that deletes. No output carries the credentials.
 */
const { prepare } = require('./lib/prepare.js');
const { status, list } = require('./lib/status.js');
const { collect } = require('./lib/collect.js');
const outward = require('./lib/outward.js');
const { scrub } = require('./lib/dochub/guard.js');

const str = (description) => ({ type: 'string', description });
const days = { type: 'integer', description: 'Tage zurück, Standard 90' };
const document = str('documentId aus list');
const YES = 'Wirkt nach außen: nur nach ausdrücklichem Ja des Inhabers. Erst ohne confirm (Vorschau), dann confirm:true mit check daraus.';
const gate = { confirm: { type: 'boolean' }, check: str('aus der Vorschau') };

function tool(name, description, properties, required, run) {
  return {
    name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
    handler: async (args) => {
      try { return { content: [{ type: 'text', text: scrub(await run(args || {})) }] }; } catch (e) { throw new Error(scrub(e.message)); }
    },
  };
}

const TOOL_LIST = [
  tool('list', 'Dokumente in DocHub (sonst aus Gmail) mit Stand und Kennung', { days }, [], list),
  tool('status', 'Was wartet auf Unterschrift, was ist fertig, was ist im DMS abgelegt', { days }, [], status),
  tool('prepare', 'Dokument zur Unterschrift vorbereiten: PDF in Drive und DocHub, Personen und Felder. Verschickt NICHTS.', {
    source: str('DMS-Nummer D000001, Drive-Link oder Datei-ID (PDF oder Google-Doc)'),
    signers: { type: 'array', items: { type: 'object', properties: { name: str('Name'), email: str('E-Mail'), language: { enum: ['de', 'en'] }, role: str('Mieter, Vermieter') }, required: ['name', 'email'] } },
    kind: str('Art, z. B. Mietvertrag'), object: str('Objekt für den Dateinamen'), person: str('Person für den Dateinamen'),
    case: str('Vorgang V000001'), tenancy: str('Mietverhältnis RA-0001'),
  }, ['source', 'signers'], prepare),
  tool('collect', 'Fertige DocHub-PDFs ins DMS ablegen. Vorschau, außer apply:true. Bezug (case, tenancy, unit) nur mit documentId oder messageId.', {
    apply: { type: 'boolean' }, documentId: str('aus status'), messageId: str('aus status'), file: str('nur diese Datei'), case: str('V000001'), tenancy: str('RA-0001'), unit: str('U-0001'),
    days: { type: 'integer', description: 'Standard 30' },
  }, [], collect),
  tool('send', `Unterschriftsanfrage eines vorbereiteten Dokuments senden. ${YES}`, { document, subject: str('Betreff'), message: str('Text'), ...gate }, ['document'], outward.send),
  tool('remind', `Offene Unterzeichner erinnern. ${YES}`, { document, email: str('nur diese Person'), ...gate }, ['document'], outward.remind),
  tool('void', `Laufende Anfrage zurückziehen. ${YES}`, { document, ...gate }, ['document'], outward.voidRequest),
];

const TOOLS = Object.fromEntries(TOOL_LIST.map((t) => [t.name, t]));
const TOOL_NAMES = TOOL_LIST.map((t) => t.name);
const TOOL_SCHEMAS = TOOL_LIST.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));

module.exports = { TOOLS, TOOL_NAMES, TOOL_SCHEMAS };
