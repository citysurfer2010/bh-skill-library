'use strict';
/**
 * The entry form in the side panel. No form element and no autofill: the browser's or a password manager's own
 * logins must neither be filled in here nor be offered for saving.
 *   PortalForm.html(entry|null) · PortalForm.bind(root, entry|null, { units, onSaved, onDelete })
 */
window.PortalForm = (() => {
  const esc = (v) => AppShell.esc(v);
  const NOFILL = 'autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore="true"';

  const field = (key, label, value, extra = '', required = false) => `<div class="bh-field"><label class="bh-label${required ? ' bh-label-required' : ''}" for="kf-${key}">${label}</label>
    <input class="bh-input" id="kf-${key}" name="kf-${key}" type="text" value="${esc(value)}" ${NOFILL} ${extra}></div>`;

  function html(e) {
    const v = e || {};
    return `<div class="keys-form">
      ${field('name', 'Name', v.name || '', 'maxlength="100" placeholder="z. B. Hausverwaltung Beispiel"', true)}
      ${field('url', 'Adresse', v.url || '', 'maxlength="2000" inputmode="url" placeholder="https://portal.beispiel.de"', true)}
      <div class="bh-field"><label class="bh-label" for="kf-origins">Weitere Adressen</label>
        <textarea class="bh-input keys-origins" id="kf-origins" ${NOFILL} placeholder="https://login.beispiel.de">${esc((v.origins || []).join('\n'))}</textarea>
        <div class="bh-help">Nur wenn sich das Portal über eine andere Adresse anmeldet. Eine je Zeile.</div></div>
      ${field('username', 'Benutzername', v.username || '', 'maxlength="200"', true)}
      <div class="bh-field"><label class="bh-label${e ? '' : ' bh-label-required'}" for="kf-password">${e ? 'Neues Passwort' : 'Passwort'}</label>
        <input class="bh-input" id="kf-password" name="kf-password" type="password" maxlength="500" ${NOFILL.replace('autocomplete="off"', 'autocomplete="new-password"')}>
        ${e ? '<div class="bh-help">Leer lassen, um es nicht zu ändern.</div>' : ''}</div>
      <div class="bh-field"><span class="bh-label">Wohnungen</span><div data-unit-chips class="keys-chips"></div><div data-unit-select></div><div class="bh-help" data-unit-help hidden></div></div>
      ${field('provider', 'Verwalter/Anbieter', v.provider || '', 'maxlength="100"')}
      <div class="keys-row">
        <div class="bh-field"><label class="bh-label" for="kf-from">Zeitraum von</label><input class="bh-input" id="kf-from" type="date" value="${esc(v.valid_from || '')}"></div>
        <div class="bh-field"><label class="bh-label" for="kf-to">bis</label><input class="bh-input" id="kf-to" type="date" value="${esc(v.valid_to || '')}"></div>
      </div>
      <div class="bh-field"><label class="bh-label" for="kf-note">Notiz</label>
        ${v.has_note ? '<button type="button" class="bh-btn bh-btn-sm keys-note-load" data-note-load>Gespeicherte Notiz anzeigen und bearbeiten</button>' : ''}
        <textarea class="bh-input keys-note" id="kf-note" maxlength="5000" ${NOFILL}${v.has_note ? ' placeholder="Gespeichert. Neuer Text ersetzt sie."' : ''}></textarea></div>
      <label class="keys-switch"><input type="checkbox" id="kf-auto" role="switch"${v.auto ? ' checked' : ''}${v.bank ? ' disabled' : ''}><span><strong>Darf automatisch genutzt werden</strong>
        <small>Die Plattform darf sich mit diesem Zugang selbst anmelden.</small></span></label>
      <label class="keys-switch"><input type="checkbox" id="kf-bank" role="switch"${v.bank ? ' checked' : ''}${v.bank_forced ? ' disabled' : ''}><span><strong>Bank (nur ansehen)</strong>
        <small>Du bestätigst jede Anmeldung in deiner Banking-App. Nur ansehen, keine Aufträge.${v.bank_forced ? ' Für diese Adresse fest eingeschaltet.' : ''}</small></span></label>
      <p class="keys-error" data-form-error role="alert" hidden></p>
      <div class="keys-actions"><button type="button" class="bh-btn bh-btn-primary" data-save>Speichern</button>
        ${e ? '<button type="button" class="bh-btn bh-btn-danger" data-delete>Löschen</button>' : ''}</div>
      <div class="keys-confirm" data-confirm hidden><span>Zugang samt Passwort löschen?</span>
        <button type="button" class="bh-btn bh-btn-danger bh-btn-sm" data-delete-yes>Ja, löschen</button><button type="button" class="bh-btn bh-btn-sm" data-delete-no>Abbrechen</button></div>
    </div>`;
  }

  function unitPicker(root, chosen, list) {
    const chips = root.querySelector('[data-unit-chips]'); const host = root.querySelector('[data-unit-select]'); const help = root.querySelector('[data-unit-help]');
    const all = new Map([...chosen, ...list.items].map((u) => [u.unit_key, u.label]));
    const keys = new Set(chosen.map((u) => u.unit_key));
    let select = null;
    function draw() {
      chips.innerHTML = [...keys].map((k) => `<span class="keys-chip">${esc(all.get(k))}<button type="button" data-unit="${esc(k)}" aria-label="${esc(all.get(k))} entfernen">×</button></span>`).join('');
      const options = list.items.filter((u) => !keys.has(u.unit_key)).map((u) => ({ value: u.unit_key, label: u.label }));
      if (select) select.update({ options, value: '' });
    }
    chips.addEventListener('click', (e) => { const b = e.target.closest('[data-unit]'); if (b) { keys.delete(b.dataset.unit); draw(); } });
    if (!list.available) { help.hidden = false; help.textContent = 'Die Wohnungsliste der Finanzen ist gerade nicht verfügbar.'; } else {
      select = BHSelectCore.create(host, { value: '', options: [], placeholder: 'Wohnung hinzufügen', label: 'Wohnung hinzufügen', onChange: (k) => { keys.add(k); draw(); } });
    }
    draw();
    return () => [...keys];
  }

  function bind(root, entry, { units, onSaved, onDelete }) {
    const $ = (s) => root.querySelector(s);
    const units_ = unitPicker(root, (entry && entry.units) || [], units);
    const note = $('#kf-note'); let noteLoaded = false;
    const load = $('[data-note-load]');
    if (load) load.addEventListener('click', async () => {
      try { note.value = (await KeysApi.reveal(entry.id, 'note', false)).value; noteLoaded = true; load.hidden = true; note.placeholder = ''; note.focus(); } catch (e) { Toast.error(e.message); }
    });
    // A bank is not used automatically: each sign-in is released on its own.
    const auto = $('#kf-auto'); const bank = $('#kf-bank');
    bank.addEventListener('change', () => { auto.disabled = bank.checked; if (bank.checked) auto.checked = false; });
    const error = $('[data-form-error]');
    const save = $('[data-save]');
    async function submit() {
      const body = {
        name: $('#kf-name').value, url: $('#kf-url').value, username: $('#kf-username').value, password: $('#kf-password').value,
        origins: $('#kf-origins').value.split(/\s+/).filter(Boolean),
        provider: $('#kf-provider').value, valid_from: $('#kf-from').value, valid_to: $('#kf-to').value, auto: auto.checked, bank: entry?.bank_forced ? undefined : bank.checked, units: units_(),
      };
      // An untouched, never loaded note stays as it is.
      if (noteLoaded || note.value || !entry) body.note = note.value;
      save.disabled = true; error.hidden = true;
      try {
        const saved = entry ? await KeysApi.update(entry.id, body) : await KeysApi.create(body);
        $('#kf-password').value = ''; note.value = '';
        Toast.success('Gespeichert');
        onSaved(saved);
      } catch (e) { error.textContent = e.message; error.hidden = false; save.disabled = false; }
    }
    save.addEventListener('click', submit);
    root.querySelector('.keys-form').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input.bh-input')) { e.preventDefault(); submit(); } });
    if (!entry) return;
    const confirmRow = $('[data-confirm]');
    $('[data-delete]').addEventListener('click', () => { confirmRow.hidden = false; $('[data-delete-no]').focus(); });
    $('[data-delete-no]').addEventListener('click', () => { confirmRow.hidden = true; });
    $('[data-delete-yes]').addEventListener('click', async () => {
      try { await KeysApi.remove(entry.id); Toast.success('Gelöscht'); onDelete(); } catch (e) { Toast.error(e.message); }
    });
  }

  return { html, bind };
})();
