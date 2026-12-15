'use strict';
/**
 * The right Drive folder for a document of a property (15.12.2026: "das muss immer leicht gefunden werden").
 * Every property folder has the same numbered structure; names differ a little between older and newer folders,
 * so levels are found by keywords, not by exact names. The person's roots come from drive-places.js.
 */
const gateway = require('./gateway');
const places = require('./drive-places');

const FOLDER = 'application/vnd.google-apps.folder';
// kind → keywords per level and what belongs there. Keep in sync with skills/bh-zottel/BUSINESS_LOGIC.md.
const KINDS = {
  rechnung: { path: [['buchhaltung'], ['rechnung']], what: 'Rechnungen: Handwerker, Reinigung, Strom, Schlüssel, Grundbuchamt, Makler, Plattformen' },
  kontoauszug: { path: [['buchhaltung'], ['kontoausz']], what: 'Kontoauszüge des Mietkontos' },
  vertrag: { path: [['buchhaltung'], ['vertr']], what: 'Laufende Verträge: Internet, Strom, Rundfunkbeitrag, Versicherung', fallback: 'sonstiges' },
  darlehen: { path: [['finanzierung'], ['finanzierungsvertrag', 'darlehn', 'darlehen', 'vertr']], what: 'Darlehens- und Finanzierungsverträge, Bankschreiben zum Kredit' },
  darlehen_kontoauszug: { path: [['finanzierung'], ['kontoausz']], what: 'Kontoauszüge des Darlehens' },
  notar: { path: [['notar'], ['kaufvertrag']], what: 'Kaufvertrag, Notarschreiben, Kaufpreisfälligkeit' },
  steuer: { path: [['finanzamt', 'steuer']], what: 'Schreiben des Finanzamts, Grunderwerbsteuer, Steuerbescheide zur Wohnung' },
  weg: { path: [['weg']], what: 'Schreiben der WEG-Verwaltung: Einladungen, Hausgeld-Lastschrift, Rundschreiben' },
  etv_protokoll: { path: [['objektunterlagen'], ['eigentümerversammlung', 'etv']], what: 'Protokolle der Eigentümerversammlung' },
  hausgeld: { path: [['objektunterlagen'], ['hausgeld', 'wirtschaftsplan']], what: 'Hausgeldabrechnungen und Wirtschaftspläne' },
  teilungserklaerung: { path: [['objektunterlagen'], ['teilungserkl']], what: 'Teilungserklärung und Nachträge' },
  energieausweis: { path: [['objektunterlagen'], ['energieausweis']], what: 'Energieausweis' },
  grundbuch: { path: [['objektunterlagen'], ['grundbuch']], what: 'Grundbuchauszüge' },
  grundriss: { path: [['objektunterlagen'], ['grundriss']], what: 'Grundrisse, Wohnflächenberechnung' },
  grundsteuer: { path: [['objektunterlagen'], ['grundsteuer']], what: 'Grundsteuerwert, Messbetrag, Grundsteuerbescheide' },
  bilder: { path: [['objektunterlagen'], ['bilder']], what: 'Fotos und Videos der Wohnung' },
  bewertung: { path: [['objektunterlagen'], ['bewertung', 'marktwert']], what: 'Gutachten, Marktwert, Restnutzungsdauer' },
  mieter: { path: [['vermietung']], what: 'Alles zu einem Mieter, im Ordner des Mietverhältnisses (mit tenant)' },
  sanierung: { path: [['sanierung']], what: 'Angebote, Planung und Fotos von Sanierung und Instandhaltung (Rechnungen dazu unter rechnung)' },
  sonstiges: { path: [['sonstiges']], what: 'Was sonst nirgends passt' },
};

const plain = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/ß/g, 'ss').replace(/str\.(?=\s|,|$)/g, 'strasse').replace(/straße/g, 'strasse');
const label = (name) => plain(name).replace(/^[#\d_\s.-]+/, '');
const tokens = (s) => plain(s).split(/[^a-z0-9äöü]+/).filter((t) => t.length > 1 || /\d/.test(t));
const weOf = (s) => (plain(s).match(/\bwe\s*0*(\d+)/g) || []).map((w) => w.replace(/\D/g, '').replace(/^0+/, ''));

async function children(email, folderId) {
  const raw = await gateway.callTool(email, 'google_drive_list_folder', { folderId, format: 'json', pageSize: 200 });
  try { return (JSON.parse(raw).files || []).filter((f) => f.mimeType === FOLDER); } catch { throw new Error(String(raw).slice(0, 200)); }
}
const pick = (folders, words) => folders.find((f) => words.some((w) => label(f.name).includes(plain(w))));

/** Best property folder for a free text like "Musterstr. 1, WE 05a". */
function bestProperty(folders, query) {
  const want = tokens(query); const wantWe = weOf(query);
  const scored = folders.filter((f) => !f.name.startsWith('#')).map((f) => {
    const have = new Set(tokens(f.name)); const we = weOf(f.name);
    let score = want.filter((t) => have.has(t) || [...have].some((h) => h.length > 4 && t.length > 4 && (h.startsWith(t) || t.startsWith(h)))).length;
    if (wantWe.length && we.length) score += wantWe.some((w) => we.includes(w)) ? 2 : -3;
    return { f, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  if (!scored.length) return { none: true };
  if (scored[1] && scored[1].score === scored[0].score) return { unclear: scored.filter((x) => x.score === scored[0].score).map((x) => x.f) };
  return { folder: scored[0].f };
}

async function find(email, { property, kind, year, tenant }) {
  const roots = places.rootsOf(email);
  if (!roots.length) return 'Für dich sind keine Immobilienordner hinterlegt. Suche den Ordner mit google_drive_search oder frag, wo das hin soll.';
  const spec = KINDS[kind];
  if (!spec) return `Fehler: kind muss eins davon sein: ${Object.keys(KINDS).join(', ')}.`;
  const all = (await Promise.all(roots.map((r) => children(email, r.id)))).flat();
  const hit = bestProperty(all, property);
  if (hit.none) return `Keine Immobilie passt zu „${property}“. Vorhanden: ${all.filter((f) => !f.name.startsWith('#')).map((f) => f.name).join('; ')}`;
  if (hit.unclear) return `Mehrere Immobilien passen, bitte genauer (Straße und WE): ${hit.unclear.map((f) => f.name).join('; ')}`;
  const trail = [hit.folder]; const notes = [];
  for (const words of spec.path) {
    const next = pick(await children(email, trail.at(-1).id), words);
    if (!next) { notes.push(`Unterordner „${words[0]}“ fehlt dort.`); break; }
    trail.push(next);
  }
  if (trail.length - 1 < spec.path.length && spec.fallback) return find(email, { property, kind: spec.fallback, year, tenant });
  if (kind === 'mieter' && tenant && trail.length > 1) {
    const inside = await children(email, trail.at(-1).id);
    const rooms = inside.filter((f) => /zimmer/i.test(f.name));
    const pool = (await Promise.all(rooms.map((r) => children(email, r.id).then((l) => l.map((f) => ({ ...f, room: r }))))).catch(() => [])).flat().concat(inside);
    const t = tokens(tenant); const who = pool.filter((f) => !/^#|yymmtt/i.test(f.name) && t.some((w) => tokens(f.name).includes(w)));
    if (who.length) { const latest = who.sort((a, b) => b.name.localeCompare(a.name))[0]; if (latest.room) trail.push(latest.room); trail.push(latest); } else notes.push(`Kein Mieterordner für „${tenant}“. Neue Mietverhältnisse bekommen einen Ordner JJMMTT_Nachname, Vorname (bei WG im Zimmerordner), Vorlage ist der Ordner YYMMTT_Mieter.`);
  }
  const target = trail.at(-1);
  if (year && trail.length > 1) {
    const y = (await children(email, target.id)).find((f) => f.name.trim() === String(year));
    if (y) { trail.push(y); notes.push(`Jahresordner ${year} genommen.`); } else notes.push(`Kein Jahresordner ${year}: direkt in diesen Ordner, das Datum vorn im Dateinamen trägt das Jahr.`);
  }
  const end = trail.at(-1);
  return [`Immobilie: ${hit.folder.name}`, `Ablage (${spec.what}): ${trail.map((f) => f.name).join(' / ')}`, `folderId: ${end.id}`, ...notes,
    'Dateiname: JJMMTT_Absender_Art Nummer_Objekt, Datum = Datum des Dokuments, z. B. „261106_Beispiel GmbH_Rechnung 4711_WE 05, Musterstraße 1, Berlin.pdf“. Bezahlte Rechnungen bekommen am Ende „_Paid“.',
    'Mail-Anhang ablegen: file_attachment mit messageId, filename, folderId und fileName.'].join('\n');
}

const DEFINITION = { type: 'function', function: { name: 'property_folder', description: 'Finds the Drive folder where a document of one of the person\'s properties (Immobilie, Wohnung, WE) belongs, and the file name rule. Use it before filing anything about a property. The property is where the service was done or the flat the paper is about (Leistungsort, Objekt), not the postal address of the recipient.', parameters: { type: 'object', required: ['property', 'kind'], properties: {
  property: { type: 'string', description: 'Street, number and flat as on the document, e.g. "Musterstraße 1, WE 05"' },
  kind: { type: 'string', enum: Object.keys(KINDS), description: Object.entries(KINDS).map(([k, v]) => `${k}: ${v.what}`).join('; ') },
  year: { type: 'string', description: 'Year of the document, uses a year folder if there is one' },
  tenant: { type: 'string', description: 'Only for kind mieter: surname of the tenant' },
} } } };

module.exports = { DEFINITION, KINDS, find, bestProperty, label };
