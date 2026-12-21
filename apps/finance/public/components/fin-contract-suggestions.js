'use strict';
/**
 * Contract suggestions (26.12.11): contracts found in bank bookings and tax returns. Nothing is created before the person
 * approves: tick lines → "Als Vertrag anlegen" or "Verwerfen". FinContractSuggestions.render(host, { onCount(n) }) · count
 */
window.FinContractSuggestions = (() => {
  const { esc, euro, date, BASE } = Fin;
  const KINDS = { insurance: 'Versicherung', energy: 'Strom / Gas / Wärme', telecom: 'Telefon / Internet', rent: 'Miete / Wohngeld', loan: 'Kredit', subscription: 'Abo / Mitgliedschaft', service: 'Wartung / Dienstleistung', tax: 'Steuer / Abgabe', other: 'Sonstiges' };
  const EVERY = { monthly: 'monatlich', quarterly: 'vierteljährlich', half_year: 'halbjährlich', yearly: 'jährlich' };
  let page = null; let items = []; let persons = false; let hidden = 0; let host = null; let onCount = () => {};
  const count = { value: null };

  const source = (s) => s.sources.map((x) => (x.type === 'bank' ? `Bank ${x.count}×` : `Steuer${x.year ? ` ${x.year}` : ''}`)).join(' · ');
  /** "10115, Berlin, Musterstraße 3a, WE 27 – WE 27" → "Musterstraße 3a, WE 27" */
  const unitLabel = (k) => String(k).split(' – ')[0].split(', ').slice(2).join(', ') || k;
  const columns = () => [
    { key: 'partner_name', label: 'Partner', width: 185, render: (s) => `<strong>${esc(s.partner_name)}</strong>${s.notes.length ? `<div class="fin-hint fin-pay-src">${esc(s.notes.join(' · '))}</div>` : ''}`
      + `<div class="fin-hint fin-pay-src fin-sg-phone">${esc([KINDS[s.kind], EVERY[s.interval], source(s)].join(' · '))}</div>` },
    { key: 'kind', label: 'Art', width: 160, render: (s) => esc(KINDS[s.kind]), sortValue: (s) => KINDS[s.kind] },
    { key: 'amount_cents', label: 'Betrag', width: 105, align: 'right', render: (s) => `<span class="fin-num">${esc(euro(s.amount_cents))}</span><div class="fin-hint fin-pay-src fin-sg-desk">${esc(EVERY[s.interval])}</div>`, sortValue: (s) => s.amount_cents },
    { key: 'start_on', label: 'Seit', width: 125, render: (s) => `${s.start_on ? esc(date(s.start_on)) : '–'}${s.last_on ? `<div class="fin-hint fin-pay-src">zuletzt ${esc(date(s.last_on))}</div>` : ''}`, sortValue: (s) => s.start_on || '' },
    { key: 'account', label: 'Konto / Wohnung', width: 160, render: (s) => `${esc(s.account || '–')}${s.unit_key ? `<div class="fin-hint fin-pay-src">${esc(unitLabel(s.unit_key))}</div>` : ''}` },
    { key: 'sources', label: 'Quelle', width: 110, render: (s) => esc(source(s)), sortValue: (s) => source(s) },
    { key: 'confidence', label: 'Sicherheit', width: 85, align: 'right', render: (s) => `${Math.round(s.confidence * 100)} %`, sortValue: (s) => s.confidence },
  ];

  async function reload() {
    const r = await Fin.api('GET', `/contracts/suggestions${persons ? '?persons=1' : ''}`); items = r.items; hidden = r.hidden_persons;
    count.value = items.length; onCount(items.length); return paint();
  }
  function paint() {
    page.table.setRows(items); page.table.clearSelection(); page.setCount(items.length);
    const b = page.toolbarRightEl.querySelector('[data-tool="0"] span'); if (b) b.textContent = persons ? 'Personen ausblenden' : `Auch Personen${hidden ? ` (${hidden})` : ''}`;
  }

  async function run(path, keys, done) {
    try { const r = await Fin.api('POST', `/contracts/suggestions/${path}`, { keys }); done(r); await reload(); } catch (e) { Toast.error(e.message); }
  }
  const apply = (rows) => run('apply', rows.map((s) => s.key), (r) => {
    Toast.success(`${r.created.length} Vertrag${r.created.length === 1 ? '' : 'e'} angelegt${r.created.length ? `, ${r.created.reduce((n, c) => n + c.assigned, 0)} Buchungen verknüpft` : ''}`);
    r.failed.forEach((f) => Toast.error(f.error));
  });
  const dismiss = (rows) => BHModal.open({ title: 'Vorschläge verwerfen', danger: true, submitLabel: 'Verwerfen',
    body: `<p>${rows.length} Vorschl${rows.length === 1 ? 'ag' : 'äge'} verwerfen? Sie erscheinen nicht wieder.</p>`,
    onSubmit: async () => { await Fin.api('POST', '/contracts/suggestions/dismiss', { keys: rows.map((s) => s.key) }); Toast.success('Verworfen'); await reload(); } });

  async function readTax() {
    const { items: years } = await Fin.api('GET', '/tax'); let year = (years.find((y) => y.return_url) || years[0] || {}).year;
    BHModal.open({ title: 'Steuererklärung lesen', submitLabel: 'Lesen', busyLabel: 'Liest …',
      body: '<p class="fin-hint">Verträge und Versicherungen aus der Steuererklärung ergänzen die Vorschläge. Gelesen wird die Datei des Steuerjahrs oder ein Drive-Link auf eine Datei.</p>'
        + '<span class="bh-label">Steuerjahr</span><div id="fin-sg-year"></div><label class="bh-label" for="fin-sg-url">Oder Drive-Link zur Datei</label><input id="fin-sg-url" class="bh-input" type="url" autocomplete="off" placeholder="https://drive.google.com/file/d/…">',
      onOpen: (dlg) => { const pick = BHSelectCore.create(dlg.querySelector('#fin-sg-year'), { value: year, label: 'Steuerjahr', searchable: false, options: years.map((y) => ({ value: y.year, label: String(y.year), hint: y.return_url ? 'Link vorhanden' : 'kein Link' })), onChange: (v) => { year = v; pick.update({ value: v }); } }); },
      onSubmit: async (root) => {
        const url = root.querySelector('#fin-sg-url').value.trim();
        const r = await Fin.api('POST', '/contracts/suggestions/tax', url ? { url, year } : { year });
        items = r.items; hidden = r.hidden_persons; count.value = items.length; onCount(items.length); paint();
        Toast.success(r.cached ? 'Steuererklärung war schon gelesen' : `${r.count} Verträge in der Steuererklärung gefunden`);
      } });
  }

  async function render(target, o = {}) {
    host = target; onCount = o.onCount || (() => {});
    page = BHListPage.render(host, { title: 'Verträge', sub: 'Gefundene Verträge aus Banktransaktionen und Steuererklärungen. Angelegt wird erst nach Ihrer Freigabe.',
      countLabel: ['Vorschlag', 'Vorschläge'], chips: (o.views || []).map(([k, l]) => ({ key: k, label: l, href: `${BASE}/contracts${k === 'active' ? '' : `?view=${k}`}` })), chipActive: 'suggestions',
      topActions: [{ label: 'Steuererklärung lesen', onClick: () => readTax().catch((e) => Toast.error(e.message)) }],
      toolbarActions: [{ label: 'Auch Personen', onClick: () => { persons = !persons; reload().catch((e) => Toast.error(e.message)); } }],
      search: { placeholder: 'Partner, Art, Konto …' },
      table: { storageKey: 'finance-contract-suggestions', selectable: true, rowId: (s) => s.key, itemLabel: ['Vorschlag', 'Vorschläge'], emptyMessage: 'Keine Vorschläge. Alle Verträge sind angelegt oder verworfen.',
        bulkActions: [{ id: 'apply', label: 'Als Vertrag anlegen', onClick: apply }, { id: 'dismiss', label: 'Verwerfen', danger: true, onClick: dismiss }], columns: columns() } });
    page.root.classList.add('fin-sg');
    await reload();
  }

  return { render, count };
})();
