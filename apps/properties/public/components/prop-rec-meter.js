'use strict';
/** The page of a meter: readings newest first; a reading is never changed, a correction replaces it and says why. */
window.PropRecords = window.PropRecords || {};
(() => {
  const { esc, date, number, badge, facts, link, href, hints } = PropUI;
  const linked = (html) => (html ? { html } : '');
  const fail = (e) => Toast.show(e.message, 'error');
  const at = (d) => (d.unit ? link('unit', d.unit.number, `${d.building.title}, ${d.unit.unit_no}`) : link('building', d.building.number, d.building.title));
  const HIDDEN = ['agreement', 'measure_unit', 'corrects', 'cancel_reason'];

  const record = (d, rel, correct) => PropForm.open({ object: 'meter_reading', title: correct ? 'Ablesung korrigieren' : 'Ablesung erfassen', submitLabel: 'Speichern',
    preset: { meter: d.record.number, ...(correct ? { corrects: correct.number } : {}) }, hide: correct ? ['agreement', 'measure_unit', 'corrects'] : HIDDEN,
    initial: correct ? { read_on: correct.read_on, value: correct.value, occasion: correct.occasion, source: correct.source } : { read_on: PropUI.today() }, onDone: rel.reload }).catch(fail);

  PropRecords.meter = {
    head(d, r, rel) {
      const m = d.record;
      return { title: `${m.labels.kind} ${m.meter_no}`, status: badge(m.status_label, m.status === 'active' ? 'ok' : ''), trail: `${esc(m.number)} · ${at(d)}`,
        facts: [['Letzter Stand', m.last_reading ? `${number(m.last_reading.value)} ${m.labels.measure_unit}` : 'Noch keiner'], ['Abgelesen am', date(m.last_reading?.read_on)], ['Geeicht bis', date(m.calibrated_until)], ['Raum', m.room]],
        actions: `${r.button('Ablesung erfassen', () => record(d, rel), 'bh-btn-primary')}${r.button('Ändern', () => rel.edit('meter', m))}` };
    },
    details(d, r, rel) {
      const m = d.record;
      const rows = d.readings.map((z) => `<li class="${z.counts ? '' : 'is-void'}"><span class="pr-row-text"><span>${esc(`${date(z.read_on)} · ${z.labels.occasion}`)}</span>
        <span class="pr-muted">${esc([z.labels.source, z.consumption !== null && `Verbrauch ${number(z.consumption)}`, z.cancel_reason && `Korrigiert, weil: ${z.cancel_reason}`, z.corrected_by && `Ersetzt durch ${z.corrected_by}`, z.number].filter(Boolean).join(' · '))}</span></span>
        <span class="pr-num"><span>${esc(z.value === null ? 'Storno' : `${number(z.value)} ${z.labels.measure_unit || ''}`)}</span></span>${z.counts ? r.button('Korrigieren', () => record(d, rel, z)) : ''}</li>`).join('');
      return `${hints(m.notices)}<section class="pr-box" data-block="readings"><h3>Ablesungen <span class="pr-count">${d.readings.length}</span></h3>${rows ? `<ul class="pr-list pr-ledger">${rows}</ul>` : '<p class="pr-muted">Noch keine. „Ablesung erfassen“ legt die erste an.</p>'}</section>
        <section class="pr-box" data-block="about"><h3>Zähler</h3>${facts([['Art', m.labels.kind], ['Zählernummer', m.meter_no], ['Maßeinheit', m.labels.measure_unit], ['Ort', linked(at(d))], ['Einbauort', m.location_note], ['Liefervertrag', m.labels.contract_party],
    ['Eingebaut am', date(m.installed_on)], ['Ausgebaut am', date(m.removed_on)], ['Beleg (DMS)', m.document_ref], ['Notiz', m.note]])}</section>`;
    },
    related(d, r) {
      const one = (title, rows) => (rows.length ? r.block({ title, rows, add: false, main: (x) => `${x.labels.kind} ${x.meter_no}`, sub: (x) => x.number, href: (x) => href('meter', x.number) }) : '');
      return `${one('Vorgänger', d.predecessor ? [d.predecessor] : [])}${one('Nachfolger', d.successor ? [d.successor] : [])}
        ${r.block({ title: 'Verbrauch je Mietverhältnis', rows: d.tenancies, add: false, empty: 'Keine Mietverhältnisse an diesem Ort.', main: (t) => `${t.agreement} · ${date(t.from)} bis ${t.to ? date(t.to) : 'heute'}`,
    sub: (t) => (t.consumption === null ? 'Es fehlt eine Ablesung bei Ein- oder Auszug.' : `${number(t.consumption)} ${d.record.labels.measure_unit}`), href: (t) => href('agreement', t.agreement) })}`;
    },
  };
})();
