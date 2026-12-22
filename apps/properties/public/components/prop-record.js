'use strict';
/**
 * The page of one record in the side panel, the same for every object: head with the key facts, tabs
 * Details | Verwandt | (Nebenkosten) | Verlauf. The parts come from PropRecords[object] = { load?(d), head(d, r, rel), details, related?, costs? }.
 * load adds what the dossier does not carry (d.more).
 * It is drawn once; after a change only the blocks that differ are replaced (PropPatch), so typed text and focus survive.
 * A late answer of another record is dropped (ctx.alive).
 */
window.PropRecords = window.PropRecords || {};
window.PropRecord = (() => {
  const { esc } = PropUI;
  const LABELS = { details: 'Details', related: 'Verwandt', costs: 'Nebenkosten', history: 'Verlauf' };
  /** Addresses of earlier versions keep working. */
  const OLD = { unit: 'details', agreement: 'related', contracts: 'related', accounts: 'related' };

  async function related(host, number, ctx) {
    const list = (title, rows) => `<section class="pr-box"><h3>${title} <span class="pr-count">${rows.length}</span></h3>${rows.length ? `<ul class="pr-list">${rows.map((x) => `<li><a class="pr-row" href="${esc(x.url)}"><span class="pr-row-text"><span>${esc(x.title)}</span><span class="pr-muted">${esc([x.number, x.status].filter(Boolean).join(' · '))}</span></span></a></li>`).join('')}</ul>` : '<p class="pr-muted">Keine.</p>'}</section>`;
    try {
      const r = await PropApi.related(number);
      if (ctx.alive()) host.innerHTML = r.matched ? `${r.errors.map((e) => PropUI.hint(e)).join('')}${list('Offene Vorgänge', r.cases)}${list('Dokumente', r.documents)}`
        : '<p class="pr-muted">Vorgänge und Dokumente erscheinen, sobald die Einheit mit Finanzen abgeglichen ist.</p>';
    } catch (e) { if (ctx.alive()) host.innerHTML = PropUI.hint(e.message, 'blocking'); }
  }

  /** ctx: { tab, year, setTab(tab), onData(title, d), onChange(), alive() } */
  async function show(root, object, number, ctx) {
    const [d, schema] = await Promise.all([PropApi.dossier(object, number), PropForm.load()]);
    if (!ctx.alive()) return;
    const def = PropRecords[object];
    if (def.load) d.more = await def.load(d);
    if (!ctx.alive()) return;
    const reload = async () => { await show(root, object, number, ctx); await ctx.onChange(); };
    const fail = (e) => Toast.show(e.message, 'error');
    const rel = { reload, schema,
      edit: (o, record) => PropForm.open({ object: o, record, onDone: reload }).catch(fail),
      add: (o, preset) => PropForm.open({ object: o, preset, onDone: reload }).catch(fail) };
    const tabs = ['details', def.related && 'related', def.costs && 'costs', 'history'].filter(Boolean);
    const wanted = tabs.includes(ctx.tab) ? ctx.tab : OLD[ctx.tab];
    const tab = tabs.includes(wanted) ? wanted : 'details';
    const r = PropRelated();
    const head = def.head(d, r, rel);
    ctx.onData(head.title, d);
    const body = tab === 'history' ? PropHistory.html(d.events, schema) : def[tab](d, r, rel, ctx);
    if (!root.querySelector('[data-body]')) {
      root.innerHTML = `<div class="pr-summary" data-summary></div><div class="pr-tabs" role="tablist">${tabs.map((k) => `<button type="button" role="tab" data-tab="${k}">${LABELS[k]}</button>`).join('')}</div><div class="pr-body" data-body></div>`;
      root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { ctx.tab = b.dataset.tab; ctx.setTab(ctx.tab); show(root, object, number, ctx).catch(fail); }));
    }
    PropPatch(root.querySelector('[data-summary]'), `<div class="pr-status" data-block="status">${head.status || ''}${head.trail ? `<span class="pr-trail">${head.trail}</span>` : ''}</div>${PropUI.facts(head.facts, 'pr-key')}
      <div class="pr-actions" data-block="actions">${head.actions || ''}</div>`);
    const host = root.querySelector('[data-body]');
    if (host.dataset.tab !== tab) { host.replaceChildren(); host.dataset.tab = tab; }
    root.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    PropPatch(host, body);
    r.bind(root, reload);
    root.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const other = host.querySelector('[data-related]');
    if (other && !other.childElementCount) related(other, number, ctx);
    PropCosts.calculator(host);
    const weg = host.querySelector('[data-weg]');
    if (weg) PropWeg.fill(weg, reload, ctx.alive);
  }

  return { show };
})();
