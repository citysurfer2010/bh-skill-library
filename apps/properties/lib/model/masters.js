'use strict';
/** Record types and picklists with fixed keys. Seeded at start, never renamed. [key, label, extra] */
const MASTERS = {
  unit_kinds: [['flat', 'Wohnung'], ['parking', 'Stellplatz'], ['cellar', 'Keller'], ['commercial', 'Gewerbe']],
  roles: [['owner', 'Eigentümer', 'property'], ['manager', 'Verwaltung', 'property'], ['caretaker', 'Hausmeister', 'property'], ['metering', 'Messdienst', 'property'], ['advisory_board', 'Beirat', 'property'],
    ['tenant_main', 'Hauptmieter', 'agreement'], ['tenant_co', 'Mitmieter', 'agreement'],
    ['main', 'Wohnung', 'occupancy'], ['parking', 'Stellplatz', 'occupancy'], ['cellar', 'Keller', 'occupancy'], ['commercial', 'Gewerbe', 'occupancy']],
  contract_types: [['insurance', 'Versicherung'], ['power', 'Strom'], ['heat', 'Gas / Wärme'], ['management', 'Verwaltung'], ['maintenance', 'Wartung'], ['internet', 'Internet / Kabel'], ['other', 'Sonstiges'],
    ['heating_maintenance', 'Heizungswartung'], ['floor_heating', 'Etagenheizung'], ['smoke_detector', 'Rauchwarnmelder'], ['lift', 'Aufzug'], ['legionella', 'Legionellenprüfung'], ['metering', 'Messdienst'], ['vacancy_power', 'Leerstandsstrom'], ['service', 'Dienstleistungsvertrag']],
  account_purposes: [['rent', 'Mieteingang'], ['deposit', 'Kaution']],
  term_types: [['cold_rent', 'Kaltmiete'], ['service_advance', 'Betriebskosten-Vorauszahlung'], ['heating_advance', 'Heizkosten-Vorauszahlung'], ['parking', 'Stellplatz'], ['flat_fee', 'Pauschale'], ['other', 'Sonstiges'], ['reduction', 'Mietminderung']],
};

/** Cost types after § 2 BetrKV: [key, label, betrkv number, allocatable, heating] */
const COST_TYPES = [
  ['property_tax', 'Grundsteuer (nur als Bescheid)', 1, 1, 0], ['water', 'Wasserversorgung', 2, 1, 0], ['sewage', 'Entwässerung', 3, 1, 0],
  ['heating', 'Heizung', 4, 1, 1], ['hot_water', 'Warmwasser', 5, 1, 1], ['combined_heating', 'Heizung und Warmwasser', 6, 1, 1],
  ['lift', 'Aufzug', 7, 1, 0], ['street_waste', 'Straßenreinigung und Müll', 8, 1, 0], ['cleaning', 'Gebäudereinigung', 9, 1, 0], ['garden', 'Gartenpflege', 10, 1, 0],
  ['lighting', 'Beleuchtung', 11, 1, 0], ['chimney', 'Schornsteinreinigung', 12, 1, 0], ['insurance', 'Sach- und Haftpflichtversicherung', 13, 1, 0],
  ['caretaker', 'Hauswart', 14, 1, 0], ['antenna', 'Antenne / Kabel', 15, 1, 0], ['laundry', 'Wäschepflege', 16, 1, 0], ['other_operating', 'Sonstige Betriebskosten', 17, 1, 0],
  // the owners' statement entered as one sum: its breakdown goes with the letter
  ['weg_operating', 'Betriebskosten laut WEG-Abrechnung', null, 1, 0],
  ['management_fee', 'Verwaltergebühr', null, 0, 0], ['repair', 'Instandhaltung', null, 0, 0], ['reserve', 'Zuführung Rücklage', null, 0, 0],
  ['income', 'Erträge', null, 0, 0], ['smoke_detector_rent', 'Miete Rauchwarnmelder', null, 0, 0], ['non_allocatable', 'Sonstige nicht umlagefähige Kosten', null, 0, 0],
];

/** Degree day table for heating costs of a part year, in thousandths per block of months: [from_month, to_month, permille] */
const DEGREE_DAYS = [[1, 1, 170], [2, 2, 150], [3, 3, 130], [4, 4, 80], [5, 5, 40], [6, 8, 40], [9, 9, 30], [10, 10, 80], [11, 11, 120], [12, 12, 160]];

const ALLOCATION_KEYS = { area: 'Wohnfläche', mea: 'Miteigentumsanteile', units: 'Einheiten', consumption: 'Verbrauch', fixed: 'Festbetrag', direct: 'Direkt zugeordnet' };

module.exports = { MASTERS, COST_TYPES, DEGREE_DAYS, ALLOCATION_KEYS };
