'use strict';
/** The bank accounts of the WEG (house money, reserve) at unit and WEG, and the guided change of the management. */
window.PropWeg = (() => {
  const { esc, date, euro, badge, facts, hint, iban, link, today, parseDate } = PropUI;
  const fail = (e) => Toast.show(e.message, 'error');
  const PURPOSE = { house_money: 'Hausgeld', reserve: 'Rücklage' };
  const TAKE = 'Angerufen, neue IBAN übernehmen';

  /** When and with whom the number was confirmed on the phone: the fields, and what was typed. */
  const callFields = () => `<label class="bh-field" data-field="on"><span class="bh-label bh-label-required">Bestätigt am</span><input class="bh-input" name="on" data-kind="date" value="${date(today())}" autocomplete="off"></label>
    <label class="bh-field"><span class="bh-label">Bestätigt von (Gesprächspartner)</span><input class="bh-input" name="by" autocomplete="off"></label>`;
  function call(form) {
    const on = parseDate(form.elements.on.value);
    if (!on) throw Object.assign(new Error('Datum: bitte als TT.MM.JJJJ'), { field: 'on' });
    return { phone_confirmed_on: on, phone_confirmed_by: form.elements.by.value.trim() };
  }

  function card(purpose, w, i) {
    const a = w.account;
    const s = w.suggestion;
    return `<div class="pr-part"><h4>${PURPOSE[purpose]}</h4>
      ${a ? `<a class="pr-link" href="${esc(PropUI.href('bank_account', a.number))}">${esc(a.holder)}</a><span class="pr-iban">${esc(a.iban_display)}</span>
        ${facts([['Gültig ab', `${date(a.valid_from)}${a.valid_from_estimated ? ' (geschätzt)' : ''}`], ['Gültig bis', date(a.valid_to)], ['Telefonisch bestätigt', date(a.phone_confirmed_on) || 'Noch nicht']])}
        <div class="pr-actions"><button type="button" class="bh-btn" data-copy="${esc(a.iban)}">IBAN kopieren</button></div>` : ''}
      ${w.notices.filter((n) => !(s && n.code === 'iban_differs')).map((n) => hint(n.text, n.severity)).join('')}${w.message ? hint(w.message) : ''}
      ${s ? `<div class="pr-suggest"><strong>Vorschlag aus den Buchungen</strong><span class="pr-iban">${esc(iban(s.iban))}</span>${hint(s.warning, 'warning')}<span class="pr-muted">${esc(`${s.holder || 'ohne Namen'}, seit ${date(s.valid_from)} · ${s.source_note}`)}</span>
        <div class="pr-actions"><button type="button" class="bh-btn" data-take="${i}">${TAKE}</button></div></div>` : ''}</div>`;
  }

  function take(s, reload) {
    BHModal.open({ title: 'Neue IBAN übernehmen', submitLabel: TAKE,
      body: `<p>${esc(`${iban(s.iban)} als Konto für ${PURPOSE[s.weg_purpose]} ab ${date(s.valid_from)}. Das bisherige Konto endet am Vortag.`)}</p>${hint(s.warning, 'warning')}${callFields()}`,
      onSubmit: async (form) => {
        await PropApi.managementChange(s.weg_property, { from: s.valid_from, iban: s.iban, holder: s.holder || undefined, source_note: s.source_note, valid_from_estimated: true, purpose: s.weg_purpose, ...call(form) });
        Toast.show('Konto angelegt', 'success'); await reload();
      } });
  }

  /** Fills the block of a unit; asking the bookings may take a while, so it comes after the page. */
  async function fill(host, reload, alive) {
    const unit = host.dataset.weg;
    host.innerHTML = '<h3>WEG-Konto</h3><p class="pr-muted">Lädt …</p>';
    try {
      const found = await Promise.all([PropApi.wegAccount(unit, { purpose: 'house_money', suggest: 1 }), PropApi.wegAccount(unit, { purpose: 'reserve' })]);
      if (!alive()) return;
      const shown = [['house_money', found[0]], ...(found[1].account ? [['reserve', found[1]]] : [])];
      host.innerHTML = `<h3>WEG-Konto</h3>${shown.map(([p, w], i) => card(p, w, i)).join('')}`;
      host.onclick = (e) => {
        const b = e.target.closest('button');
        if (b?.dataset.copy) PropUI.copy(b.dataset.copy, 'IBAN kopiert');
        else if (b?.dataset.take) take(shown[b.dataset.take][1].suggestion, reload);
      };
    } catch (e) { if (alive()) host.innerHTML = `<h3>WEG-Konto</h3>${hint(e.message, 'blocking')}`; }
  }

  /** The WEG got a new account: the old one ends the day before. */
  function successor(account, reload) {
    const text = (name, label, more = '') => `<label class="bh-field" data-field="${name}"><span class="bh-label">${label}</span><input class="bh-input" name="${name}" autocomplete="off" ${more}></label>`;
    BHModal.open({ title: 'Neues Konto ab …', submitLabel: 'Anlegen',
      body: `<p>${esc(`Das Konto ${account.iban} endet am Tag davor.`)}</p>${text('from', 'Gültig ab', 'data-kind="date"')}${text('iban', 'Neue IBAN', 'data-kind="iban"')}${text('holder', 'Kontoinhaber', `value="${esc(account.holder)}"`)}${text('bank_name', 'Institut')}`,
      onSubmit: async (form) => {
        const from = parseDate(form.elements.from.value);
        const number = form.elements.iban.value.replace(/\s+/g, '');
        if (!from) throw Object.assign(new Error('Gültig ab: bitte als TT.MM.JJJJ'), { field: 'from' });
        if (!number) throw Object.assign(new Error('Neue IBAN eintragen'), { field: 'iban' });
        const body = { from, iban: number, holder: form.elements.holder.value.trim(), bank_name: form.elements.bank_name.value.trim(), purpose: account.weg_purpose || 'house_money' };
        await PropApi.managementChange(account.weg_property, Object.fromEntries(Object.entries(body).filter(([, x]) => x)));
        Toast.show('Konto angelegt', 'success'); await reload();
      } });
  }

  function confirmPhone(account, reload) {
    BHModal.open({ title: 'Telefonisch bestätigt', submitLabel: 'Speichern',
      body: `<p>${esc(`Die IBAN ${account.iban} unter einer bekannten Nummer bestätigen lassen, nicht unter der aus dem Schreiben.`)}</p>${callFields()}`,
      onSubmit: async (form) => {
        await PropApi.update('bank_account', account.number, { ...call(form), version: account.version });
        Toast.show('Gespeichert', 'success'); await reload();
      } });
  }

  /** What the change ends and begins, as the server answers it for the same input. */
  function preview(p) {
    const list = (items) => `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    return `<p><strong>${esc(`Das endet am ${date(p.end_on)}`)}</strong></p>${p.ends.length ? list(p.ends) : '<p>Nichts.</p>'}<p><strong>${esc(`Das beginnt am ${date(p.from)}`)}</strong></p>${list(p.starts)}
      <p class="pr-muted">Die alten Einträge bleiben im Verlauf. Am Hausgeldvertrag gilt das neue Konto ab diesem Tag.</p>`;
  }

  async function change(d, reload) {
    const picked = { manager_ref: '', manager_label: '' };
    const manager = { type: 'contact', label: 'Neue Verwaltung' };
    const text = (name, label, more = '') => `<label class="bh-field" data-field="${name}"><span class="bh-label">${label}</span><input class="bh-input" name="${name}" autocomplete="off" ${more}></label>`;
    let purpose = 'house_money';
    BHModal.open({ title: 'Verwaltungswechsel', submitLabel: 'Vorschau',
      body: `${text('from', 'Ab wann', 'data-kind="date"')}${PropFields.html('manager_ref', manager)}${text('iban', 'Neue IBAN des WEG-Kontos (falls sie wechselt)', 'data-kind="iban"')}
        ${text('holder', 'Kontoinhaber')}${text('bank_name', 'Institut')}<div class="bh-field" data-field="purpose"><span class="bh-label">Zweck des Kontos</span><div data-purpose></div></div>`,
      onOpen: (dialog) => {
        PropFields.mount(dialog, 'manager_ref', manager, null, picked);
        const select = BHSelectCore.create(dialog.querySelector('[data-purpose]'), { value: purpose, label: 'Zweck des Kontos', options: Object.entries(PURPOSE).map(([value, label]) => ({ value, label })),
          onChange: (v) => { purpose = v; select.update({ value: v }); } });
      },
      onSubmit: async (form) => {
        const from = parseDate(form.elements.from.value);
        if (!from) throw Object.assign(new Error('Ab wann: bitte als TT.MM.JJJJ'), { field: 'from' });
        const v = { from, purpose, manager_ref: picked.manager_ref, manager_label: picked.manager_ref ? picked.manager_label : '', iban: form.elements.iban.value.replace(/\s+/g, ''), holder: form.elements.holder.value.trim(), bank_name: form.elements.bank_name.value.trim() };
        if (!v.manager_ref && !v.iban) throw new Error('Neue Verwaltung wählen oder eine neue IBAN eintragen.');
        const sent = Object.fromEntries(Object.entries(v).filter(([, x]) => x));
        const found = await PropApi.managementChange(d.property.number, { ...sent, preview: true }).catch((e) => { e.field = e.data?.field; throw e; });
        return { next: { title: 'Verwaltungswechsel prüfen', submitLabel: 'Wechsel ausführen', body: preview(found),
          onSubmit: async () => {
            await PropApi.managementChange(d.property.number, sent);
            Toast.show('Wechsel erfasst', 'success'); await reload();
          } } };
      } });
  }

  return { fill, take, confirmPhone, successor, change };
})();
