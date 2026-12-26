'use strict';
/** What a person should look at now; the daily run makes one action per key. Reads only. */
const { all, one } = require('./db');
const { addDays } = require('./dates');
const { date } = require('./format');
const rules = require('./adjust-rules');
const placeRules = require('./adjust-place-rules');
const facts = require('./adjust-facts');
const { holdOf, lateOf } = require('./adjust-hold');
const { owed, touched, CHECK } = require('./adjust-term');

const url = (n) => `/properties/rent-adjustments/${n}`;
const running = (now) => all('SELECT * FROM agreement WHERE archived_at IS NULL AND coalesce(draft, 0) = 0 AND (end_on IS NULL OR end_on >= ?) ORDER BY id', now);

/** A comparable request that is not fully consented to and that nobody has reported as settled. */
function suits(now) {
  const out = [];
  const open = all(`SELECT * FROM adjust WHERE type = 'comparable' AND rest_closed_at IS NULL AND (status IN ('delivered', 'rejected', 'expired')
    OR (status IN ('partly_consented', 'effective') AND consented_cents < new_cents))`);
  for (const r of open) {
    if (r.status === 'delivered' && r.consent_until >= now && addDays(r.consent_until, -14) <= now) out.push({ key: `consent:${r.number}`, title: `Zustimmungsfrist läuft ab (${r.number})`, detail: `Zustimmung bis ${date(r.consent_until)}.`, due: r.consent_until, url: url(r.number) });
    if (r.sue_until >= now && addDays(r.sue_until, -30) <= now && (r.status !== 'delivered' || r.consent_until < now)) out.push({ key: `sue:${r.number}`, title: `Klagefrist endet (${r.number})`, detail: `Klage auf Zustimmung nur bis ${date(r.sue_until)} (§ 558b Abs. 2 BGB).`, due: r.sue_until, url: url(r.number) });
    if (['rejected', 'expired'].includes(r.status) && r.sue_until < now) out.push({ key: `closed:${r.number}`, title: `Klagefrist vorbei (${r.number})`, detail: 'Die offene Anpassung bitte verwerfen, erst dann kann neu vorgeschlagen werden.', due: now, url: url(r.number) });
  }
  return out;
}

/** → [{ key, title, detail, due, url }] */
function due(now) {
  const out = suits(now);
  for (const r of all("SELECT * FROM adjust WHERE status IN ('sent', 'delivered', 'consented', 'partly_consented', 'effective')")) {
    const a = one('SELECT * FROM agreement WHERE id = ?', r.agreement);
    const late = lateOf(r, a);
    if (late) out.push({ key: `late:${r.number}`, title: `Kündigung vor Fristende (${r.number})`, detail: late, due: now, url: url(r.number) });
    if (r.status === 'effective') continue;
    const why = holdOf(r, a, r.effective_on);
    if (why) {
      const stays = touched(r);
      out.push({ key: `hold:${r.number}:${why.code}${stays ? ':terms' : ''}`, title: `Mietende prüfen (${r.number})`, detail: stays ? `${why.message} ${CHECK}` : why.message, due: now, url: url(r.number) });
    }
    else if (!r.term_number && owed(r)) out.push({ key: `missing:${r.number}`, title: `Neue Position fehlt (${r.number})`, detail: 'Die zurückgenommene Position ließ sich nicht wieder anlegen: bitte die Vertragspositionen prüfen.', due: now, url: url(r.number) });
  }
  const places = new Set(running(now).map((a) => facts.factsOf(a, now).place.toLowerCase()));
  for (const r of placeRules.all().filter((x) => x.to && !x.reform && places.has(x.place.toLowerCase()) && rules.inForce(x, now) && addDays(x.to, -90) <= now)) {
    out.push({ key: `rule:${r.key}:${r.place}:${r.to}`, title: `Regel für ${r.place} läuft ab`, detail: `${r.source}: gilt bis ${date(r.to)}. Bitte die Nachfolgeregel prüfen.`, due: r.to, url: '/properties/rent-adjustments' });
  }
  const waiting = rules.RULES.filter((x) => x.reform && x.from === null && x.review_on <= now);
  if (waiting.length) out.push({ key: `reform:${waiting[0].review_on}`, title: 'Ist die Mietrechtsreform in Kraft?', detail: `Bitte prüfen; gilt sie, muss die App das Startdatum bekommen: ${waiting.map((x) => x.source.replace('Reform: ', '')).join('; ')}.`, due: waiting[0].review_on, url: '/properties/rent-adjustments' });
  return out;
}

module.exports = { due };
