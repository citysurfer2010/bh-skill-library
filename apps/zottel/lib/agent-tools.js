'use strict';
/** What the model can call. Platform tools are found on demand, so the prompt stays small. */
const gateway = require('./gateway');
const { isSafe } = require('./tool-policy');

const LOCAL_TOOLS = [
  { name: 'find_tools', description: 'Search the available tools by keywords. Returns names, descriptions and parameters. Needed only for tools that are not listed in your instructions.', parameters: { type: 'object', required: ['query'], properties: { query: { type: 'string', description: 'Keywords, e.g. "calendar events" or "gmail send"' }, also: { type: 'array', items: { type: 'string' }, description: 'More searches in the same call' } } } },
  { name: 'use_tool', description: 'Run a tool. Reading runs at once, changes ask the user first. For up to 6 independent lookups send calls instead of name; they run at the same time, reading only.', parameters: { type: 'object', properties: { name: { type: 'string' }, arguments: { type: 'object' }, calls: { type: 'array', items: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, arguments: { type: 'object' } } } } } } },
  { name: 'remember', description: 'Store a lasting fact about the user that helps in future conversations. Only when it is really useful.', parameters: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } } },
  { name: 'forget', description: 'Delete a remembered fact by its id.', parameters: { type: 'object', required: ['id'], properties: { id: { type: 'number' } } } },
  { name: 'routine_create', description: 'Create a routine: a task you do on your own at fixed times (Europe/Berlin). Only after the user agreed.', parameters: { type: 'object', required: ['title', 'prompt', 'time', 'days'], properties: { title: { type: 'string' }, prompt: { type: 'string', description: 'What to do each time, as an instruction to yourself' }, time: { type: 'string', description: 'HH:MM' }, days: { type: 'array', items: { type: 'number' }, description: 'Weekdays 1 = Monday to 7 = Sunday' } } } },
  { name: 'routine_list', description: 'List the routines of the user.', parameters: { type: 'object', properties: {} } },
  { name: 'routine_delete', description: 'Delete a routine by id.', parameters: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } },
  { name: 'learn', description: 'Record a correction as a rule for the future. Pass id to reinforce an open suggestion instead of creating a new one.', parameters: { type: 'object', properties: { text: { type: 'string', description: 'Short rule: what to do differently, and when' }, area: { type: 'string', description: 'Tool area like google, icloud, bvg, or general' }, id: { type: 'number' } } } },
  { name: 'unlearn', description: 'Report that a learned rule was wrong in this case. Two reports pause it.', parameters: { type: 'object', required: ['id'], properties: { id: { type: 'number' } } } },
  { name: 'show_steps', description: 'Show the user your plan for a larger task with several steps. Send the complete list each time.', parameters: { type: 'object', required: ['steps'], properties: { steps: { type: 'array', items: { type: 'object', required: ['text'], properties: { text: { type: 'string' }, done: { type: 'boolean' } } } } } } },
].map((f) => ({ type: 'function', function: f }));

const MAX_MATCHES = 8;
const SCHEMA_LIMIT = 1500;

function score(tool, words) {
  const name = tool.name.toLowerCase(); const text = `${name} ${(tool.description || '').toLowerCase()}`;
  return words.reduce((sum, w) => sum + (name.includes(w) ? 3 : text.includes(w) ? 1 : 0), 0);
}

// Measured 03.12.2026: mail search and reading were 36 of 50 calls, so these skip the search for tools.
const COMMON = ['google_gmail_search', 'google_gmail_thread', 'google_gmail_get', 'google_calendar_listEvents', 'google_drive_search', 'icloud_events', 'icloud_mail_search', 'icloud_contacts_search', 'familycal_upcoming'];
function commonTools(catalog) {
  const byName = new Map(catalog.map((t) => [t.name, t]));
  return COMMON.map((n) => byName.get(n)).filter((t) => t && isSafe(t.name)).map((t) => {
    const required = new Set(t.inputSchema?.required || []);
    const params = Object.entries(t.inputSchema?.properties || {}).slice(0, 8).map(([k, v]) => `${k}${required.has(k) ? '' : '?'}: ${v.type || 'any'}`);
    return `- ${t.name}(${params.join(', ')}): ${String(t.description || '').replace(/\s+/g, ' ').slice(0, 160)}`;
  });
}

const wordsOf = (query) => String(query || '').toLowerCase().split(/[^a-z0-9äöüß]+/).filter((w) => w.length > 1);

async function findTools(email, query, also = []) {
  const queries = [query, ...(Array.isArray(also) ? also : [])].slice(0, 4).map(wordsOf);
  const each = queries.length > 1 ? 5 : MAX_MATCHES;
  const tools = await gateway.listTools(email);
  const hits = queries.flatMap((words) => tools.map((t) => ({ t, s: score(t, words) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, each));
  const ranked = [...new Map(hits.map((h) => [h.t.name, h])).values()];
  if (!ranked.length) return 'Kein passendes Werkzeug gefunden.';
  return JSON.stringify(ranked.map(({ t }) => ({ name: t.name, description: String(t.description || '').slice(0, 400), parameters: JSON.stringify(t.inputSchema || {}).slice(0, SCHEMA_LIMIT) })));
}

module.exports = { LOCAL_TOOLS, commonTools, findTools };
