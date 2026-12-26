'use strict';
/**
 * The addresses of the rent adjustments: the list, /values, one adjustment (MA-…) or one calculation (RA-…/kind) in the large
 * dialog, and ?modal=… for what is opened on top. The address decides what is open, so "back" closes it.
 * app: { go(href, replace?), fail(e), reload() }
 */
window.PropAdjustRoute = (() => {
  let large = null; let small = null; let ticket = 0;

  function match(path) {
    if (path === '/rent-adjustments') return {};
    if (path === '/rent-adjustments/values') return { values: true };
    const [, ref, type] = /^\/rent-adjustments\/(MA-\d+|RA-\d+)(?:\/([a-z_]+))?$/i.exec(path) || [];
    return ref ? { ref: ref.toUpperCase(), type } : null;
  }

  function closeSmall() { const m = small; small = null; if (m) m.handle?.close(); }
  function closeLarge() { const m = large; large = null; m?.rm.destroy(); }
  function leave() { ticket += 1; closeSmall(); closeLarge(); }

  /** Back to what is under the dialog: one step back if it was opened here, else only the address changes. */
  const back = (app, to) => { if (history.state?.depth) history.back(); else app.go(to, true); };

  /** name: ?modal=, open(context) → a handle of BHModal, or null when there is nothing to do any more. */
  function dialog(name, open, app, under) {
    const key = `${under}?${new URLSearchParams(location.search)}`;
    if (small?.key === key) return;
    closeSmall();
    if (!name) return;
    const mine = { key };
    small = mine;
    const closed = () => { if (small !== mine) return; small = null; back(app, under); };
    const onOpen = (d) => { if (!d.dataset.watched) { d.dataset.watched = '1'; d.addEventListener('close', closed); } };
    Promise.resolve().then(() => open(onOpen)).then((handle) => {
      if (!handle) { if (small === mine) { small = null; app.go(under, true); } return; }
      if (small === mine) mine.handle = handle; else handle.close();
    }).catch((e) => { if (small === mine) { small = null; app.go(under, true); } app.fail(e); });
  }

  async function show(at, app) {
    const mine = ++ticket;
    const name = new URLSearchParams(location.search).get('modal');
    if (!at.ref) {
      closeLarge();
      dialog(name === 'new' ? name : null, (onOpen) => PropAdjustNew.open({ onOpen, app }), app, PropAdjustUI.BASE);
      return;
    }
    const under = `${PropAdjustUI.BASE}/${at.ref}${at.type ? `/${at.type}` : ''}`;
    const key = `${at.ref}/${at.type || ''}`;
    if (large?.key !== key) {
      closeSmall(); closeLarge();
      const rm = BHRecordModal.open({ onClose: () => back(app, PropAdjustUI.BASE) });
      large = { key, rm };
    }
    const own = large;
    const alive = () => large === own && mine === ticket;
    // after a change: the dialog and the list behind it say the new state
    const context = { rm: own.rm, at, app, under, alive, back: () => back(app, PropAdjustUI.BASE), changed: async () => { await app.reload(); if (large === own) await show(at, app); } };
    try {
      if (/^MA-/.test(at.ref)) {
        const x = await PropAdjustApi.detail(at.ref);
        if (!alive()) return;
        if (name === 'send') await PropAdjustSend.draw(x, context); else await PropAdjustCase.draw(x, context);
        if (!alive()) return;
        dialog(name === 'send' ? null : name, (onOpen) => PropAdjustDialogs.open(name, x, { ...context, onOpen }), app, under);
      } else {
        const data = await PropAdjustApi.development(at.ref);
        if (!alive()) return;
        const row = data.next.find((r) => r.type === at.type);
        PropAdjustOffer.draw(data, row, context);
        dialog(name, (onOpen) => (name === 'setting' ? PropAdjustDialogs.setting(data, { ...context, onOpen }) : null), app, under);
      }
    } catch (e) {
      if (!alive()) return;
      own.rm.head.innerHTML = '<h2 id="bh-rm-title">Nicht gefunden</h2>';
      own.rm.body.innerHTML = `<div class="ad-body">${PropUI.hint(e.message, 'blocking')}</div>`;
      own.rm.foot.innerHTML = '';
    }
  }

  async function values(host, app) {
    const mine = ++ticket;
    closeLarge();
    const [data, list, units] = await Promise.all([PropAdjustApi.values(), PropAdjustApi.list({ limit: 1 }), PropApi.list('unit')]);
    if (mine !== ticket) return;
    PropAdjustValues.draw(host, { ...data, rules: list.rules, units: units.items || units }, app);
    const q = new URLSearchParams(location.search);
    dialog(q.get('modal'), (onOpen) => PropAdjustValues.open(q.get('modal'), q.get('ref'), { onOpen, app, place: q.get('place') }), app, `${PropAdjustUI.BASE}/values`);
  }

  return { match, show, values, leave };
})();
