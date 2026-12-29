'use strict';
/** German output: where to sign, how to send it, the accompanying message and hints on written form (no legal advice). */

function fieldLines(found) {
  if (found.empty) return ['Kein Text im PDF (Scan?): Felder bitte selbst setzen.'];
  const out = found.people.map((p) => {
    const list = p.fields.map((f) => `Seite ${f.page}: Unterschrift${f.date ? ' und Datum' : ''}${f.side ? ` (${f.side})` : ''}${f.sure ? '' : ' [unsicher, bitte prüfen]'}`);
    return `- ${p.name}: ${list.length ? list.join('; ') : `keine eigene Zeile erkannt, bitte selbst setzen (${found.pages} Seiten)`}`;
  });
  if (found.unassigned.length) out.push(`- Nicht zugeordnete Unterschriftszeilen auf Seite ${found.unassigned.join(', ')} [bitte prüfen]`);
  return out;
}

const HOW = 'So geht es: Link öffnen, „Öffnen mit“ → DocHub, „Sign Request“ wählen, E-Mail-Adressen eintragen, Felder wie oben setzen, selbst abschicken.';

const MESSAGE = {
  de: (names, file) => `Hallo ${names},\n\nbitte prüfe und unterschreibe das Dokument „${file}“ über den Link, den du per E-Mail von DocHub bekommst. Bei Fragen melde dich gern.\n\nViele Grüße`,
  en: (names, file) => `Hello ${names},\n\nplease review and sign the document "${file}" using the link you will receive by e-mail from DocHub. Let me know if you have any questions.\n\nKind regards`,
};

/** One message per language of the signers, German when none is named. */
function messages(signers, file) {
  const langs = ['de', 'en'].filter((l) => signers.some((s) => (s.language === 'en' ? 'en' : 'de') === l));
  return langs.map((l) => `Begleittext ${l}:\n${MESSAGE[l](signers.filter((s) => (s.language === 'en' ? 'en' : 'de') === l).map((s) => s.name).join(', '), file.replace(/\.pdf$/, ''))}`);
}

const FORM = 'Papier mit eigenhändiger Unterschrift oder qualifizierte elektronische Signatur; die einfache DocHub-Signatur genügt dafür nicht.';

function legalHints({ kind, text, longTerm }) {
  const rental = /mietvertrag|nachtrag|mietverh/i.test(kind);
  const out = [];
  if (rental && (longTerm || /befristet|zeitmietvertrag|mietverhältnis endet am|kündigungsverzicht|kündigungsausschluss/i.test(text))) {
    out.push(`§ 550 BGB: Befristung oder Bindung über 1 Jahr braucht Schriftform (sonst gilt der Vertrag als unbefristet). ${FORM}`);
  }
  if (/staffelmiete|indexmiete|staffelvereinbarung/i.test(`${kind} ${text}`)) out.push(`§§ 557a, 557b BGB: Staffel- und Indexmiete müssen schriftlich vereinbart sein. ${FORM}`);
  if (/kündigung|kuendigung|aufhebung/i.test(kind)) out.push(`§§ 568, 623 BGB: Eine Kündigung von Wohnraum braucht Schriftform. ${FORM}`);
  return out.length ? ['Rechtlicher Hinweis (keine Rechtsberatung):', ...out.map((h) => `- ${h}`)] : [];
}

module.exports = { fieldLines, messages, legalHints, HOW };
