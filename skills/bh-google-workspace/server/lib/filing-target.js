/**
 * Finds the folder for a document of a property (21.12.2026): property folder under the person's roots, then the
 * levels of the kind (filing-rules.js), then a year folder if there is one. Only reads, unless create is set:
 * then missing levels and the year folder are made. → { id, path, property: { key, label }, kind, what, notes } | { problem, code, ... }
 */
'use strict';
const match = require('./filing-match.js');
const realDrive = require('./filing-drive.js');

const problem = (code, text, extra = {}) => ({ problem: text, code, ...extra });

/** Folders one level above the tenancies: rooms of a shared flat, single flats or parking spaces of one property (never „200101_Zimmerer, Max“). */
const GROUP = /^(?:[\d_\s.-]*zimmer|(?:we|whg|sp|tg)\s*\d|stellplatz)(?!\p{L})/iu;

/** Adds the tenancy folder to the trail. One folder has to name everybody; more than one, or only some names, is never guessed. */
async function tenantFolder(drive, trail, tenant, sub, notes) {
  const inside = await drive.children(trail.at(-1).id);
  const rooms = inside.filter((f) => GROUP.test(f.name));
  const pool = (await Promise.all(rooms.map((r) => drive.children(r.id).then((l) => l.map((f) => ({ ...f, room: r })))))).flat().concat(inside);
  const { full, near } = match.tenants(pool.filter((f) => !/^#|yymmtt/i.test(f.name)), tenant);
  const doubt = full.length > 1 ? full : full.length ? [] : near;
  if (doubt.length) {
    const candidates = doubt.map((f) => f.name);
    return problem('unclear_tenant', `Mieterordner für „${tenant}“ unklar`, { candidates });
  }
  const [hit] = full;
  if (!hit) { notes.push(`Kein Mieterordner für „${tenant}“. Neue Mietverhältnisse bekommen einen Ordner JJMMTT_Nachname, Vorname (bei WG im Zimmerordner), Vorlage ist der Ordner YYMMTT_Mieter.`); return null; }
  if (hit.room) trail.push(hit.room);
  trail.push(hit);
  const inner = sub && (await drive.children(hit.id)).find((f) => match.tokens(f.name).some((w) => w.startsWith(match.tokens(sub)[0])));
  if (inner) trail.push(inner);
  return null;
}

/** roots = [{ id }], kind from filing-rules KINDS, drive = { children(id), create(name, parentId) } (tests hand in a fake) */
async function target({ roots, property, kind, year, tenant, sub, create = false, drive = realDrive, kinds }) {
  const spec = kinds[kind];
  if (!spec) return problem('unknown_kind', `kind muss eins davon sein: ${Object.keys(kinds).join(', ')}`, { kinds: Object.keys(kinds) });
  if (!roots?.length) return problem('no_roots', 'Keine Immobilienordner hinterlegt');
  if (!String(property || '').trim()) return problem('no_property', 'Immobilie fehlt');
  const all = (await Promise.all(roots.map((r) => drive.children(r.id)))).flat();
  const hit = match.bestProperty(all, property);
  if (hit.none) return problem('not_found', `Keine Immobilie passt zu „${property}“`, { available: all.filter((f) => !f.name.startsWith('#')).map((f) => f.name) });
  if (hit.unclear) return problem('unclear', `Mehrere Immobilien passen zu „${property}“`, { candidates: hit.unclear.map((f) => f.name) });
  const trail = [hit.folder]; const notes = [];
  for (const level of spec.path) {
    let next = match.pick(await drive.children(trail.at(-1).id), level.words);
    if (!next && create) { next = await drive.create(level.make, trail.at(-1).id); notes.push(`Ordner „${level.make}“ angelegt.`); }
    if (!next) { notes.push(`Unterordner „${level.words[0]}“ fehlt dort.`); break; }
    trail.push(next);
  }
  if (trail.length - 1 < spec.path.length && spec.fallback) return target({ roots, property, kind: spec.fallback, year, tenant, sub, create, drive, kinds });
  if (kind === 'mieter' && tenant && trail.length > 1) {
    const doubt = await tenantFolder(drive, trail, tenant, sub, notes);
    if (doubt) return doubt;
  }
  if (year && trail.length > 1) {
    const y = (await drive.children(trail.at(-1).id)).find((f) => f.name.trim() === String(year));
    if (y) { trail.push(y); notes.push(`Jahresordner ${year} genommen.`); } else if (create) { trail.push(await drive.create(String(year), trail.at(-1).id)); notes.push(`Jahresordner ${year} angelegt.`); } else notes.push(`Kein Jahresordner ${year}: direkt in diesen Ordner, das Datum vorn im Dateinamen trägt das Jahr.`);
  }
  return { id: trail.at(-1).id, path: trail.map((f) => f.name).join(' / '), property: { key: hit.folder.id, label: hit.folder.name }, kind, what: spec.what, complete: trail.length - 1 >= spec.path.length, notes };
}

module.exports = { target };
