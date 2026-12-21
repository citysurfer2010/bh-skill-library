'use strict';
/** Pure rules behind the contract suggestions (26.12.11): rhythm, amount, kind, noise, person. No database. */
const DAY = 864e5;
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/** interval → [typical gap in days, tolerance in days, minimal number of bookings] */
const RHYTHMS = { monthly: [30.4, 6, 3], quarterly: [91, 12, 3], half_year: [182, 20, 2], yearly: [365, 25, 2] };

/** Rhythm of sorted booking dates, or null. The median gap decides, 60 % of the gaps must be near it. */
function rhythm(dates) {
  const gaps = dates.slice(1).map((d, i) => days(dates[i], d)).filter((g) => g > 3);
  if (!gaps.length) return null;
  const m = median(gaps);
  for (const [name, [typical, tol, min]] of Object.entries(RHYTHMS)) {
    if (dates.length < min || Math.abs(m - typical) > tol) continue;
    if (gaps.filter((g) => Math.abs(g - typical) <= tol * 1.5).length / gaps.length >= 0.6) return name;
  }
  return null;
}

/** Amounts (positive cents, oldest first) → { cents, stable, share, changed_from } or null when they vary too much. */
function amountOf(amounts) {
  const near = (x, ref, f = 0.15) => Math.abs(x - ref) <= ref * f;
  const all = median(amounts); const share = amounts.filter((a) => near(a, all)).length / amounts.length;
  const last = amounts.slice(-3); const cur = median(last);
  const settled = last.length >= 2 && last.every((a) => near(a, cur));
  if (share < 0.6 && !settled) return null;
  const changed = Math.abs(cur - all) > all * 0.05;
  return { cents: Math.round(cur), share, changed_from: changed ? Math.round(all) : null };
}

const activeSince = (interval, today) => new Date(Date.parse(today) - (1.5 * RHYTHMS[interval][0] + 20) * DAY).toISOString().slice(0, 10);

const KIND_RULES = [
  ['insurance', /versicherung|assekuranz|allianz|\bhuk\b|\bergo\b|\baxa\b|generali|debeka|signal iduna|swiss life|zurich|gothaer|provinzial|\bdevk\b|haftpflicht|\bvers\./],
  ['energy', /stadtwerke|octopus|vattenfall|\benbw\b|tibber|lichtblick|eprimo|yello|strom|\bgas\b|\be\.?on\b|energie/],
  ['telecom', /telekom|vodafone|\bo2\b|1&1|1und1|telefonica/],
  ['loan', /leasing|darlehen|kredit/],
  ['tax', /finanzamt|landeshauptstadt|grundsteuer|stadtkasse/],
  ['rent', /\bweg\b|hausgeld|verwaltung|\bmiete\b/],
  ['subscription', /netflix|spotify|apple|google|amazon prime|verein|beitrag/],
];
const kindOf = (...texts) => { for (const t of texts) { const s = String(t || '').toLowerCase(); const hit = KIND_RULES.find(([, re]) => re.test(s)); if (hit) return hit[0]; } return 'other'; };

const NOISE = /tankstelle|\baral\b|\bshell\b|\besso\b|\bjet\b|supermarkt|\brewe\b|edeka|\baldi\b|\blidl\b|kaufland|\bpenny\b|\bnetto\b|rossmann|\bdm[- ]drogerie|möbel|moebel|\bikea\b|\bpoco\b|höffner|hoeffner|\broller\b|xxxlutz|bäckerei|baeckerei/i;
const COMPANY = /gmbh|\bag\b|\be\.?g\.?\b|\be\.?v\.?\b|\bkg\b|\bse\b|\bug\b|\bweg\b|versicherung|\bstadt|finanzamt|stadtwerke|bank|kasse|verein|verband|service|verwaltung|gesellschaft|\bclub\b|\bamt\b|\bco\b|energie|telekom|\d/i;
/** Two or three plain words without a company mark look like a private person. */
function looksLikePerson(name, kind) {
  if (kind !== 'other') return false;
  const words = String(name || '').replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean);
  return words.length >= 2 && words.length <= 3 && words.every((w) => /^[A-Za-zÄÖÜäöüß.-]+$/.test(w)) && !COMPANY.test(name);
}

const pretty = (s) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\b(Ag|Gmbh|Kg|Se|Ug|Eg|Ev)\b/g, (m) => m.toUpperCase()) : t; };

module.exports = { rhythm, amountOf, activeSince, kindOf, looksLikePerson, pretty, median, days, NOISE, RHYTHMS };
