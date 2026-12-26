'use strict';
/** „Werte und Regeln“: rent table values per unit, consumer price index, the legal rules of the towns and of all of Germany. A value is changed by the pencil. */
window.PropAdjustValues = (() => {
  const RULES = { effect_modernization: 'Modernisierung wirkt', effect_modernization_delay: 'Modernisierung ohne Ankündigung wirkt',
    effect_advance: 'Neue Vorauszahlung wirkt', index_declaration: 'Index-Erklärung im ersten Jahr', index_half: 'Reform: Index nur zur Hälfte', furnishing_surcharge: 'Reform: Möblierungszuschlag', simplified_modernization: 'Reform: vereinfachtes Verfahren' };
  const url = (modal, ref) => `${PropAdjustUI.BASE}/values?${new URLSearchParams(ref ? { modal, ref } : { modal })}`;
  let data = null;

  const points = (v) => (v.value_milli / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1 });
  const ruleValue = (r) => {
    return r.key.startsWith('effect_') ? `nach ${r.value} Monaten` : '';
  };
  const item = (title, sub, edit) => `<li class="ad-item"><span><strong>${PropUI.esc(title)}</strong><span class="pr-muted">${PropUI.esc(sub)}</span></span>${edit ? PropAdjustUI.pencil(edit, `${title} bearbeiten`) : ''}</li>`;
  /** fold: a long list can be closed, so what follows stays in reach. */
  const box = (title, add, rows, empty, fold) => {
    const list = `<ul class="ad-lines">${rows.join('')}</ul>`;
    const body = !rows.length ? `<p class="pr-muted">${empty}</p>` : fold ? `<details class="ad-fold"${rows.length > 5 ? '' : ' open'}><summary>${rows.length === 1 ? '1 Wert ansehen' : `${rows.length} Werte ansehen`}</summary>${list}</details>` : list;
    return `<section class="pr-box"><header class="pr-box-head"><h3>${title}</h3>${add ? `<a class="bh-btn" href="${add}">Neu</a>` : ''}</header>${body}</section>`;
  };

  function draw(host, found) {
    data = found;
    const { date, euro, badge, esc } = PropUI;
    const unitName = (n) => `${data.units.find((u) => u.number === n)?.unit_no || n} (${n})`;
    const tables = [...data.rent_table].sort((a, b) => unitName(a.unit_number).localeCompare(unitName(b.unit_number), 'de', { numeric: true })).map((v) => item(`${unitName(v.unit_number)}: ${euro(v.per_sqm_cents)} je m²`, `${v.field} · ${v.edition} · ${v.source}, Stand ${date(v.as_of)}`, url('table', v.unit_number)));
    const index = [...data.index].reverse().map((v) => item(`${PropLedgerUI.month(v.month)}: ${points(v)}`, `Basis ${v.base_year} = 100 · ${v.source}, Stand ${date(v.as_of)}`, url('vpi', v.month)));
    const towns = data.place_rules.map(PropAdjustRules.item);
    const rules = data.rules.filter((r) => r.place === '*').map((r) => `<li class="ad-item"><span><strong>${esc(RULES[r.key] || r.key)}${ruleValue(r) ? esc(`: ${ruleValue(r)}`) : ''}</strong>
      <span class="pr-muted">${esc([r.source, r.from && `ab ${date(r.from)}`, r.to && `bis ${date(r.to)}`, `geprüft am ${date(r.checked_on)}`].filter(Boolean).join(' · '))}</span></span>${r.reform && !r.from ? badge('Noch nicht in Kraft', '') : r.uncertain ? badge('Bitte prüfen', 'warn') : ''}</li>`);
    host.innerHTML = `<div class="ld-page"><header class="ld-head ld-head-plain"><div class="ld-who"><h1>Werte und Regeln</h1><p>Ohne eingetragenen Wert rechnet die App keinen Betrag. Nichts wird geschätzt.</p></div></header>
      <div class="ld-body">${PropAdjustUI.tabs('values')}
      ${box('Mietspiegelwerte je Einheit', url('table'), tables, 'Noch kein Wert. Er braucht die Einordnung der Wohnung und die Fundstelle.', true)}
      ${box('Verbraucherpreisindex', url('vpi'), index, 'Noch kein Indexwert. Er wird für Indexmieten gebraucht.')}
      ${box('Regeln je Ort', url('rule'), towns, 'Noch keine Regel. Ohne Kappungsgrenze und Mietspiegel des Ortes gibt es dort keine Vergleichsmiete.')}
      ${box('Bundesweite Regeln', '', rules, '')}</div></div>`;
  }

  function open(name, ref, { onOpen, place }) {
    if (name === 'rule' || name === 'rule-archive') return PropAdjustRules.open(name, { ref, place }, data.place_rules, { onOpen });
    const F = PropLedgerFields; const { date, amount, today } = PropUI;
    const vpi = name === 'vpi';
    if (!vpi && name !== 'table') return null;
    const old = vpi ? data.index.find((v) => v.month === ref) : data.rent_table.find((v) => v.unit_number === ref);
    const values = { unit: ref || '' };
    const need = (field, message) => Object.assign(new Error(message), { field });
    const units = [{ value: '', label: 'Bitte wählen' }, ...data.units.map((u) => ({ value: u.number, label: `${u.unit_no} · ${u.number}` }))];
    const source = `${F.input('source', 'Quelle (Fundstelle)', { value: old?.source || '' })}${F.input('as_of', 'Stand', { value: date(old?.as_of || today()), hint: 'TT.MM.JJJJ' })}`;
    const fields = vpi
      ? `${F.input('month', 'Monat', { value: PropLedgerUI.month(old?.month), hint: 'MM.JJJJ' })}${F.input('points', 'Indexwert', { value: old ? points(old) : '', mode: 'decimal', hint: '121,7' })}${F.input('base', 'Basisjahr (= 100)', { value: old?.base_year || '2020', mode: 'numeric' })}${source}`
      : `${F.select('unit', 'Einheit')}${F.input('per_sqm', 'Ortsübliche Miete je m²', { value: old ? amount(old.per_sqm_cents) : '', mode: 'decimal' })}${F.input('field', 'Einordnung im Mietspiegel (Feld, Spanne)', { value: old?.field || '' })}
        ${F.input('edition', 'Ausgabe des Mietspiegels', { value: old?.edition || '' })}${source}`;
    return BHModal.open({ title: vpi ? 'Indexwert' : 'Mietspiegelwert', submitLabel: 'Speichern', body: `${fields}<p class="pr-muted">Der neue Stand ersetzt den bisherigen in den Berechnungen; der alte bleibt gespeichert.</p>`,
      onOpen: (dialog) => { onOpen(dialog); if (!vpi) F.selects(dialog, values, { unit: { label: 'Einheit', options: units, searchable: true } }, () => {}); },
      onSubmit: async (form) => {
        const common = { kind: vpi ? 'vpi' : 'rent_table', source: F.text(form, 'source'), as_of: F.day(form, 'as_of') };
        if (!common.source) throw need('source', 'Quelle: fehlt');
        let body;
        if (vpi) {
          const value = Number(F.text(form, 'points').replace(',', '.'));
          const month = F.month(form, 'month');
          if (!month) throw need('month', 'Monat wie MM.JJJJ');
          if (!(value > 0)) throw need('points', 'Indexwert wie 121,7');
          body = { ...common, month, value_milli: Math.round(value * 1000), base_year: Number(F.text(form, 'base')) };
        } else {
          const cents = F.cents(form, 'per_sqm');
          if (!values.unit) throw need('unit', 'Einheit: bitte wählen');
          if (!cents) throw need('per_sqm', 'Wert je m²: fehlt');
          body = { ...common, unit: values.unit, per_sqm_cents: cents, field: F.text(form, 'field'), edition: F.text(form, 'edition') };
        }
        await PropAdjustApi.saveValue(body);
        Toast.show('Gespeichert', 'success');
      } });
  }

  return { draw, open };
})();
