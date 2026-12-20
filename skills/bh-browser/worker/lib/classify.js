'use strict';
/**
 * What a control does when clicked. Anything that sends, orders, pays or binds is "submit" and only browser_submit
 * (after the person's explicit approval) may press it. Unknown submit buttons count as submit: when in doubt, approval.
 */
const L = '[^a-zäöüß]'; // JS word boundaries ignore umlauts, so the edges are spelled out
const words = (list) => new RegExp(`(^|${L})(${list})(${L}|$)`, 'i');
const DANGER = words('absenden|abschicken|senden|versenden|einreichen|übermitteln|uebermitteln|bestellen|bestellung|kaufen|bezahlen|zahlen|zahlungspflichtig|kostenpflichtig|verbindlich|buchen|reservieren|beantragen|abonnieren|registrieren|kündigen|löschen|bestätigen|zustimmen|unterschreiben|signieren|submit|send|order|buy|pay|purchase|confirm|subscribe|checkout|apply|delete|sign up');
const NAVIGATE = words('weiter|zurück|zurueck|vor|nächste|naechste|nächster|vorherige|next|back|previous|continue|fortfahren|überspringen|skip|prüfen|pruefen|zusammenfassung');

/** @param {{text?:string, value?:string, title?:string, ariaLabel?:string, tag?:string, type?:string, name?:string, id?:string, inForm?:boolean}} d */
function classify(d) {
  const label = [d.text, d.value, d.title, d.ariaLabel].filter(Boolean).join(' ');
  const ids = `${d.name || ''} ${d.id || ''}`.replace(/[_-]+/g, ' ');
  if (DANGER.test(label) || DANGER.test(ids)) return 'submit';
  if (NAVIGATE.test(label)) return 'navigate';
  if (d.tag === 'input' && d.type === 'submit') return 'submit';
  if (d.tag === 'button' && (!d.type || d.type === 'submit') && d.inForm) return 'submit';
  return 'navigate';
}

module.exports = { classify };
