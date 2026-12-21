'use strict';
const { okJson } = require('../../lib/gapi.js');
const { rules } = require('../../lib/filing-rules.js');

module.exports = {
  name: 'drive_filing_rules',
  description: 'Ablage-Regeln für Immobilien-Dokumente in Drive (die eine zentrale Quelle): alle Arten (kind) mit Unterordnerpfad und was dort hinein gehört, die Dateinamensregel (JJMMTT_Absender_Art Nummer_Objekt), die Jahresordner-Regel und welche Immobilie gemeint ist. Nur lesend. Den konkreten Ordner liefert drive_filing_target.',
  inputSchema: { type: 'object', properties: {} },
  handler: async () => okJson(rules()),
};
