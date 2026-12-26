'use strict';
/** Turns coordinates into a place name with a list on this server (GeoNames, CC BY 4.0). No coordinate ever leaves the server. */
const fs = require('fs');
const path = require('path');

const MAX_KM = 25; const CITY_KM = 7; const CITY = 50_000;
const file = () => process.env.BH_PLACES_FILE || (process.env.BH_FAMILY_DIR && path.join(process.env.BH_FAMILY_DIR, 'places.tsv'));

/** Reads the list once per run; the caller drops it afterwards, so it does not stay in memory. */
function open() {
  let text = '';
  try { text = fs.readFileSync(file(), 'utf8'); } catch { /* no list yet: events simply carry no place */ }
  const rows = text.split('\n').filter(Boolean).map((l) => { const [name, lat, lon, country, people] = l.split('\t'); return { name, lat: Number(lat), lon: Number(lon), country, people: Number(people) || 0 }; });
  const names = new Intl.DisplayNames(['de'], { type: 'region' });
  const country = (c) => { try { return names.of(c) || ''; } catch { return ''; } };
  return (spot, tour, km) => {
    let best = null; let dist = Infinity; let city = null;
    for (const r of rows) {
      if (Math.abs(r.lat - spot.lat) > 0.5 || Math.abs(r.lon - spot.lon) > 1) continue;
      const d = km(spot, r); if (d < dist) { best = r; dist = d; }
      if (d <= CITY_KM && r.people >= CITY && r.people > (city?.people || 0)) city = r; // the city says more than its suburb
    }
    if (!best) return '';
    if (city) best = city;
    // a tour abroad is named after the country, at home after the place with most pictures
    if ((tour && best.country !== 'DE') || dist > MAX_KM) return country(best.country);
    return best.country === 'DE' ? best.name : `${best.name}, ${country(best.country)}`;
  };
}

module.exports = { open };
