'use strict';
/**
 * The hands of PropStatementItems: switch, edit, add and remove a cost line. deps: the dialog (m, render, changed).
 * wire(host) once; hydrate(host, m) after every drawing writes back what was typed.
 */
window.PropItemEdit = (() => {
  const enc = encodeURIComponent;
  const path = (m, item) => `/api/statements/${enc(m.p.statement.number)}/items${item ? `/${enc(item)}` : ''}`;
  const version = (m, number) => PropStatementItems.all(m).find((i) => i.number === number)?.version;

  /** Sends one change and draws everything anew; the line stays locked until its new state is here. */
  async function send(deps, lock, method, url, body) {
    const { m } = deps;
    m.itemBusy = lock; deps.render();
    try {
      await PropLetter.call(method, url, body);
      m.passed.delete('check'); // what was compared is no longer what stands there
      if (deps.m !== m) return true;
      await deps.changed();
      await m.loading;
      return true;
    } catch (e) {
      Toast.show(e.message, 'error');
      // what was clicked goes back to what is stored
      deps.el('[data-result]').prHtml = null;
      if (e.status === 409 && deps.m === m) await deps.changed().catch(() => {});
      return false;
    } finally {
      m.itemBusy = null;
      if (deps.m === m) deps.render();
    }
  }

  function wire(host, deps) {
    const current = () => deps.m?.form;
    const open = (form) => {
      // what was typed into another line is not thrown away
      const typed = current() && JSON.stringify(current().values) !== current().start;
      if (typed) { Toast.show('Erst die offene Zeile speichern oder abbrechen', 'error'); host.querySelector('[data-item-form] input')?.focus(); return; }
      deps.m.form = Object.assign(form, { start: JSON.stringify(form.values) });
      deps.render(); host.querySelector('[data-item-form] input')?.focus();
    };
    const close = () => { const { number } = current(); deps.m.form = null; deps.render(); host.querySelector(number ? `[data-item-edit="${number}"]` : '[data-item-add]')?.focus(); };
    host.addEventListener('change', (e) => {
      const box = e.target.closest('[data-item-on]');
      if (!box) return;
      const { m } = deps; const ref = box.dataset.itemOn;
      send(deps, ref, 'POST', path(m, ref), { version: m.p.statement.version, item_version: version(m, ref), allocatable: box.checked });
    });
    host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-item-edit], [data-item-add], [data-item-cancel], [data-item-remove]');
      if (!b) return;
      const { m } = deps;
      if ('itemCancel' in b.dataset) close();
      else if ('itemAdd' in b.dataset) open(PropStatementItems.blank(m.receipts.types));
      else if (b.dataset.itemEdit) open(PropStatementItems.of(PropStatementItems.all(m).find((i) => i.number === b.dataset.itemEdit)));
      else {
        const ref = b.dataset.itemRemove;
        send(deps, ref, 'DELETE', `${path(m, ref)}?version=${m.p.statement.version}&item_version=${version(m, ref)}`);
      }
    });
    host.addEventListener('input', (e) => {
      const form = current();
      if (!form || !e.target.closest('[data-item-form]')) return;
      const { name, value } = e.target;
      form.values[name] = value;
      if (name === 'amount') form.auto = !value;
      // a new line gets its kind from the wording, until somebody picks one
      if (name === 'title' && !form.number && !form.picked) {
        const hit = deps.m.receipts.types.find((t) => value.toLowerCase().includes(t.label.toLowerCase().split(/[ /]/)[0]));
        form.values.cost_type = hit?.value || 'other_operating';
      }
      suggest(host, form);
      hydrate(host, deps.m);
    });
    host.addEventListener('toggle', (e) => { if (e.target.matches('[data-item-more]') && current()) current().more = e.target.open; }, true);
    // Esc ends the editing, not the dialog
    host.addEventListener('keydown', (e) => { if (e.key === 'Escape' && current() && e.target.closest('[data-item-form]')) { e.preventDefault(); e.stopPropagation(); close(); } });
    host.addEventListener('submit', async (e) => {
      if (!e.target.matches('[data-item-form]')) return;
      e.preventDefault(); e.stopPropagation();
      const { m } = deps; const form = m.form;
      const { body, error } = PropStatementItems.read(form.values, !form.number);
      form.error = error || ''; hydrate(host, m);
      if (error || m.itemBusy) return;
      const ref = form.number;
      const done = await send(deps, ref || 'new', 'POST', path(m, ref), { ...body, version: m.p.statement.version, ...(ref ? { item_version: version(m, ref) } : {}) });
      if (done && m.form === form) { m.form = null; if (deps.m === m) deps.render(); }
    });
  }

  /** With total and share the amount is proposed, as long as nobody typed one. */
  function suggest(host, form) {
    if (form.number || !form.auto) return;
    const out = PropStatementItems.read({ ...form.values, title: 'x', amount: '0' }, false).body;
    const sum = out && PropStatementItems.expected(out.total_cents, out.key_share, out.key_total);
    if (Number.isInteger(sum)) form.values.amount = PropUI.amount(sum);
  }

  function hydrate(host, m) {
    const form = m.form;
    const el = host.querySelector('[data-item-form]');
    if (!form || !el) return;
    for (const input of el.querySelectorAll('input[name]')) if (input.value !== (form.values[input.name] || '')) input.value = form.values[input.name] || '';
    const pick = (slot, label, options, key) => {
      const box = el.querySelector(slot);
      if (!box) return;
      if (!box.firstChild) box.select = BHSelectCore.create(box, { value: form.values[key], label, options, onChange: (v) => { form.values[key] = v; if (key === 'cost_type') form.picked = true; box.select.update({ value: v }); } });
      else box.select.update({ value: form.values[key] });
    };
    pick('[data-key-pick]', 'Schlüssel', [{ value: '', label: 'Nicht angegeben' }, ...Object.entries(m.receipts.keys).map(([value, label]) => ({ value, label }))], 'key');
    pick('[data-type-pick]', 'Kostenart', m.receipts.types, 'cost_type');
    const figures = PropStatementItems.read({ ...form.values, title: 'x' }, false).body;
    const differs = figures ? PropStatementItems.differs(PropStatementItems.expected(figures.total_cents, figures.key_share, figures.key_total), figures.amount_cents) : '';
    for (const [sel, text] of [['[data-item-differs]', differs], ['[data-item-error]', form.error]]) { const p = el.querySelector(sel); p.textContent = text || ''; p.hidden = !text; }
  }

  return { wire, hydrate };
})();
