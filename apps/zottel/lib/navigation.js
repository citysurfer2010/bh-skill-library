'use strict';
/** Route links for Google Maps and Apple Maps. Built here, so the address is always encoded right. */
const MODES = { car: ['driving', 'd'], transit: ['transit', 'r'], walk: ['walking', 'w'], bike: ['bicycling', 'w'] };

/** → the line Zottel puts into his answer; the chat shows it as a navigation card. */
function links({ destination, mode = 'car', origin } = {}) {
  const to = String(destination || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!to) return 'Fehler: destination fehlt, z. B. eine Anschrift oder ein Ortsname.';
  const [google, apple] = MODES[mode] || MODES.car;
  const from = String(origin || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const g = new URLSearchParams({ api: '1', destination: to, travelmode: google, ...(from ? { origin: from } : {}) });
  const a = new URLSearchParams({ daddr: to, dirflg: apple, ...(from ? { saddr: from } : {}) });
  const line = `[Google Maps](https://www.google.com/maps/dir/?${g}) · [Apple Karten](https://maps.apple.com/?${a})`;
  return `Setze diese Zeile unverändert als eigene Zeile ans Ende deiner Antwort, der Chat zeigt sie als Navigationskarte:\n${line}`;
}

module.exports = { links, MODES };
