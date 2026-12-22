'use strict';
/**
 * The tools of BH Versand (apps/dispatch, /api/external). The gateway starts one process per person with HOME=…/<name>; the app
 * accepts that name with the act-as secret only for an admin it has seen in the browser. No rules live here. There is deliberately
 * no tool that sends, marks as checked, confirms or cancels: that is a person's click in the app.
 */
const path = require('path');

async function call(method, route, { query = {}, body } = {}) {
  const base = (process.env.BH_DISPATCH_URL || '').replace(/\/$/, '');
  if (!base || !process.env.BH_ACT_AS_SECRET) throw new Error('Versand-Werkzeuge sind nicht eingerichtet (BH_DISPATCH_URL/BH_ACT_AS_SECRET fehlen).');
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]));
  const r = await fetch(`${base}/api/external${route}${qs.toString() ? `?${qs}` : ''}`, {
    method,
    headers: { 'x-act-as-secret': process.env.BH_ACT_AS_SECRET, 'x-act-as-user': path.basename(process.env.HOME || ''), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `BH Versand antwortet mit ${r.status}`);
  return data;
}

/** The list in short form: enough to find a shipment. */
const short = (out) => ({ total: out.items.length, items: out.items.slice(0, 60).map((s) => ({ number: s.number, title: s.title, status: s.status, to: s.recipients.map((r) => r.name).join(', '), amount_cents: s.amount_cents, due_on: s.due_on, email_on: s.email_on, post_on: s.post_on, case_ref: s.case_ref, version: s.version })) });

/** A tool for one route of the app: `:ref` comes from args.number, GET sends the rest as query, others as body. */
function tool(name, method, route, description, properties, required = [], shape = (x) => x) {
  return {
    name, description, route: [method.toLowerCase(), route],
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    handler: async (args) => {
      const { number, ...rest } = args || {};
      if (route.includes(':ref') && !number) throw new Error('number fehlt (VS-0001)');
      const out = await call(method, route.replace(':ref', encodeURIComponent(number || '')), method === 'GET' ? { query: rest } : { body: rest });
      return { content: [{ type: 'text', text: JSON.stringify(shape(out)) }] };
    },
  };
}

const str = (description) => ({ type: 'string', ...(description ? { description } : {}) });
const bool = (description) => ({ type: 'boolean', description });
const number = str('VS-0001');
const fields = {
  title: str(), kind: str('Nebenkostenabrechnung, Brief, Kündigung, Rechnung, Sonstiges'), subject: str('E-Mail-Betreff'), body: str('Text ohne Signatur'), body_format: { enum: ['text', 'markup'] },
  amount_cents: { type: ['integer', 'null'], description: 'Cent, negativ = Guthaben' }, due_on: str('Frist, JJJJ-MM-TT'),
  period_from: str('Zeitraum ab, JJJJ-MM-TT'), period_to: str('bis, JJJJ-MM-TT'), tenant: str('Nachname Mieter'),
  case_ref: str('Vorgang V000001'), context: str('z. B. Wohnung'),
  recipients: { type: 'array', description: '[{name,email,street,zip,city} oder {contact:"C000001"}]', items: { type: 'object' } },
  attachments: { type: 'array', description: 'PDF, erstes = Hauptdokument: [{name,base64}|{drive_file_id}|{document:"D000001"}]', items: { type: 'object' } },
  email_on: bool('E-Mail'), post_on: bool('Post; beide = von Hand'), registered: str('none, einwurf, einschreiben'),
  color: { type: 'boolean' }, duplex: { type: 'boolean' },
};

const who = (what) => ({ type: 'object', description: `${what}: {contact:"C000001"} oder {name,street,zip,city,email}` });
const letter = {
  recipient: who('Empfänger'), sender: who('Absender'), subject: str('Betreff'), text: str('Text ohne Anrede und Grußformel, Leerzeile = Absatz'),
  salutation: str('Anrede, sonst automatisch'), email_text: str('Text der E-Mail, sonst automatisch'),
};

const TOOL_LIST = [
  tool('list', 'GET', '/shipments', 'Sendungen (BH Versand) ansehen', { view: str('due, sent, open, all'), q: str('Suche') }, [], short),
  tool('get', 'GET', '/shipments/:ref', 'Eine Sendung mit Versandstand und Verlauf', { number }, ['number']),
  tool('create', 'POST', '/shipments', 'Sendung als Entwurf anlegen (sendet nichts)', { ...fields, unit_key: str('Objekt für die Ablage'), external_key: str('verhindert Doppelanlage') }),
  tool('update', 'PATCH', '/shipments/:ref', 'Sendung ändern (version aus get; hebt „Geprüft“ auf)', { number, version: { type: 'integer' }, ...fields }, ['number', 'version']),
  tool('letter', 'POST', '/letters', 'Brief schreiben: Text wird aus der Vorlage „Brief Blanko“ zum fertigen Brief und als Entwurf angelegt (sendet nichts)', { ...letter, email_on: fields.email_on, post_on: fields.post_on, registered: fields.registered, case_ref: fields.case_ref, unit_key: str('Objekt für die Ablage') }, ['recipient', 'sender', 'subject', 'text']),
  tool('letterUpdate', 'PATCH', '/letters/:ref', 'Text, Empfänger oder Absender eines so geschriebenen Briefs ändern (version aus get)', { number, version: { type: 'integer' }, ...letter }, ['number', 'version']),
  tool('discard', 'POST', '/shipments/:ref/discard', 'Nicht versendete Sendung verwerfen', { number }, ['number']),
  tool('balance', 'GET', '/balance', 'Postguthaben in Cent', {}),
];

const TOOLS = Object.fromEntries(TOOL_LIST.map((t) => [t.name, t]));
const TOOL_NAMES = TOOL_LIST.map((t) => t.name);
const TOOL_SCHEMAS = TOOL_LIST.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));

module.exports = { TOOLS, TOOL_NAMES, TOOL_SCHEMAS };
