'use strict';
/**
 * The safety net of the splitting (21.12.2026, for the Nebenkostenabrechnung of the rented flats): the statements that must always be
 * documents of their own, recognised by a headline at the top of a page, also with OCR noise („Hausge1dabrechnung“, „H A U S G E L D …“).
 * A mention in an agenda, a list or running text is no headline.
 */
const KINDS = [
  ['heating', 'Heizkostenabrechnung', /\b(heiz(ungs)?-?((,| ?und| ?u\.| ?\+| ?&) ?(warm|kalt|betriebs)(wasser)?-?){0,3} ?(kosten)?(einzel)?-? ?abrechnung|verbrauchsabrechnung( fur)?( die)? heiz|einzelabrechnung\b.{0,40}(heiz|warmwasser)|abrechnung (der|uber)( die)? heiz)/],
  ['operating', 'Betriebskostenabrechnung', /\b(betriebs|neben)kostenabrechnung/],
  ['hoa', 'Hausgeldabrechnung', /\b((haus|wohn)geld(einzel|jahres|gesamt)?-? ?abrechnung|einzelabrechnung|jahresabrechnung|abrechnung( des| uber das)? (haus|wohn)geld)/],
  ['plan', 'Wirtschaftsplan', /\b(einzel|gesamt)?wirtschaftsplan\b/],
  ['minutes', 'Protokoll', /\b((versammlungs)?protokoll\b|niederschrift)/],
  ['tax', 'Grundsteuerbescheid', /\b(grundsteuerbescheid|bescheid (uber|fur) (die )?grundsteuer)/],
];
const HEAD_LINES = 15;
const MENTION = /\b(uber|zur|zum|der|den|die|das|gemass|laut|siehe|beschluss|genehmigung|ihre[rn]? nachste[rn]?)\b/;

/** One line as compared: letters spaced out joined, umlauts folded, digits OCR put inside words turned back into letters */
const plain = (line) => line.toLowerCase().replace(/(?<=(?:^|\s)\p{L}) (?=\p{L}(?:\s|$))/gu, '').replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
  .replace(/(?<=[a-z])[1|]+(?!\d)/g, (m) => 'l'.repeat(m.length)).replace(/(?<=[a-z])0(?=[a-z])/g, 'o').replace(/(?<=[a-z])5(?=[a-z])/g, 's').replace(/\s+/g, ' ').trim();

/** → [{ kind, label, year }] named as headline at the top of this page */
function onPage(text) {
  const out = [];
  for (const raw of String(text).split('\n').filter((l) => l.trim()).slice(0, HEAD_LINES)) {
    const line = plain(raw);
    if (/^tagesordnung\b|^top ?\d/.test(line)) break; // what follows is the agenda
    if (line.length > 90 || /^(\d{1,2}[.)]|[-–•*])\s/.test(line) || /[a-z]{3}[.,;]$/.test(line)) continue;
    for (const [kind, label, re] of KINDS) {
      const hit = re.exec(line);
      if (!hit) continue;
      const before = line.slice(0, hit.index);
      if (!MENTION.test(before) && before.split(' ').filter(Boolean).length <= 3) out.push({ kind, label, year: /\b20\d\d\b/.exec(line)?.[0] || '' });
      break;
    }
  }
  return out;
}

/** pages [{ page, text }] → the headlines that start another document than the one of page 1: [{ kind, label, year, page }] */
function others(pages) {
  const found = [];
  for (const p of pages) for (const h of onPage(p.text)) {
    if (!found.some((f) => f.kind === h.kind && (!f.year || !h.year || f.year === h.year))) found.push({ ...h, page: p.page });
  }
  return found.filter((f) => f.page > 1);
}

module.exports = { onPage, others };
