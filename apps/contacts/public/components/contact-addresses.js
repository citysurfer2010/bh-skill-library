'use strict';
/**
 * Addresses in the contact panel (22.12.2026): the current one on top, "Neue Anschrift" always visible, former ones with their
 * period below. Correct, end and remove in a dialog. ContactAddresses.mount(host, contact, meta, onChange(next))
 */
window.ContactAddresses = (() => {
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const german = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
  const berlinDay = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date(Date.now() + offset * 86400000));
  /** TT.MM.JJJJ (also with , / - or as TTMMJJJJ) → JJJJ-MM-TT; empty stays empty, the server checks that the day exists. */
  function iso(text, label, field) {
    const v = text.trim(); if (!v) return '';
    const m = v.match(/^(\d{1,2})[.,/-](\d{1,2})[.,/-](\d{4})$/) || v.match(/^(\d{2})(\d{2})(\d{4})$/);
    if (!m) throw Object.assign(new Error(`${label} bitte als TT.MM.JJJJ`), { field });
    return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  const period = (a) => (a.valid_from && a.valid_to ? `${german(a.valid_from)} – ${german(a.valid_to)}`
    : a.valid_from ? `${a.status === 'future' ? 'ab' : 'seit'} ${german(a.valid_from)}` : a.valid_to ? `bis ${german(a.valid_to)}` : '');
  const lines = (a) => [a.addition, a.street, `${a.zip} ${a.city}`.trim(), a.country === 'Deutschland' ? '' : a.country].filter(Boolean).map(esc).join('<br>');
  /** name is the API key, so an error can point at its field; attrs: further attributes of the input */
  const input = (id, label, value, wide, attrs = '') => `<div class="ct-field${wide ? ' ct-wide' : ''}"><label class="bh-label" for="ca-${id}">${label}</label>
    <input id="ca-${id}" name="${{ from: 'valid_from', to: 'valid_to' }[id] || id}" class="bh-input" value="${esc(value)}" autocomplete="off"${attrs}></div>`;
  const DATE = ' placeholder="TT.MM.JJJJ" inputmode="decimal"';

  function card(a, label) {
    const button = (act, text) => `<button type="button" class="bh-btn bh-btn-sm" data-act="${act}" data-id="${a.id}" aria-label="${esc(`${label} ${text.toLowerCase()}: ${a.street || a.city}`)}">${text}</button>`;
    return `<li class="ct-address" data-status="${a.status}"><p class="ct-address-head"><strong>${esc(label)}</strong> <span class="ct-muted">${period(a)}</span></p>
      <p class="ct-address-lines">${lines(a)}</p>${a.note ? `<p class="ct-muted">${esc(a.note)}</p>` : ''}
      <div class="ct-address-actions">${button('correct', 'Korrigieren')}${a.status === 'current' ? button('end', 'Beenden') : ''}${button('remove', 'Entfernen')}</div></li>`;
  }

  function html(c, kinds) {
    const label = (k) => (k === 'main' && c.type === 'company' ? 'Hauptanschrift' : kinds[k]);
    const cards = (list) => (list.length ? `<ul class="ct-address-list">${list.map((a) => card(a, label(a.kind))).join('')}</ul>` : '');
    const now = Object.keys(kinds).map((k) => {
      const of = c.addresses.filter((a) => a.kind === k);
      const live = of.filter((a) => a.status !== 'past').reverse();
      if (live.some((a) => a.status === 'current')) return cards(live);
      const missing = of.length ? `<p class="ct-address-missing"><strong>${esc(label(k))}:</strong> Neue Anschrift nicht bekannt</p>`
        : k === 'main' ? '<p class="ct-muted">Noch keine Anschrift.</p>' : '';
      return missing + cards(live);
    }).join('');
    const past = c.addresses.filter((a) => a.status === 'past').sort((a, b) => b.valid_to.localeCompare(a.valid_to));
    return `<div class="ct-address-title"><h3 class="ct-group-title">Anschrift</h3>
      <button type="button" class="bh-btn bh-btn-primary bh-btn-sm ct-address-new" data-act="new">Neue Anschrift</button></div>${now}
      ${past.length ? `<h3 class="ct-group-title">Frühere Anschriften</h3>${cards(past)}` : ''}`;
  }

  const value = (form, id) => form.querySelector(`#ca-${id}`).value;
  const textsOf = (form) => Object.fromEntries(['addition', 'street', 'zip', 'city', 'country', 'note'].map((k) => [k, value(form, k)]));
  const fields = (a, streetAttrs = '') => `<div class="ct-grid">${input('addition', 'Zusatz (c/o)', a.addition, true)}${input('street', 'Straße und Hausnummer', a.street, true, streetAttrs)}
    ${input('zip', 'PLZ', a.zip)}${input('city', 'Ort', a.city)}${input('country', 'Land', a.country)}`;

  /** Asked when the start of the address until now is unknown and the new one is backdated. */
  const choice = `<fieldset class="ct-choice"><legend>Die bisherige Anschrift hat keinen bekannten Beginn. Was trägst du ein?</legend>
    <label><input type="radio" name="entry" value="move" checked autofocus><span>Umzug: die bisherige endet am Vortag</span></label>
    <label><input type="radio" name="entry" value="former"><span>Frühere Anschrift nachtragen: die bisherige beginnt danach</span></label></fieldset>
    <div data-for="former" hidden>${input('to', 'Gültig bis', '', false, DATE)}</div>`;

  /** v: what the fields hold; ask: the same dialog again with the question on top, everything typed kept. */
  function newDialog(c, kinds, finish, v, ask = false) {
    const options = Object.entries(kinds).map(([value, l]) => ({ value, label: value === 'main' && c.type === 'company' ? 'Hauptanschrift' : l }));
    return { title: 'Neue Anschrift', submitLabel: 'Speichern',
      body: `${ask ? choice : ''}<div class="ct-field"><span class="bh-label">Art</span><div data-bh-select data-label="Art" data-value="${esc(v.kind)}" id="ca-kind" data-options="${esc(JSON.stringify(options))}"></div></div>
        ${fields(v, ask ? '' : ' autofocus')}${input('from', 'Gültig ab', v.from, false, DATE)}${input('note', 'Notiz', v.note, true)}</div>
        <p class="ct-muted">Die bisherige Anschrift dieser Art bleibt erhalten.</p>`,
      onOpen: (root) => {
        BHSelectCore.mountAll(root);
        root.querySelectorAll('[name=entry]').forEach((r) => r.addEventListener('change', () => { root.querySelector('[data-for=former]').hidden = r.value !== 'former'; }));
      },
      onSubmit: async (form) => {
        const typed = { ...textsOf(form), kind: form.querySelector('#ca-kind').value || 'main', from: value(form, 'from') };
        const entry = form.querySelector('[name=entry]:checked')?.value;
        const { from, ...body } = typed;
        try {
          await finish(ContactsApi.addAddress(c.number, { ...body, valid_from: iso(from, 'Gültig ab', 'valid_from'), entry,
            valid_to: entry === 'former' ? iso(value(form, 'to'), 'Gültig bis', 'valid_to') : undefined }), 'Neue Anschrift gespeichert');
        } catch (e) {
          if (e.data?.reason !== 'unknown_start') throw e;
          return { next: newDialog(c, kinds, finish, typed, true) };
        }
        return undefined;
      } };
  }

  function dialog(act, c, a, kinds, done) {
    const finish = async (request, message) => { const next = await request; Toast.success(message); done(next); };
    if (act === 'new') return BHModal.open(newDialog(c, kinds, finish, { kind: 'main', country: 'Deutschland', from: german(berlinDay()) }));
    if (act === 'correct') {
      return BHModal.open({ title: 'Anschrift korrigieren', submitLabel: 'Speichern',
        body: `<p class="ct-muted">Für Tippfehler: ändert diesen Eintrag, ohne Verlauf. Bei einem Umzug „Neue Anschrift“ wählen.</p>
          ${fields(a)}${input('from', 'Gültig ab', german(a.valid_from), false, DATE)}${input('to', 'Gültig bis', german(a.valid_to), false, DATE)}${input('note', 'Notiz', a.note, true)}</div>`,
        onSubmit: (form) => finish(ContactsApi.correctAddress(c.number, a.id, { ...textsOf(form), valid_from: iso(value(form, 'from'), 'Gültig ab', 'valid_from'), valid_to: iso(value(form, 'to'), 'Gültig bis', 'valid_to') }), 'Anschrift korrigiert') });
    }
    if (act === 'end') {
      const suggested = [berlinDay(-1), a.valid_from || ''].sort().pop(); // never before the start
      return BHModal.open({ title: 'Anschrift beenden', submitLabel: 'Beenden',
        body: `<p>Für einen Auszug, wenn die neue Anschrift noch nicht bekannt ist.</p><p class="ct-muted">${lines(a)}</p>
          ${input('to', 'Letzter gültiger Tag', german(suggested), true, DATE)}`,
        onSubmit: (form) => finish(ContactsApi.endAddress(c.number, a.id, { valid_to: iso(value(form, 'to'), 'Letzter gültiger Tag', 'valid_to') }), 'Anschrift beendet') });
    }
    return BHModal.open({ title: 'Anschrift entfernen?', submitLabel: 'Entfernen', danger: true,
      body: `<p class="ct-muted">${lines(a)}</p><p>Nur für falsch angelegte Einträge. Er wird gelöscht, die Anschrift davor gilt wieder.</p>`,
      onSubmit: () => finish(ContactsApi.removeAddress(c.number, a.id), 'Anschrift entfernt') });
  }

  function mount(host, c, meta, onChange) {
    host.innerHTML = html(c, meta.addressKinds);
    host.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => dialog(b.dataset.act, c, c.addresses.find((a) => a.id === Number(b.dataset.id)), meta.addressKinds, onChange)));
  }

  return { mount };
})();
