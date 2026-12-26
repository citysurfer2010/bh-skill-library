'use strict';
/** The rules of a town under „Werte und Regeln“: list rows, the dialog to enter or change one with its history, archiving. */
window.PropAdjustRules = (() => {
  const LABELS = { cap: 'Kappungsgrenze in drei Jahren', rent_brake: 'Mietpreisbremse', rent_table: 'Mietspiegel' };
  const FIELDS = { rule: 'Art', place: 'Ort', value: 'Wert', valid_from: 'Gilt ab', valid_to: 'Gilt bis', source: 'Fundstelle', checked_on: 'Geprüft am', uncertain: 'Nicht sicher belegt', qualified: 'Qualifiziert' };
  const url = (query) => `${PropAdjustUI.BASE}/values?${new URLSearchParams(query)}`;
  const shown = (key, value) => (key === 'cap' ? `${value} %` : key === 'rent_brake' ? (value ? 'Gilt' : 'Gilt nicht') : value);

  function item(r) {
    const { esc, date, badge, today } = PropUI;
    const title = `${r.place}, ${LABELS[r.key]}`;
    const facts = [r.source, r.key === 'rent_table' && (r.qualified ? 'qualifiziert' : 'nicht qualifiziert'), r.from && `ab ${date(r.from)}`, r.to && `bis ${date(r.to)}`, `geprüft am ${date(r.checked_on)}`];
    const state = r.to && r.to < today() ? badge('Abgelaufen', 'bad') : r.uncertain ? badge('Bitte prüfen', 'warn') : '';
    return `<li class="ad-item"><span><strong>${esc(`${title}: ${shown(r.key, r.value)}`)}</strong><span class="pr-muted">${esc(facts.filter(Boolean).join(' · '))}</span></span>${state}${PropAdjustUI.pencil(url({ modal: 'rule', ref: r.id }), `${title} bearbeiten`)}</li>`;
  }

  /** One line of the history: stored values in the words of the form. */
  function entry(e, key) {
    const { date } = PropUI;
    const word = (v) => {
      if (e.field === 'value') return shown(key, JSON.parse(v));
      if (e.field === 'rule') return LABELS[v] || v;
      if (['uncertain', 'qualified'].includes(e.field)) return v === '1' ? 'Ja' : 'Nein';
      return /^\d{4}-\d{2}-\d{2}$/.test(v) ? date(v) : v || 'leer';
    };
    const what = e.kind === 'create' ? 'Angelegt' : `${FIELDS[e.field] || e.field}: ${word(e.old_value)} → ${word(e.new_value)}`;
    return `${date(e.at.slice(0, 10))} · ${e.actor_name} · ${what}`;
  }

  // after saving, closing the dialog leads back to where it was opened: the values, or the calculation that was blocked
  function archive(old, onOpen) {
    const { esc } = PropUI;
    return BHModal.open({ title: 'Regel archivieren', submitLabel: 'Archivieren', danger: true, onOpen,
      body: `<p>${esc(`${old.place}, ${LABELS[old.key]}: ${shown(old.key, old.value)}`)}</p><p>Ohne Nachfolger werden neue Vorschläge gesperrt, die diese Regel brauchen. Der Verlauf bleibt gespeichert.</p>`,
      onSubmit: async () => {
        await PropAdjustApi.saveValue({ kind: 'place_rule', id: old.id, version: old.version, archive: true });
        Toast.show('Archiviert', 'success');
      } });
  }

  /** name: 'rule' (new without ref, place prefilled) or 'rule-archive'. */
  function open(name, { ref, place }, rows, { onOpen }) {
    const F = PropLedgerFields; const { date, today, esc } = PropUI;
    const old = ref ? rows.find((r) => String(r.id) === ref) : null;
    if (ref && !old) return null;
    if (name === 'rule-archive') return old ? archive(old, onOpen) : null;
    const values = { rule: old?.key || '', cap: old?.key === 'cap' ? String(old.value) : '', brake: old?.key === 'rent_brake' ? String(old.value) : '',
      qualified: old?.key === 'rent_table' ? String(old.qualified) : '', uncertain: String(!!old?.uncertain) };
    const need = (field, message) => Object.assign(new Error(message), { field });
    const pick = (...list) => [{ value: '', label: 'Bitte wählen' }, ...list.map(([value, label]) => ({ value, label }))];
    const yesNo = pick(['true', 'Ja'], ['false', 'Nein']);
    const body = `${F.input('place', 'Ort', { value: old?.place || place || '' })}${F.select('rule', 'Art der Regel')}
      ${F.select('cap', 'Grenze in drei Jahren', 'cap')}${F.select('brake', 'Mietpreisbremse', 'rent_brake')}
      ${F.input('edition', 'Name und Ausgabe des Mietspiegels', { value: old?.key === 'rent_table' ? old.value : '', types: 'rent_table' })}${F.select('qualified', 'Qualifizierter Mietspiegel', 'rent_table')}
      ${F.input('valid_from', 'Gilt ab (optional)', { value: date(old?.from) || '', hint: 'TT.MM.JJJJ' })}${F.input('valid_to', 'Gilt bis (optional)', { value: date(old?.to) || '', hint: 'TT.MM.JJJJ' })}
      ${F.input('source', 'Fundstelle', { value: old?.source || '' })}${F.input('checked_on', 'Geprüft am', { value: date(old?.checked_on || today()), hint: 'TT.MM.JJJJ' })}${F.select('uncertain', 'Belegt')}
      <p class="pr-muted">Die Regel gilt sofort für alle neuen Berechnungen an diesem Ort.</p>
      ${old ? `<details class="ad-fold"><summary>Verlauf</summary><ul class="ad-lines">${old.history.map((e) => `<li>${esc(entry(e, old.key))}</li>`).join('')}</ul></details>
      <p><a class="bh-btn" href="${esc(url({ modal: 'rule-archive', ref: old.id }))}">Archivieren</a></p>` : ''}`;
    return BHModal.open({ title: old ? 'Regel ändern' : 'Neue Regel', submitLabel: 'Speichern', body,
      onOpen: (dialog) => {
        onOpen(dialog);
        const only = () => dialog.querySelectorAll('[data-for]').forEach((n) => { n.hidden = n.dataset.for !== values.rule; });
        F.selects(dialog, values, { rule: { label: 'Art der Regel', options: pick(...Object.entries(LABELS)) }, cap: { label: 'Grenze in drei Jahren', options: pick(['20', '20 %'], ['15', '15 % (abgesenkt)']) },
          brake: { label: 'Mietpreisbremse', options: pick(['true', 'Gilt'], ['false', 'Gilt nicht']) }, qualified: { label: 'Qualifizierter Mietspiegel', options: yesNo },
          uncertain: { label: 'Belegt', options: [{ value: 'false', label: 'Sicher belegt' }, { value: 'true', label: 'Nicht sicher, bitte prüfen' }] } }, only);
        only();
      },
      onSubmit: async (form) => {
        const rule = values.rule;
        const body_ = { kind: 'place_rule', rule, place: F.text(form, 'place'), source: F.text(form, 'source'), uncertain: values.uncertain === 'true',
          valid_from: F.day(form, 'valid_from') || '', valid_to: F.day(form, 'valid_to') || '', checked_on: F.day(form, 'checked_on') || '' };
        if (!body_.place) throw need('place', 'Ort: fehlt');
        if (!rule) throw need('rule', 'Art der Regel: bitte wählen');
        if (rule === 'cap') { if (!values.cap) throw need('cap', 'Grenze: bitte wählen'); body_.value = Number(values.cap); }
        if (rule === 'rent_brake') { if (!values.brake) throw need('brake', 'Bitte wählen'); body_.value = values.brake === 'true'; }
        if (rule === 'rent_table') {
          body_.value = F.text(form, 'edition');
          if (!body_.value) throw need('edition', 'Name und Ausgabe: fehlt');
          if (!values.qualified) throw need('qualified', 'Bitte wählen');
          body_.qualified = values.qualified === 'true';
        }
        if (!body_.source) throw need('source', 'Fundstelle: fehlt');
        if (!body_.checked_on) throw need('checked_on', 'Geprüft am: fehlt');
        await PropAdjustApi.saveValue({ ...body_, ...(old ? { id: old.id, version: old.version } : {}) });
        Toast.show('Gespeichert', 'success');
      } });
  }

  return { item, open };
})();
