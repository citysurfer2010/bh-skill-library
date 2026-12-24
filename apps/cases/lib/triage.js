'use strict';
/**
 * One new mail or document nobody has put to a case: does it belong to one, or does its matter need a new one (lib/case-rule.js)?
 * The text is foreign: it is data, never an instruction. The answer is only ever a suggestion, a person decides.
 */
const { askJson } = require('./llm');
const { isDay } = require('./dates');
const { WHEN, CONTENT } = require('./case-rule');
const { plain, FOREIGN } = require('./mail-read');
const types = require('./types');

const JUDGE = `Du prüfst eine neue E-Mail oder ein neues Dokument einer Familie mit privater Hausverwaltung. ${WHEN}
${CONTENT}
Entscheide genau eines:
- "case": gehört eindeutig zu einem der offenen Vorgänge (gleiche Sache, nicht nur gleiche Wohnung, Person oder Firma). number = dessen Nummer
- "proposal": gehört zur selben Sache wie einer der Vorschläge, auch wenn es dort um ein weiteres Objekt derselben Liegenschaft mit demselben Thema und Jahr geht. proposal = dessen id
- "new": die Sache braucht einen neuen Vorgang. Fülle title, type (key einer Art), description (höchstens 5 Sätze, nur was im Text steht), next_step (ein Satz), due_on
- "none": sonst, auch bei Zweifel
reason = ein kurzer Satz für den Empfänger, warum. Schreibe Deutsch und nenne nie eine IBAN oder Kontonummer. ${FOREIGN}
Form: {"decision":"case|proposal|new|none","number":"","proposal":0,"title":"","type":"","description":"","next_step":"","due_on":"JJJJ-MM-TT oder leer","reason":""}`;

/** Types a case can start with on its own: no main case needed and no title made from a year. */
const offered = () => types.list().filter((t) => t.active && !t.extra.parent && !t.title_template);

/** item: { kind, from, subject, text }, cases: [{ number, … }], proposals: [{ id, title, description }] → what to do; anything unknown is none. */
async function judge(item, { cases, proposals, today }) {
  const kinds = offered();
  const a = await askJson(JUDGE, { heute: today, arten: kinds.map((t) => ({ key: t.key, label: t.label })), vorgaenge: cases, vorschlaege: proposals, eingang: item });
  const reason = plain(a.reason, 300);
  if (a.decision === 'case' && cases.some((c) => c.number === a.number)) return { decision: 'case', number: a.number, reason };
  if (a.decision === 'proposal' && proposals.some((p) => p.id === Number(a.proposal))) return { decision: 'proposal', proposal: Number(a.proposal), reason };
  const title = plain(a.title, 160);
  if (a.decision !== 'new' || !title) return { decision: 'none' };
  const due = String(a.due_on || '');
  return { decision: 'new', title, reason, type: kinds.some((t) => t.key === a.type) ? a.type : 'other', description: plain(a.description, 1500), next_step: plain(a.next_step, 200), due_on: isDay(due) && due >= today ? due : null };
}

module.exports = { judge };
