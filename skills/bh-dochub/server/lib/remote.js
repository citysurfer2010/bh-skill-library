'use strict';
/** The DocHub part of prepare: upload, signers and fields. Sends nothing. */
const read = require('./dochub/read.js');
const write = require('./dochub/write.js');
const guard = require('./dochub/guard.js');

const HEIGHT = 28;

/** → why the place from the PDF text cannot be trusted on this page, or ''. */
function doubt(page, size) {
  if (page.rotated) return 'gedreht';
  if (page.cropped) return 'zugeschnitten';
  return size && Math.abs(page.width - size[0]) <= 2 && Math.abs(page.height - size[1]) <= 2 ? '' : 'andere Seitengröße als im PDF-Text';
}

/** The fields for DocHub: signature, and the date beside it where the line asks for one. → { fields, problems } */
function fieldsFor(found, signers, doc) {
  const fields = [];
  const problems = new Map();
  found.people.forEach((p, i) => {
    const role = doc.roles.find((r) => r.email === signers[i].email.toLowerCase());
    for (const f of role ? p.fields : []) {
      const page = doc.pages[f.page - 1];
      const why = page ? doubt(page, found.sizes[f.page - 1]) : 'in DocHub nicht vorhanden';
      if (why) { problems.set(f.page, why); continue; }
      const width = f.date ? Math.round(f.width * 0.65) : f.width;
      fields.push({ pageId: page.id, roleId: role.id, type: 'dhSignature', x: f.x, y: f.y, width, height: HEIGHT });
      if (f.date) fields.push({ pageId: page.id, roleId: role.id, type: 'dhAutoDate', x: f.x + width + 4, y: f.y, width: Math.max(f.width - width - 4, 60), height: 14 });
    }
  });
  return { fields, problems: [...problems].map(([n, why]) => `Seite ${n}: ${why}, dort keine Felder angelegt; bitte in DocHub setzen.`) };
}

/** People and fields, only on a draft without a signature request. */
async function complete(id, reused, signers, found) {
  let doc = await read.document(id);
  const listed = reused ? (await read.documents()).find((d) => d.id === id) : null;
  if (doc.requestId || listed?.signRequest) return [`An diesem Dokument gibt es schon eine Anfrage: Personen und Felder unverändert.`, `Prüfen: ${doc.url}`];
  const wanted = signers.map((s) => s.email.toLowerCase());
  const lines = [];
  const others = doc.roles.filter((r) => !wanted.includes(r.email)).map((r) => r.email);
  if (others.length) lines.push(`Außerdem schon am Dokument: ${others.join(', ')}; sie bekämen die Anfrage mit.`);
  const missing = wanted.filter((e) => !doc.roles.some((r) => r.email === e));
  if (missing.length) { await write.addRoles(id, missing); doc = await read.document(id); }
  if (doc.fields.length) lines.push(`Felder waren schon da (${doc.fields.length}), nichts ergänzt.`);
  else {
    const { fields, problems } = fieldsFor(found, signers, doc);
    if (fields.length) await write.addFields(fields);
    lines.push(`${fields.length} Felder angelegt, Lage in DocHub prüfen.`, ...problems);
  }
  return [...lines, `Prüfen: ${doc.url}`];
}

/** → { id, lines } | throws; the caller then offers the way over Drive. */
async function prepareRemote(bytes, filename, signers, found) {
  guard.assertOwner();
  const { id, reused } = await write.upload(bytes, filename);
  const lines = [reused ? 'DocHub: Datei war schon hochgeladen.' : 'DocHub: hochgeladen, noch NICHT versendet.'];
  try { lines.push(...await complete(id, reused, signers, found)); } catch (e) { lines.push(`Personen/Felder nicht vollständig angelegt (${e.message}); in DocHub ergänzen.`); }
  lines.push(await read.quota().catch(() => 'Gratis-Kontingent nicht abrufbar.'), `Senden erst nach deinem Ja: dochub_send, document ${id}.`);
  return { id, lines };
}

module.exports = { prepareRemote, fieldsFor };
