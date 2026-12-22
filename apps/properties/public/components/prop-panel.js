'use strict';
/**
 * The side panel of a unit. It is drawn once per unit and tab; after a change only the blocks that differ are replaced
 * (PropPatch) and the preview recalculates its numbers, so typed text and focus survive. A late answer of another
 * record is dropped (ctx.alive).
 */
window.PropPanel = (() => {
  const { esc } = PropUI;

  async function related(host, number, ctx) {
    const list = (title, rows) => `<section class="pr-box"><h3>${title}</h3>${rows.length ? `<ul class="pr-list">${rows.map((x) => `<li><a class="pr-row" href="${esc(x.url)}"><span class="pr-row-text"><span>${esc(x.title)}</span><span class="pr-muted">${esc([x.number, x.status].filter(Boolean).join(' · '))}</span></span></a></li>`).join('')}</ul>` : '<p class="pr-muted">Keine.</p>'}</section>`;
    try {
      const r = await PropApi.related(number);
      if (ctx.alive()) host.innerHTML = r.matched ? `${r.errors.map((e) => `<p class="pr-warn">${esc(e)}</p>`).join('')}${list('Offene Vorgänge', r.cases)}${list('Dokumente', r.documents)}`
        : '<p class="pr-muted">Vorgänge und Dokumente erscheinen, sobald die Einheit mit Finanzen abgeglichen ist.</p>';
    } catch (e) { if (ctx.alive()) host.innerHTML = `<p class="pr-warn">${esc(e.message)}</p>`; }
  }

  /** The preview lives as long as its block; choosing another tenant starts it anew. */
  function calculator(root) {
    const host = root.querySelector('[data-calc-host]');
    if (!host) return;
    const show = (agreement) => { host.innerHTML = PropPreview.frame(); host.prAgreement = agreement; host.prRefresh = PropPreview.mount(host, agreement); mark(); };
    const mark = () => root.querySelectorAll('[data-calc]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.calc === host.prAgreement)));
    root.querySelectorAll('[data-calc]').forEach((b) => { b.onclick = () => show(b.dataset.calc); });
    if (host.prRefresh) { mark(); host.prRefresh(); } else show(host.dataset.first);
  }

  /** ctx: { tab, setTab(tab), onData(data), onChange(), alive() } */
  async function unit(root, number, ctx) {
    const [d, schema] = await Promise.all([PropApi.unit(number), PropForm.load()]);
    if (!ctx.alive()) return;
    ctx.onData(d);
    const reload = async () => { await unit(root, number, ctx); await ctx.onChange(); };
    const fail = (e) => Toast.show(e.message, 'error');
    const rel = { reload,
      edit: (object, record) => PropForm.open({ object, record, onDone: reload }).catch(fail),
      add: (object, preset) => PropForm.open({ object, preset, onDone: reload }).catch(fail) };
    const r = PropRelated();
    const tab = PropUnit.TABS[ctx.tab] ? ctx.tab : 'unit';
    const body = tab === 'history' ? PropHistory.html(d.events, schema) : PropUnit[`${tab}Tab`](d, r, rel);
    if (!root.querySelector('[data-body]')) {
      root.innerHTML = `<div class="pr-tabs" role="tablist">${Object.entries(PropUnit.TABS).map(([k, l]) => `<button type="button" role="tab" data-tab="${k}">${l}</button>`).join('')}</div><div class="pr-body" data-body></div>`;
      root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { ctx.tab = b.dataset.tab; ctx.setTab(ctx.tab); unit(root, number, ctx).catch(fail); }));
    }
    const host = root.querySelector('[data-body]');
    if (host.dataset.tab !== tab) { host.replaceChildren(); host.dataset.tab = tab; }
    root.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    PropPatch(host, body);
    r.bind(host, reload);
    root.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const other = host.querySelector('[data-related]');
    if (other && !other.childElementCount) related(other, number, ctx);
    calculator(host);
  }

  return { unit };
})();
