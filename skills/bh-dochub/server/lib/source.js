'use strict';
/** What is at DocHub: read from DocHub itself; only when that is not possible from the mails in Gmail. */
const read = require('./dochub/read.js');
const mail = require('./mail.js');
const { baseName } = require('./names.js');

const MAX = 8 * 1024 * 1024;
const pdfName = (title) => `${baseName(title)}.pdf`;

/** → { via, note, items: [{ id, messageId, name, state: 'waiting'|'done'|'voided'|'draft', at, files: [{ name, size, key, bytes() }] }] } */
async function items(days) {
  const span = Math.min(Math.max(Number(days) || 90, 1), 365);
  try {
    const since = Date.now() - span * 86_400_000;
    const docs = (await read.documents()).filter((d) => (d.at || d.createdAt) >= since);
    return { via: 'DocHub', note: '', items: docs.map((d) => ({
      id: d.id, messageId: '', name: pdfName(d.title), state: d.state, at: d.doneAt || d.at || d.createdAt,
      files: d.state === 'done' ? [{ name: pdfName(d.title), size: 0, key: `dochub:doc:${d.id}:${d.compiledPdfId}`.slice(0, 120), bytes: () => read.finishedPdf(d, MAX) }] : [],
    })) };
  } catch (e) {
    return { via: 'Gmail', note: `DocHub nicht gelesen (${e.message}); Stand aus Gmail.`, items: fromMails(await mail.list(span)) };
  }
}

const mailFiles = (m) => m.pdfs.map((p, i) => ({ name: p.filename, size: p.size, key: mailKey(m.id, i, p.filename), bytes: () => mail.bytes(m.id, p) }));
const mailKey = (messageId, index, filename) => `dochub:${messageId}:${index}:${require('crypto').createHash('sha1').update(filename).digest('hex').slice(0, 12)}`;

/** One item per mail and file name. */
const fromMails = (mails) => mails.flatMap((m) => {
  const files = mailFiles(m);
  return (files.length ? files.map((f) => f.name) : [m.subject]).map((name) => ({
    id: '', messageId: m.id, name, state: m.state, at: m.at, files: m.state === 'done' ? files.filter((f) => f.name === name) : [],
  }));
});

/** One mail named by the caller. */
async function ofMessage(id) {
  const m = await mail.one(id);
  if (!m || m.state !== 'done') throw new Error('Diese Nachricht ist keine FINALIZED-Mail von DocHub');
  return m.pdfs.length ? fromMails([m]) : [{ id: '', messageId: id, name: m.subject, state: 'done', at: m.at, files: [] }];
}

module.exports = { items, ofMessage };
