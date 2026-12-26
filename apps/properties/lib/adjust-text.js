'use strict';
/**
 * The fixed wording per type, for letter and e-mail alike, with the statutory particulars. Every number comes from stored data.
 * The effect depends on the day of receipt: the letter states the statutory rule first and dates only for receipt in the month named.
 */
const { euro, date, ibanGroups } = require('./format');
const { monthName, points } = require('./adjust-calc-index');

const NAMES = { cold_rent: 'Kaltmiete', service_advance: 'Betriebskosten-Vorauszahlung', heating_advance: 'Heizkosten-Vorauszahlung', parking: 'Stellplatzmiete', flat_fee: 'Pauschale', other: 'Zuschlagszahlung' };
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const monthWords = (day) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
const ORDINAL = { 1: 'ersten', 2: 'zweiten', 3: 'dritten', 6: 'sechsten', 9: 'neunten' };
/** Only a rent is stated per m². */
const perSqm = (cents, area) => (area ? ` (${euro(Math.floor((cents * 100) / Math.round(area * 100)))} je m²)` : '');
const LATER = 'Geht Ihnen dieses Schreiben erst später zu, verschieben sich die genannten Daten entsprechend.';

/**
 * f: { row (the adjustment), calc (stored), positions, unit_text, area_sqm, total_old_cents, total_cents, account, today, consent_until, rent_table_name }
 * → { subject, paragraphs: [text] }
 */
function compose(f) {
  const { row, calc } = f;
  const what = NAMES[row.term_kind];
  const area = row.term_kind === 'cold_rent' ? f.area_sqm : null;
  const effective = date(row.effective_on);
  const inTime = `bei Zugang noch im ${monthWords(f.today)}`;
  const amounts = (p, verb) => `Die ${NAMES[p.term_kind]} beträgt derzeit ${euro(p.old_cents)}${perSqm(p.old_cents, area)}. ${verb} ${euro(p.new_cents)}${perSqm(p.new_cents, area)}${verb === 'Sie soll' ? ' betragen' : ''}, das sind ${euro(Math.abs(p.new_cents - p.old_cents))} ${p.new_cents > p.old_cents ? 'mehr' : 'weniger'} je Monat.`;
  const total = [`Ihre monatliche Gesamtzahlung beträgt dann ${euro(f.total_cents)} statt bisher ${euro(f.total_old_cents)}.`, ...(f.later || []).map((x) => `Ab ${date(x.from)} beträgt sie ${euro(x.cents)}.`)].join(' ');
  const pay = f.account ? `Bitte passen Sie Ihren Dauerauftrag an, sobald der neue Betrag gilt (${inTime} zum ${effective}): ${euro(f.total_cents)} an ${f.account.holder}, IBAN ${ibanGroups(f.account.iban)}.` : null;
  const build = {
    comparable: () => ({ subject: `Mieterhöhung bis zur ortsüblichen Vergleichsmiete (§ 558 BGB): ${f.unit_text}`, parts: [
      `hiermit bitten wir Sie um Ihre Zustimmung zur Erhöhung der Kaltmiete für ${f.unit_text} auf die ortsübliche Vergleichsmiete.`, amounts(row, 'Sie soll'),
      `Begründung: ${f.rent_table_name}${calc.reference.qualified ? ' (qualifizierter Mietspiegel im Sinne des § 558d BGB)' : ''}. Ihre Wohnung ist wie folgt eingeordnet: ${calc.reference.field}. Ortsübliche Vergleichsmiete: ${euro(calc.reference.per_sqm_cents)} je m² bei ${f.area_sqm.toLocaleString('de-DE')} m². Fundstelle: ${calc.reference.source}, Stand ${date(calc.reference.as_of)}.`,
      `Die Kappungsgrenze von ${calc.base.pct} % in drei Jahren ist eingehalten: Am ${date(calc.base.day)} betrug die Kaltmiete ${euro(calc.base.cents)}.`,
      `Bitte erklären Sie Ihre Zustimmung in Textform bis zum Ablauf des zweiten Kalendermonats nach Zugang dieses Schreibens, ${inTime} also bis zum ${date(f.consent_until)}. Die neue Miete ist ab Beginn des dritten Kalendermonats nach Zugang geschuldet, ${inTime} also ab dem ${effective}. ${LATER} Stimmen Sie nicht zu, können wir innerhalb von drei weiteren Monaten auf Zustimmung klagen (§ 558b BGB).`, total] }),
    index: () => ({ subject: `Anpassung der Indexmiete (§ 557b BGB): ${f.unit_text}`, parts: [
      `für ${f.unit_text} ist eine Indexmiete vereinbart. Der Verbraucherpreisindex für Deutschland (Basis ${calc.index.base_year} = 100) hat sich geändert: von ${points(calc.index.base)} Punkten (${monthName(calc.index.base.month)}) auf ${points(calc.index.next)} Punkte (${monthName(calc.index.next.month)}), das sind ${calc.index.percent} %.`,
      amounts(row, 'Sie beträgt künftig'),
      `Die geänderte Miete ist mit Beginn des übernächsten Monats nach Zugang dieser Erklärung zu zahlen, frühestens jedoch ab dem ${date(calc.index.free)}, nach Ablauf eines Jahres ohne Änderung; ${inTime} also ab dem ${effective}. ${LATER}`, total, pay] }),
    modernization: () => ({ subject: `Mieterhöhung nach Modernisierung (§ 559 BGB): ${f.unit_text}`, parts: [
      `an ${f.unit_text} wurde folgende Modernisierung durchgeführt: ${row.justification}`,
      calc.inputs?.index_exception ? `Trotz der vereinbarten Indexmiete ist diese Erhöhung zulässig (§ 557b Abs. 2 Satz 2 BGB), weil: ${calc.inputs.index_exception}` : null,
      'Berechnung und Erläuterung der Erhöhung:', calc.lines.join('\n'), amounts(row, 'Sie beträgt künftig'),
      `Die erhöhte Miete schulden Sie ab Beginn des ${ORDINAL[calc.effect_months]} Monats nach Zugang dieser Erklärung (§ 559b Abs. 2 BGB), ${inTime} also ab dem ${effective}. ${LATER}`, total, pay] }),
    agreement: () => ({ subject: `Vorschlag zur Änderung Ihrer Miete: ${f.unit_text}`, parts: [
      `für ${f.unit_text} schlagen wir Ihnen folgende Vereinbarung vor.`, `${amounts(row, 'Sie soll')} Der neue Betrag soll ab dem ${effective} gelten.`, row.justification, total,
      'Die Änderung gilt nur, wenn Sie ihr zustimmen. Bitte antworten Sie in Textform.'] }),
    advance: () => ({ subject: `Anpassung Ihrer ${f.positions.length > 1 ? 'Vorauszahlungen' : NAMES[f.positions[0].term_kind]} (§ 560 Abs. 4 BGB): ${f.unit_text}`, parts: [
      `nach der Betriebs- und Heizkostenabrechnung${calc.statement ? ` ${calc.statement}` : ''} passen wir Ihre ${f.positions.length > 1 ? 'Vorauszahlungen' : 'Vorauszahlung'} für ${f.unit_text} auf eine angemessene Höhe an.`,
      calc.lines.join('\n'), ...f.positions.map((p) => amounts(p, 'Sie beträgt künftig')),
      `Der neue Betrag ist mit Beginn des übernächsten Monats nach Zugang dieses Schreibens zu zahlen, ${inTime} also ab dem ${effective}. ${LATER}`, total, pay] }),
  };
  const out = build[row.type]();
  return { subject: out.subject, paragraphs: out.parts.filter(Boolean) };
}

module.exports = { compose, monthWords, NAMES };
