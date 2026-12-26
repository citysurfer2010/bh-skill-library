'use strict';
/** A hint that needs a person becomes a case with an action in BH Vorgänge ("Aktionen"), once per stage and reason. */
const { one, run } = require('./db');
const apps = require('./apps');
const clock = require('./clock');
const { date } = require('./format');

// the code is stored as it is (once per stage and reason); only the title is looked up
const TITLES = { no_email: 'Brief schicken', blocked: 'Staffel prüfen', changed: 'Mieter über geänderte Staffel informieren', mismatch: 'Verschickte Angaben stimmen nicht mehr',
  confirm: 'Staffel-Erinnerung bestätigen', unreachable: 'Staffel-Erinnerung geht nicht raus', last_day: 'Heute letzter Tag: Mieter selbst informieren' };

/** what: { agreement (id), number, date, code, detail, url } ; a failure is only logged, the next run tries again. */
async function raise(what, user) {
  const { code } = what;
  const short = TITLES[code.split('-')[0]] || 'Staffel-Erinnerung prüfen';
  if (one('SELECT 1 FROM rent_action WHERE agreement = ? AND valid_from = ? AND code = ?', what.agreement, what.date, code)) return;
  const title = `${short}: neue Miete ab ${date(what.date)} (${what.number})`;
  try {
    const c = await apps.post('cases', '/cases', { title, type: 'other', assignee_kind: 'me', description: what.detail, external_key: `rent-step:${what.number}:${what.date}:${code}`, due_on: clock.berlin().day }, user);
    if (!c.tasks?.open?.some((t) => t.title === short)) {
      await apps.post('cases', `/cases/${c.number}/tasks`, { kind: 'link', title: short, detail: what.detail.slice(0, 1000), url: what.url, due_on: clock.berlin().day }, user);
    }
    run('INSERT OR IGNORE INTO rent_action (agreement, valid_from, code, case_ref, created_at) VALUES (?, ?, ?, ?, ?)', what.agreement, what.date, code, c.number, clock.now().toISOString());
  } catch (e) { console.error(`[properties] Aktion zu ${what.number} ${what.date}: ${e.message}`); }
}

const caseOf = (agreement, day) => one('SELECT case_ref FROM rent_action WHERE agreement = ? AND valid_from = ? ORDER BY created_at DESC', agreement, day)?.case_ref || '';

module.exports = { raise, caseOf };
