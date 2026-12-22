'use strict';
/** Settings: the amount from which proof of receipt is preselected, the kind of registered letter, the sender on the proof. */
window.DispatchSettings = {
  async render(host) {
    const { esc } = DispatchUI;
    const s = await DispatchApi.settings();
    host.innerHTML = `<header class="app-topbar"><div><h1>Einstellungen</h1></div></header><form class="app-content vs-form" novalidate>
      <label class="bh-field"><span class="bh-label">Nachzahlung über diesem Betrag: Post mit Einschreiben vorauswählen (in €)</span><input class="bh-input" name="threshold" inputmode="decimal" value="${esc((s.threshold_cents / 100).toFixed(2).replace('.', ','))}"></label>
      <div class="bh-field"><span class="bh-label">Standard-Einschreiben</span><div data-registered></div></div>
      <label class="bh-field"><span class="bh-label">Absender (steht auf dem Versandnachweis)</span><input class="bh-input" name="sender" value="${esc(s.sender)}"></label>
      <div><button type="submit" class="bh-btn bh-btn-primary">Speichern</button></div></form>`;
    let registered = s.registered;
    BHSelectCore.create(host.querySelector('[data-registered]'), { value: registered, label: 'Standard-Einschreiben', searchable: false,
      options: [{ value: 'einwurf', label: 'Einwurf-Einschreiben' }, { value: 'einschreiben', label: 'Einschreiben mit Übergabe' }, { value: 'none', label: 'Ohne Einschreiben' }], onChange: (v) => { registered = v; } });
    host.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const euros = Number(e.target.threshold.value.trim().replace(/\./g, '').replace(',', '.'));
      if (!Number.isFinite(euros) || euros < 0) { Toast.show('Bitte einen Betrag angeben', 'error'); return; }
      try { await DispatchApi.saveSettings({ threshold_cents: Math.round(euros * 100), registered, sender: e.target.sender.value }); Toast.show('Gespeichert', 'success'); } catch (x) { Toast.show(x.message, 'error'); }
    });
  },
};
