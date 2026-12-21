'use strict';
/**
 * The sender is a name, not an address (21.12.2026): „Zahnarztpraxis Muster, Musterstraße 14, 12345 Musterstadt“ → „Zahnarztpraxis Muster“.
 * Cut from the first later piece that is a street with number, a postcode with town or a Postfach; „Müller, Meier & Partner“ stays whole.
 * The person's own mail address is never a sender (a scan they mailed to themself); of an own scan neither the address nor the display name.
 */
const STREET = /(?:stra(?:ß|ss)e|str\.|weg|platz|allee|gasse|ring|damm|ufer|chaussee|markt|hof|berg|kamp|zeile|pfad)\s*\d+\s*[a-z]?(?:\s*[-–/]\s*\d+\s*[a-z]?)?$/i;
const AT_STREET = /^(?:am|an der|auf dem|auf der|im|in der|zum|zur|unter den)\s.+\s\d+\s*[a-z]?$/i;
const POSTCODE = /^(?:D[- ]?)?\d{5}\s+\p{L}/u;
const isAddress = (s) => STREET.test(s) || AT_STREET.test(s) || POSTCODE.test(s) || /^Postfach\b/i.test(s);

/** own = { addresses (never part of a sender), names (never the whole sender) }, lower case */
function cleanSender(name, { addresses = [], names = [] } = {}) {
  const parts = String(name || '').split(/(\s*[,;|·•\n]\s*|\s+[–-]\s+)/); // the separators stay at the odd places
  const at = parts.findIndex((p, i) => i > 1 && i % 2 === 0 && isAddress(p.trim()));
  const short = (at < 0 ? parts : parts.slice(0, at - 1)).join('').replace(/\s+/g, ' ').trim();
  const low = short.toLowerCase();
  return addresses.some((a) => low.includes(a)) || names.includes(low) ? '' : short;
}

module.exports = { cleanSender };
