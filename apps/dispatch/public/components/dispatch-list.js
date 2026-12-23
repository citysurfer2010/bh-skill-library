'use strict';
/**
 * The lists: a table on the desktop, cards on narrow or low screens; in "Zu prüfen" and "Offen/Fehler" with a selection and the
 * bar at the bottom (what would go out, postage, balance).
 */
window.DispatchList = (() => {
  const { esc, euro, amount, day, badge, names, ways, toggle, trackLink } = DispatchUI;
  const TITLES = { due: 'Zu prüfen', sent: 'Versendet', open: 'Offen/Fehler', all: 'Alle' };
  const EMPTY = { due: 'Nichts zu prüfen.', sent: 'Noch nichts versendet.', open: 'Nichts offen und keine Fehler.', all: 'Noch keine Sendungen. Mit „Brief schreiben“ anfangen.' };
  const narrow = () => window.matchMedia('(max-width: 900px), (max-height: 500px)').matches;
  const sendable = (view) => view === 'due' || view === 'open';

  const porto = (s, quote) => {
    if (!s.post_on) return '<span class="vs-muted">–</span>';
    const q = quote?.items.get(s.number);
    if (!q) return '<span class="vs-muted">…</span>';
    if (q.postage_cents === null) return '<span class="vs-bad">nicht abrufbar</span>';
    return q.letter ? esc(euro(q.postage_cents)) : '<span class="vs-muted">–</span>';
  };
  // what is ticked for sending together; it lives only in this page, nothing is marked on the server before the confirmation
  const chosen = new Set();
  const selectable = (s) => !s.running && s.status !== 'Verworfen' && (!s.blockers.length || s.locked);
  const check = (s) => `<label class="vs-check"><input type="checkbox" data-choose="${esc(s.number)}" aria-label="Auswählen: ${esc(s.title)}"${chosen.has(s.number) && selectable(s) ? ' checked' : ''}${selectable(s) ? '' : ' disabled'}><span>Auswählen</span></label>`;
  const notes = (s) => `${s.blockers.length ? `<div class="vs-note vs-bad">${esc(s.blockers.join(' · '))}</div>` : ''}${s.running ? '<div class="vs-note">Wird gerade gesendet …</div>' : ''}`;

  const follow = (s) => s.tracking.map((t) => `<div class="vs-muted">${trackLink(t.number, t.url)}</div>`).join('');

  function columns(view, quote) {
    const base = [
      { key: 'recipient', label: 'Empfänger', width: 165, render: (s) => `<div class="vs-wrap"><strong>${esc(names(s))}</strong><div class="vs-muted">${esc([s.number, s.context].filter(Boolean).join(' · '))}</div></div>`, sortValue: names },
      { key: 'subject', label: 'Betreff', width: 185, render: (s) => `<div class="vs-wrap">${esc(s.subject)}${notes(s)}</div>` },
      { key: 'amount_cents', label: 'Betrag', width: 130, render: (s) => `<div class="vs-wrap">${esc(amount(s.amount_cents))}</div>`, sortValue: (s) => s.amount_cents ?? 0 },
      { key: 'ways', label: 'Wege', width: 245, sortable: false, render: (s) => `<div class="vs-wrap">${ways(s)}${s.reason ? `<div class="vs-note">${s.manual ? s.reason : s.amount_cents > 0 && s.recipients.every((r) => r.email) ? 'Hohe Nachzahlung: Zugangsnachweis' : 'Ohne E-Mail: Post'}</div>` : ''}</div>` },
    ];
    const due = { key: 'due_on', label: 'Frist', width: 95, render: (s) => esc(day(s.due_on)), sortValue: (s) => s.due_on || '9999' };
    if (!sendable(view)) return [...base, due, { key: 'status', label: 'Status', width: 185, render: (s) => `<div class="vs-wrap">${badge(s.status)}${follow(s)}</div>` }];
    return [...base, { key: 'porto', label: 'Porto', width: 90, sortable: false, render: (s) => porto(s, quote()) }, due,
      ...(view === 'open' ? [{ key: 'status', label: 'Status', width: 170, render: (s) => badge(s.status) }] : []),
      { key: 'chosen', label: 'Auswahl', width: 90, sortable: false, render: check }];
  }

  const card = (view, s, quote) => `<article class="vs-card"><a class="vs-card-head" href="/dispatch/s/${esc(s.number)}?from=${view}"><strong>${esc(names(s))}</strong><span>${esc(amount(s.amount_cents))}</span></a>
    <div>${esc(s.subject)}</div><div class="vs-muted">${esc([s.number, s.context, s.due_on && `Frist ${day(s.due_on)}`].filter(Boolean).join(' · '))}</div>${notes(s)}${s.reason ? `<div class="vs-note">${esc(s.reason)}</div>` : ''}${ways(s)}
    <div class="vs-card-foot">${view === 'due' ? '' : badge(s.status) + follow(s)}${s.post_on ? `<span>Porto ${porto(s, quote)}</span>` : ''}${sendable(view) ? check(s) : ''}</div></article>`;

  /** The sums over everything ticked. */
  function sums(items, quote) {
    const picked = items.filter((s) => chosen.has(s.number) && selectable(s)).map((s) => quote.items.get(s.number)).filter((q) => q && (q.emails.length || q.letter));
    const letters = picked.filter((q) => q.letter);
    return { picked, emails: picked.reduce((n, q) => n + q.emails.length, 0), letters: letters.length,
      postage: letters.some((q) => q.postage_cents === null) ? null : letters.reduce((n, q) => n + q.postage_cents, 0) };
  }

  function summary(items, quote) {
    const t = sums(items, quote);
    const text = [`${t.emails} ${t.emails === 1 ? 'E-Mail' : 'E-Mails'}`, `${t.letters} ${t.letters === 1 ? 'Brief' : 'Briefe'}`, `Porto ${t.postage === null ? 'nicht abrufbar' : euro(t.postage)}`,
      `Guthaben ${quote.balance === null ? 'nicht abrufbar' : euro(quote.balance)}`].join(', ');
    const short = t.letters && t.postage !== null && quote.balance !== null && t.postage > quote.balance ? `: es fehlen ${euro(t.postage - quote.balance)}` : '';
    return { ...t, html: `${esc(text)}${short ? `<strong class="vs-bad">${esc(short)}</strong> <a href="/dispatch/credit">Guthaben aufladen</a>` : ''}` };
  }

  /** ctx = { view, q, onSend(numbers), reload() } → { set(items, quote) } */
  function mount(host, ctx) {
    const state = { items: [], quote: null };
    const page = BHListPage.render(host, { title: TITLES[ctx.view], countLabel: ['Sendung', 'Sendungen'], topActions: [{ label: 'Brief schreiben', href: '/dispatch/new', primary: true }], search: { placeholder: 'Empfänger, Betreff, Nummer …', value: ctx.q, onInput: (q) => ctx.onSearch(q) },
      chips: Object.entries(TITLES).map(([key, label]) => ({ key, label, href: `/dispatch/${key === 'due' ? '' : key}` })), chipActive: ctx.view });
    page.root.classList.add('vs-list');
    const body = document.createElement('div'); body.className = 'vs-body'; page.contentEl.appendChild(body);
    const bar = document.createElement('div'); bar.className = 'vs-bar'; bar.hidden = !sendable(ctx.view); page.contentEl.appendChild(bar);
    bar.innerHTML = '<span class="vs-bar-text" role="status">Porto und Guthaben werden abgefragt …</span><button type="button" class="bh-btn bh-btn-primary" data-send disabled>Ausgewählte versenden</button>';
    let table = null; let shown = null;

    function draw() {
      page.setCount(state.items.length);
      bar.hidden = !sendable(ctx.view) || !state.items.length;
      if (narrow()) {
        table = null; shown = 'cards';
        body.innerHTML = state.items.length ? `<div class="vs-cards">${state.items.map((s) => card(ctx.view, s, state.quote)).join('')}</div>` : `<p class="vs-empty">${EMPTY[ctx.view]}</p>`;
      } else {
        if (shown !== 'table' || !table) {
          shown = 'table'; body.innerHTML = '';
          const container = document.createElement('div'); body.appendChild(container);
          table = new BHDataTable({ container, storageKey: `dispatch-${ctx.view}`, columns: columns(ctx.view, () => state.quote), rowId: (s) => s.number, rowHref: (s) => `/dispatch/s/${s.number}?from=${ctx.view}`, emptyMessage: EMPTY[ctx.view] });
        }
        table.setRows(state.items);
      }
      total();
    }

    function total() {
      if (!state.quote || bar.hidden) return;
      const t = summary(state.items, state.quote);
      bar.querySelector('.vs-bar-text').innerHTML = t.html;
      bar.querySelector('[data-send]').disabled = !t.picked.length;
    }

    page.contentEl.addEventListener('click', async (e) => {
      if (e.target.closest('[data-send]')) { ctx.onSend(sums(state.items, state.quote).picked.map((q) => q.number)); return; }
      const way = e.target.closest('[data-way]'); if (!way || way.disabled) return;
      way.disabled = true;
      try { await toggle(state.items.find((s) => s.number === way.dataset.number), way.dataset.way); } catch (x) { Toast.show(x.message, 'error'); }
      await ctx.reload();
    });
    page.contentEl.addEventListener('change', (e) => {
      const box = e.target.closest('[data-choose]'); if (!box) return;
      chosen[box.checked ? 'add' : 'delete'](box.dataset.choose);
      total();
    });

    return { page, loading: () => { if (!state.items.length) body.innerHTML = AppShell.skeleton('table'); table = null; }, redraw: draw, set(items, quote) { state.items = items; state.quote = quote; draw(); } };
  }

  return { mount, TITLES, narrow };
})();
