'use strict';
/**
 * Invoices of a kind with their claims (21.12.2026), e.g. Krankenkasse: what still has to go to PKV and Beihilfe,
 * what waits for money, what is done. Below: the people with their shares (gives expected refund and own part).
 * Address: /finance/payments/kind/<kind>[/<id>]?view=todo|waiting|done|all
 */
window.FinClaims = (() => {
  const { esc, euro, date, BASE } = Fin;
  const VIEWS = [['todo', 'Einzureichen'], ['waiting', 'Erstattung offen'], ['done', 'Erledigt'], ['all', 'Alle']];
  let host = null; let data = null; let kind = 'medical'; let view = 'todo';
  const href = (v = view, id = null) => `${BASE}/payments/kind/${kind}${id ? `/${id}` : ''}${v === 'todo' ? '' : `?view=${v}`}`;

  function columns() {
    const k = data.kindInfo;
    return [
      { key: 'payee', label: 'Rechnung', html: (x) => `<strong>${esc(x.payee || 'Rechnung')}</strong>${x.invoice_on ? `<div class="fin-hint fin-pay-src">${esc(date(x.invoice_on))}</div>` : ''}<div class="fin-hint fin-pay-src fin-claim-phone">${esc([x.person, x.amount_cents ? euro(x.amount_cents) : '', x.own_cents != null ? `Eigenanteil ${euro(x.own_cents)}` : ''].filter(Boolean).join(' · '))}</div>` },
      { key: 'person', label: k.person_label, html: (x) => (x.person ? `${esc(x.person)}${x.person_known ? '' : '<div class="fin-hint fin-pay-src">ohne Anteile</div>'}` : '–') },
      { key: 'amount_cents', label: 'Betrag', align: 'right', html: (x) => (x.amount_cents ? `<span class="fin-num">${esc(euro(x.amount_cents))}</span>` : '–') },
      ...k.targets.map((t) => ({ key: t.code, label: t.label, sortValue: (x) => x.items.find((c) => c.target === t.code)?.status || '', html: (x) => {
        const c = x.items.find((i) => i.target === t.code); if (!c) return '–';
        return `<span class="fin-claim-state is-${esc(c.status)}">${esc(FinClaimBlock.statusText(c))}</span>`;
      } })),
      { key: 'own_cents', label: 'Eigenanteil', align: 'right', html: (x) => (x.own_cents != null ? `<span class="fin-num">${esc(euro(x.own_cents))}</span>${x.final ? '' : '<div class="fin-hint fin-pay-src">voraussichtlich</div>'}` : '–') },
    ];
  }

  function peopleHtml(people) {
    const targets = data.kindInfo.targets;
    const row = (p) => `<li class="fin-person"><div><strong>${esc(p.name)}</strong>${p.aliases ? ` <span class="fin-hint">auch: ${esc(p.aliases)}</span>` : ''}
      <div class="fin-hint">${targets.map((t) => `${esc(t.label)} ${p.shares[t.code] != null ? `${p.shares[t.code]} %` : '–'}`).join(' · ')}</div></div>
      <button type="button" class="bh-btn bh-btn-sm" data-edit-person="${p.id}">Ändern</button></li>`;
    return `<section class="fin-people" aria-labelledby="fin-people-h"><h2 class="app-list-title" id="fin-people-h">Personen und Anteile</h2>
      <p class="fin-hint">Mit dem Anteil je Stelle rechnet die App die erwartete Erstattung und den Eigenanteil. Der Name muss so auf der Rechnung stehen (weitere Schreibweisen unter „auch“).</p>
      <ul class="fin-people-list">${people.map(row).join('') || '<li class="fin-hint">Noch niemand hinterlegt.</li>'}</ul>
      <button type="button" class="bh-btn" data-add-person>Person hinzufügen</button></section>`;
  }

  function personForm(p) {
    const targets = data.kindInfo.targets;
    const modal = BHModal.open({ title: p ? `${p.name} ändern` : 'Person hinzufügen', submitLabel: 'Speichern', danger: false,
      body: `<div class="fin-form"><label class="bh-label" for="fp-name">Name</label><input id="fp-name" class="bh-input" required value="${esc(p?.name || '')}">
        <label class="bh-label" for="fp-alias">Auch geschrieben als (mit Komma)</label><input id="fp-alias" class="bh-input" value="${esc(p?.aliases || '')}">
        ${targets.map((t) => `<label class="bh-label" for="fp-${esc(t.code)}">Anteil ${esc(t.label)} in %</label><input id="fp-${esc(t.code)}" class="bh-input" inputmode="numeric" value="${p?.shares[t.code] ?? ''}">`).join('')}
        <p class="fin-hint">Eigenanteil = 100 % minus die Anteile.</p>
        ${p ? '<button type="button" class="bh-btn bh-btn-danger" data-del-person>Person entfernen</button>' : ''}</div>`,
      onSubmit: async (root) => {
        const shares = Object.fromEntries(targets.map((t) => { const v = root.querySelector(`#fp-${t.code}`).value.replace('%', '').replace(',', '.').trim(); return [t.code, v === '' ? '' : Math.round(Number(v))]; }));
        if (Object.values(shares).some((v) => v !== '' && (!Number.isFinite(v) || v < 0 || v > 100))) throw new Error('Anteile bitte als Zahl von 0 bis 100');
        if (Object.values(shares).reduce((s, v) => s + (v === '' ? 0 : v), 0) > 100) throw new Error('Die Anteile ergeben zusammen mehr als 100 %');
        const body = { name: root.querySelector('#fp-name').value, aliases: root.querySelector('#fp-alias').value, shares };
        await Fin.api(p ? 'PATCH' : 'POST', p ? `/claim-people/${p.id}` : '/claim-people', body); Toast.success('Gespeichert'); await reload();
      },
      onOpen: (root) => { const del = root.querySelector('[data-del-person]'); del?.addEventListener('click', async () => {
        if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = `${p.name} wirklich entfernen? Ihre Rechnungen zeigen dann keinen erwarteten Betrag mehr.`; return; }
        await Fin.api('DELETE', `/claim-people/${p.id}`); modal.close(); Toast.success('Entfernt'); await reload();
      }); } });
  }

  async function draw() {
    const { people } = await Fin.api('GET', '/claim-people');
    AppShell.listPage(host, { title: data.kindInfo.label, sub: `Rechnungen zum Einreichen bei ${data.kindInfo.targets.map((t) => t.label).join(' und ')}: Stand, Erstattung und Eigenanteil.`,
      count: data.items.length, countLabel: data.items.length === 1 ? 'Rechnung' : 'Rechnungen',
      toolbarLeft: AppShell.chips(VIEWS.map(([k, l]) => [k, l, data.counts[k]]), view, (v) => href(v)),
      list: `${AppShell.list({ columns: columns(), rows: data.items, storageKey: `finance-claims-${kind}`, className: 'fin-claim-list', rowHref: (x) => href(view, x.id),
        empty: view === 'todo' ? 'Nichts einzureichen.' : 'Keine Einträge.' })}${peopleHtml(people)}` });
    host.querySelector('[data-add-person]').addEventListener('click', () => personForm(null));
    host.querySelectorAll('[data-edit-person]').forEach((b) => b.addEventListener('click', () => personForm(people.find((p) => String(p.id) === b.dataset.editPerson))));
  }

  async function reload() { data = await Fin.api('GET', `/claims?kind=${encodeURIComponent(kind)}&view=${view}`); await draw(); }

  async function render(target, k, v, id) {
    host = target; kind = k; view = VIEWS.some(([x]) => x === v) ? v : 'todo';
    await reload();
    return show(id);
  }
  const go = (id) => { history.pushState(null, '', href(view, id)); return show(id); };
  async function show(id) {
    if (!id) { if (BHSideDrawer.isOpen()) BHSideDrawer.close({ silent: true }); return; }
    try {
      const p = await Fin.api('GET', `/payments/${id}`);
      FinPaymentDetail.open(p, { list: data.items, onChange: reload, onOpen: go, claimsFirst: true, onClose: () => history.replaceState(null, '', href()) });
    } catch (e) { Toast.error(e.message); }
  }
  const isOpen = (target, k, v) => !!data && target === host && k === kind && v === view && !!host.querySelector('.fin-claim-list, .fin-people');

  return { render, show, isOpen };
})();
