'use strict';
/**
 * The safety net of the splitting (21.12.2026, for the Nebenkostenabrechnung of the rented flats): the statements that must always be
 * documents of their own, recognised by a headline at the top of a page, also with OCR noise („Hausge1dabrechnung“, „H A U S G E L D …“).
 * A mention in an agenda, a list or running text is no headline.
 */
const KINDS = [
  ['heating', 'Heizkostenabrechnung', /\b(heiz(ungs)?-?((,| ?und| ?u\.| ?\+| ?&) ?(warm|kalt|betriebs)(wasser)?-?){0,3} ?(kosten)?(einzel)?-? ?abrechnung|verbrauchsabrechnung( fur)?( die)? heiz|einzelabrechnung\b(?:(?!geld).){0,40}(energie|betriebskosten|heiz|warmwasser)|abrechnung (der|uber)( die)? heiz)/],
  ['operating', 'Betriebskostenabrechnung', /\b(betriebs|neben)kostenabrechnung/],
  ['hoa', 'Hausgeldabrechnung', /\b((haus|wohn)geld(einzel|jahres|gesamt)?-? ?abrechnung|einzelabrechnung|jahresabrechnung|abrechnung( des| uber das)? (haus|wohn)geld)/],
  ['plan', 'Wirtschaftsplan', /\b(einzel|gesamt)?wirtschaftsplan\b/],
  ['minutes', 'Protokoll', /\b((versammlungs)?protokoll\b|niederschrift)/],
  ['tax', 'Grundsteuerbescheid', /\b(grundsteuerbescheid|bescheid (uber|fur) (die )?grundsteuer)/],
];
const HEAD_LINES = 15;
const AMOUNT_LINE = /(\d,\d{2}|€|\beur)\s*-?$/; // a line ending in an amount is a sum, never a headline
// the heading of a metering service is spread over up to three lines: „Ihre Abrechnung / für Heizung, Warmwasser … / … 2025“
const SERVICE = /^(?:ihre )?(?:jahres-? ?|einzel-? ?|gesamt-? ?)?abrechnung (?:fur|uber)(?: die)? (?:heiz|warmwasser)/;
const OVERVIEW = /^(informationsblatt|informationen? (fur|zu)|ubersicht)\b/; // an information sheet only sums up what follows
const AGENDA_PAGE = /tagesordnungspunkte.*beschluss|^beschlussantrage\b/; // such a page is never a minutes, „Niederschriften“ is running text there
const FLAT = /(?<!\d{4} )\b(?:wohnung|whg|we|einheit)\b\.?[\s-]*(?:nr\b\.?)?[\s:]*0*(\d{1,4})\b/;
const RESERVE = /^(?:einzel-? ?|gesamt-? ?)?(abrechnung|plan)(?: der| zur)? ?(?:erhaltungs-? ?|instandhaltungs-? ?|instandsetzungs-? ?)?rucklagen?\b/;
const headLines = (text) => String(text).split('\n').filter((l) => l.trim()).slice(0, HEAD_LINES);
const MENTION = /\b(uber|zur|zum|der|den|die|das|gemass|gem|laut|lt|nach|aus|siehe|beschluss|genehmigung|ihre[rn]? nachste[rn]?)\b/;

/** One line as compared: letters spaced out joined, umlauts folded, digits OCR put inside words turned back into letters */
const plain = (line) => line.toLowerCase().replace(/(?<=(?:^|\s)\p{L}) (?=\p{L}(?:\s|$))/gu, '').replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
  .replace(/(?<=[a-z])[1|]+(?!\d)/g, (m) => 'l'.repeat(m.length)).replace(/(?<=[a-z])0(?=[a-z])/g, 'o').replace(/(?<=[a-z])5(?=[a-z])/g, 's').replace(/\s+/g, ' ').trim();

/** → [{ kind, label, year, flat }] named as headline at the top of this page */
function onPage(text) {
  const out = []; const head = headLines(text); const lines = head.map(plain);
  if (lines.slice(0, 5).some((l) => OVERVIEW.test(l))) return out;
  const agenda = lines.some((l) => AGENDA_PAGE.test(l));
  const flat = lines.map((l) => FLAT.exec(l)?.[1]).find(Boolean) || '';
  for (const raw of head) {
    const line = plain(raw);
    if (/^tagesordnung\b|^top ?\d/.test(line)) break; // what follows is the agenda
    if (line.length > 90 || /^(\d{1,2}[.)]|[-–•*])\s/.test(line) || /[a-z]{3}[.,;]$/.test(line) || AMOUNT_LINE.test(line)) continue;
    for (const [kind, label, re] of KINDS) {
      const hit = re.exec(line);
      if (!hit) continue;
      const before = line.slice(0, hit.index);
      if (!(agenda && kind === 'minutes') && !MENTION.test(before) && before.split(' ').filter(Boolean).length <= 3) out.push({ kind, label, year: /\b20\d\d\b/.exec(line)?.[0] || '', flat });
      break;
    }
  }
  if (!out.some((h) => h.kind === 'heating')) {
    const joined = lines.map((_, i) => lines.slice(i, i + 3).join(' ')).find((t) => SERVICE.test(t));
    if (joined) out.push({ kind: 'heating', label: 'Heizkostenabrechnung', year: /\b20\d\d\b/.exec(joined)?.[0] || '', flat });
  }
  return out;
}

const sameFlat = (a, b) => !a.flat || !b.flat || a.flat === b.flat;

/** The headlines that no range [from, …] of parts takes care of: a part starting on that page, or one that starts (first or second
 *  page) with a statement of the same kind, year and flat, so a summary before it is no further document */
function uncovered(pages, parts) {
  const starts = parts.flatMap(([from]) => [from, from + 1].map((n) => ({ from, n, hits: onPage(pages[n - 1]?.text || '') })));
  return others(pages).filter((h) => !parts.some(([from]) => h.page === from || (from > 1 && h.page === from + 1))
    && !starts.some((s) => s.from > 1 && s.n !== h.page && s.hits.some((c) => c.kind === h.kind && c.year === h.year && sameFlat(c, h))));
}

/** The pages of a metering service inside a Hausgeld statement are always a document of their own → [from, to, what] when parts
 *  (of a split of mode „separate“ or „package“) do not take care of them yet, else null. They end before the next other headline. */
function annex(pages, parts, mode) {
  if (![0, 1].some((i) => onPage(pages[i]?.text || '').some((h) => h.kind === 'hoa'))) return null;
  const hit = uncovered(pages, parts).find((h) => h.kind === 'heating'); if (!hit) return null;
  const next = others(pages).find((h) => h.page > hit.page && h.kind !== 'heating');
  const to = next ? next.page - 1 : pages.length;
  const crosses = parts.some(([a, b]) => b >= hit.page && a <= to && !(mode === 'separate' && a < hit.page && b >= to));
  return crosses ? null : [hit.page, to, `Heizkostenabrechnung ${hit.year}`.trim()];
}

/** A single sheet about the reserve after a Hausgeld statement or a Wirtschaftsplan → 'statement' | 'plan' | '' */
function reserveSheet(text) {
  if (/^Seite 2:$/m.test(String(text))) return '';
  const hit = headLines(text).map(plain).filter((l) => l.length <= 90).map((l) => RESERVE.exec(l)).find(Boolean);
  return hit ? (hit[1] === 'plan' ? 'plan' : 'statement') : '';
}

/** pages [{ page, text }] → the headlines that start another document than the one of page 1: [{ kind, label, year, page }] */
function others(pages) {
  const found = [];
  for (const p of pages) for (const h of onPage(p.text)) {
    if (!found.some((f) => f.kind === h.kind && (!f.year || !h.year || f.year === h.year) && sameFlat(f, h))) found.push({ ...h, page: p.page });
  }
  return found.filter((f) => f.page > 1);
}

module.exports = { onPage, others, uncovered, annex, reserveSheet };
