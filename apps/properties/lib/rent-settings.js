'use strict';
/**
 * The switch of the rent step reminders: off until a person turns it on in the browser. That person's mailbox sends.
 * A tool may switch off, and may change the days only while it is off.
 */
const { getDb } = require('./db');
const clock = require('./clock');
const { only } = require('./values');
const { fail } = require('./errors');

const DEFAULTS = { enabled: false, lead_days: 30, enabled_by: '', enabled_at: null, last_run_on: null };

function get() {
  const stored = Object.fromEntries(getDb().prepare('SELECT key, value FROM settings').all().map((r) => [r.key, JSON.parse(r.value)]));
  return { ...DEFAULTS, ...stored };
}

const put = (values) => {
  const stmt = getDb().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of Object.entries(values)) stmt.run(k, JSON.stringify(v));
};

function save(input, user) {
  only(input, ['enabled', 'lead_days']);
  const before = get(); const out = {};
  if (input.lead_days !== undefined) {
    if (!Number.isInteger(input.lead_days) || input.lead_days < 1 || input.lead_days > 180) throw fail('Vorlauf: ganze Tage von 1 bis 180');
    if (user.via !== 'web' && before.enabled && input.lead_days !== before.lead_days) throw fail('Bei eingeschaltetem Versand ändert den Vorlauf nur ein Mensch im Browser', 403);
    out.lead_days = input.lead_days;
  }
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') throw fail('enabled: true oder false');
    if (input.enabled && user.via !== 'web') throw fail('Einschalten kann nur ein Mensch im Browser', 403);
    out.enabled = input.enabled;
    if (input.enabled && !before.enabled) Object.assign(out, { enabled_by: user.email, enabled_at: clock.now().toISOString() });
  }
  put(out);
  return get();
}

/** Claims today's run; false when it was already taken, also by another process. */
function claimDay(day) {
  const got = getDb().prepare("INSERT INTO settings (key, value) VALUES ('last_run_on', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE value <> excluded.value").run(JSON.stringify(day));
  return Number(got.changes) === 1;
}

module.exports = { get, save, claimDay };
