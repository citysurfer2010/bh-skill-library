'use strict';
/**
 * Does a text the finance app could not assign speak against the one flat that is linked (21.12.2026)? The model often names the same
 * object several ways („WEG Musterstraße 3a“, „Wohnung 07“, „1. OG Mitte“, „Gebäude 15“). Only another street or house number, or another
 * flat number, is a contradiction; a text without street and flat number never is. Numbers of administrators and metering services
 * („111001 WE 13“, „0013/0“) are no flat numbers.
 */
const { tokens, distance, ENDING, NUMBER } = require('./place-match');

const FLAT_WORD = /^(we|whg\w*|wohnung\w*|apartment|appartement|app|(?!nutzeinheit)\w*einheit)$/;
const FLOOR = /^(og|eg|dg|ug|kg|etage|stock|obergeschoss|geschoss)$/;
const STREET_WORD = /(?:^str|.{3}(?:str|weg|allee|platz|gasse|damm|ufer|chaussee))$/;
// words a number follows without being a street
const NOT_STREET = /^(og|eg|dg|ug|kg|we|weg|nr|no|tg|app|top|lage|vom|bis|zum|der|die|das|und|mea|seite|teil|haus|block|mitte|links|rechts|etage|stock|konto|vertrag|kunde|mieter|nutzer|abrechnung|gewerbe|apartment|appartement|keller|flur|aufgang|eingang|bauteil|abschnitt|liegenschaft|objekt|\w*(nummer|einheit|eigentum|garage|stellplatz|parkplatz|raum|geschoss|gebaeude|wohnung|objekt|haus)|whg\w*)$/;

const prepared = (s) => String(s || '')
  .replace(/\b\d{3,}\s*\/\s*\d+\b/g, ' ') // „0013/0“
  .replace(/\b\d{1,2}\.\s?\d{1,2}\.\s?(\d{4}|\d{2})\b/g, ' ') // dates
  .replace(/\b(\d{1,3}[a-z]?)\s*[-–/+&]\s*(?=\d{1,3}[a-z]?\b)/gi, '$1 und '); // house ranges „54-56“

/** Flat numbers a text names (tokens), without the internal numbers of a service („111001 WE 13“) */
function flats(words) {
  const out = [];
  words.forEach((w, i) => {
    if (!FLAT_WORD.test(w)) return;
    const at = /^(nr|nummer|no)$/.test(words[i + 1] || '') ? i + 2 : i + 1;
    if (!/^\d+$/.test(words[at] || '') || /^\d{4,}$/.test(words[i - 1] || '') || FLOOR.test(words[at + 1] || '')) return;
    out.push(Number(words[at]));
  });
  return out;
}

/** label = the linked flat („Musterstraße 3a, WE 27“) */
function conflicts(text, label) {
  const own = tokens(prepared(label));
  const street = tokens(prepared(String(label).split(',')[0].replace(/\s+WE\s*\d+.*$/i, '')));
  const house = street.length > 1 && NUMBER.test(street.at(-1)) ? street.pop() : '';
  const name = street.join(''); const stem = name.replace(ENDING, '');
  const words = tokens(prepared(text));
  const mine = flats(own);
  if (flats(words).some((n) => !mine.includes(n))) return true;
  const used = new Set(); // positions of the linked street and what follows it
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; n <= street.length + 1 && i + n <= words.length; n++) {
      const part = words.slice(i, i + n).join('');
      const same = part === name || (name.length >= 8 && Math.abs(part.length - name.length) <= 1 && distance(part, name) <= 1) || (n === 1 && stem.length >= 5 && part === stem);
      if (!same || !name) continue;
      for (let k = i; k < i + n; k++) used.add(k);
      let j = i + n; const houses = [];
      while (NUMBER.test(words[j] || '')) {
        const letter = /^[a-z]$/.test(words[j + 1] || '') ? words[j + 1] : '';
        houses.push(words[j] + letter); used.add(j); j += letter ? 2 : 1;
        if (words[j] !== 'und') break;
        j += 1;
      }
      if (house && houses.length && !houses.includes(house)) return true;
      break;
    }
  }
  return words.some((w, i) => !used.has(i) && !NOT_STREET.test(w) && (STREET_WORD.test(w) || (/^[a-z]{3,}$/.test(w) && NUMBER.test(words[i + 1] || ''))));
}

module.exports = { conflicts };
