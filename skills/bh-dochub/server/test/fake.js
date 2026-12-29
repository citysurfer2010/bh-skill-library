'use strict';
/** Google and the BH apps in memory. All people and addresses are invented. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('../lib/io.js');

const PDF = Buffer.from('%PDF-1.7 test');
const state = {};
const number = (i) => `D${String(i + 1).padStart(6, '0')}`;
/** A page as pdftotext gives it: line(top, [x, text], …). */
const line = (y, ...parts) => ({ y0: y, y1: y + 10, x0: parts[0][0], x1: 500, words: parts.map(([x, t]) => ({ x0: x, x1: x + Math.max(t.length * 6, 10), y0: y, y1: y + 10, t })) });
const page = (...lines) => ({ width: 595, height: 842, lines });

function reset() {
  Object.assign(state, {
    mails: [], files: [], folder: null, filed: [], links: [], tasks: [], patches: [], calls: [], down: new Set(),
    pages: [page(line(100, [60, 'Mietvertrag']), line(700, [60, '______________'], [330, '______________']), line(715, [60, 'Vermieter'], [330, 'Mustermann,'], [400, 'Datum']))],
    cases: [{ number: 'V000001', title: 'Neuvermietung Musterstraße 3a' }],
    tenancies: [{ number: 'RA-0001', tenants: 'Erika Mustermann', address: 'Musterstraße 3a', units: [{ number: 'U-0001', unit_no: 'WE1' }], start_on: '2027-01-01', end_on: null }],
    units: [{ number: 'U-0001', unit_no: 'WE1', building: 'B-0001', finance_unit_key: 'muster-we1' }],
    agreement: { number: 'RA-0001', version: 3, document_ref: null },
  });
}

/** A DocHub mail; attachments are file names, `from` may be a look-alike. */
function mail(id, subject, attachments = [], { from = 'DocHub <no-reply@dochub.com>', at = Date.now() + 1000, auth = '' } = {}) {
  state.mails.push({ id, internalDate: String(at), payload: {
    headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }, ...(auth ? [{ name: 'Authentication-Results', value: auth }] : [])],
    parts: attachments.map((filename, i) => ({ filename, mimeType: 'application/pdf', body: { attachmentId: `att${i}`, size: 100 + i } })),
  } });
}

const ok = (data) => ({ status: 200, data });

io.json = async (method, url, body) => {
  state.calls.push(`${method} ${url}`);
  const u = new URL(url);
  if (u.hostname === 'gmail.googleapis.com') {
    const att = u.pathname.match(/messages\/([^/]+)\/attachments\/(\w+)/);
    if (att) return ok({ data: Buffer.from(`%PDF-1.7 ${att[1]} ${att[2]}`).toString('base64url') });
    const id = u.pathname.match(/messages\/([^/]+)$/)?.[1];
    return ok(id ? state.mails.find((m) => m.id === id) : { messages: state.mails.map((m) => ({ id: m.id })) });
  }
  if (method === 'GET') {
    if (/name = 'DocHub'/.test(u.searchParams.get('q'))) return ok({ files: state.folder ? [{ id: state.folder }] : [] });
    return ok({ files: state.files });
  }
  if (u.pathname.startsWith('/upload/')) {
    const meta = JSON.parse(body.toString('latin1').match(/\r\n\r\n(\{.*\})\r\n/)[1]);
    const file = { id: `file-${state.files.length + 1}-abcdef`, name: Buffer.from(meta.name, 'latin1').toString('utf8'), createdTime: new Date().toISOString(), appProperties: meta.appProperties };
    file.webViewLink = `https://drive.google.com/file/d/${file.id}/view`;
    state.files.push(file);
    return ok(file);
  }
  if (method === 'POST') { state.folder = 'folder-dochub'; return ok({ id: state.folder }); }
  const file = state.files.find((f) => u.pathname.endsWith(f.id));
  Object.assign(file.appProperties, body.appProperties);
  return ok({ id: file.id });
};
io.driveMeta = async () => ({ google: false, mimeType: 'application/pdf' });
io.driveFile = async () => ({ filename: 'Mietvertrag.pdf', content: PDF });
io.pdfText = async () => state.pages;
io.attachments = (payload) => (payload.parts || []).map((p) => ({ filename: p.filename, mimeType: p.mimeType, size: p.body.size, attachmentId: p.body.attachmentId }));

const real = global.fetch;
global.fetch = async (address, options = {}) => {
  const u = new URL(address);
  if (['127.0.0.1', 'localhost'].includes(u.hostname)) return real(address, options); // the fake DocHub
  const { method, headers, body } = options;
  const app = u.hostname;
  const route = u.pathname.replace('/api/external', '');
  const input = body && JSON.parse(body);
  state.calls.push(`${method} ${app}${route}`);
  const send = (data, status = 200) => ({ ok: status < 300, status, json: async () => data });
  if (state.down.has(app)) return send({ error: 'gerade nicht erreichbar' }, 503);
  if (app === 'dms') {
    if (headers['x-act-as-email'] !== 'erika@beispiel.de') return send({ error: 'falsche Person' }, 401);
    if (route === '/documents/filed') {
      const have = state.filed.findIndex((f) => f.key === input.key);
      if (have >= 0) return send({ number: number(have), duplicate: true });
      state.filed.push(input);
      return send({ number: number(state.filed.length - 1), duplicate: false }, 201);
    }
    if (route.endsWith('/file')) return send({ name: '261201_Mietvertrag.pdf', base64: PDF.toString('base64') });
    return send({ items: state.filed.map((f, i) => ({ number: number(i), title: f.title })) });
  }
  if (app === 'cases') {
    if (route === '/case-types') return send({ people: [{ email: 'erika@beispiel.de', name: 'Erika' }] });
    if (route === '/cases') return send({ items: state.cases });
    if (route.endsWith('/tasks')) { state.tasks.push(input); return send({}); }
    if (route.endsWith('/links')) { state.links.push({ route, ...input }); return send({}); }
    return send({ tasks: { open: state.tasks, done: [] } });
  }
  if (route === '/lists/agreements') return send({ items: state.tenancies });
  if (route === '/records/unit') return send({ items: state.units });
  if (route === '/records/building') return send({ items: [{ number: 'B-0001', street: 'Musterstraße', house_no: '3a' }] });
  if (method === 'PATCH') { state.patches.push(input); state.agreement.document_ref = input.document_ref; }
  return send(state.agreement);
};

const HOME = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dochub-test-')), 'erika');
Object.assign(process.env, { HOME, BH_ACT_AS_SECRET: 'x'.repeat(40), BH_CASES_URL: 'http://cases', BH_DMS_URL: 'http://dms', BH_PROPERTIES_URL: 'http://properties',
  BH_DOCHUB_USER: '', BH_DOCHUB_PASSWORD: '', BH_DOCHUB_OWNER: '' });
reset();

const signer = { name: 'Erika Mustermann', email: 'erika@beispiel.de' };
const run = async (tool, args) => (await require('../tools.js').TOOLS[tool].handler(args)).content[0].text;

module.exports = { state, reset, mail, run, signer, line, page, HOME };
