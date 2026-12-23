'use strict';
/** Sub cases (add, tick off), links (search in the owning app, or an address) and the history with comments. */
window.CaseSections = (() => {
  const esc = (s) => CaseUI.esc(s);
  const WEB = ['url', 'mail', 'drive_file'];
  const SEARCH = ['unit', 'contact', 'document', 'contract', 'payment', 'building', 'case'];

  /** The part that stays: what is typed in these forms survives every save. */
  const frame = () => `<section class="cs-box"><div data-r="subs" class="cs-stack"></div>
      <form class="cs-add" data-sub><input class="bh-input" name="title" placeholder="Neuer Untervorgang" aria-label="Neuer Untervorgang" maxlength="200" autocomplete="off" required><button type="submit" class="bh-btn">Anlegen</button></form></section>
    <section class="cs-box"><h3>Verknüpfungen</h3><div data-r="links" class="cs-stack"></div>
      <form class="cs-form" data-link><div data-link-kind></div><div data-link-target></div><button type="submit" class="bh-btn">Verknüpfen</button></form></section>
    <section class="cs-box"><h3>Verlauf und interne Notizen</h3><ul class="cs-list cs-history" data-r="history"></ul>
      <form class="cs-form" data-comment><textarea class="bh-input cs-area" name="text" rows="3" placeholder="Interne Notiz" aria-label="Interne Notiz" required></textarea><button type="submit" class="bh-btn">Notiz speichern</button></form></section>`;

  function subcases(c) {
    const rows = c.children.map((x) => `<li class="cs-row"><label class="cs-tick"><input type="checkbox" data-tick="${esc(x.number)}" ${x.phase === 'done' ? 'checked' : ''} ${x.phase === 'cancelled' ? 'disabled' : ''} aria-label="${esc(`${x.title} erledigt`)}"></label>
      <span class="cs-row-text"><a href="/cases/c/${esc(x.number)}" class="${x.phase === 'done' || x.phase === 'cancelled' ? 'is-closed' : ''}">${esc(x.title)}</a><span class="cs-muted">${esc([x.status_label, x.assignee].join(' · '))}${x.progress ? ` · ${esc(CaseUI.progress(x))}` : ''}</span></span>${CaseUI.dueBadge(x)}</li>`).join('');
    return `<h3>Untervorgänge${c.progress ? ` <span class="cs-muted">${esc(CaseUI.progress(c))}</span>` : ''}</h3>
      ${rows ? `<ul class="cs-list">${rows}</ul>` : '<p class="cs-muted">Noch keine.</p>'}`;
  }

  function links(c) {
    const rows = c.links.map((l) => `<li class="cs-row"><span class="cs-row-text"><span class="cs-muted">${esc(l.kind_label)}</span><a href="${esc(l.url)}" ${WEB.includes(l.kind) ? 'target="_blank" rel="noopener noreferrer"' : ''}>${esc(l.label || l.ref)}</a></span>
      <button type="button" class="bh-btn" data-unlink="${esc(l.kind)}" data-ref="${esc(l.ref)}" aria-label="${esc(`${l.kind_label} ${l.label || l.ref} entfernen`)}">Entfernen</button></li>`).join('');
    return rows ? `<ul class="cs-list">${rows}</ul>` : '<p class="cs-muted">Noch keine.</p>';
  }

  function paint(c, ctx, { block, run }) {
    block('subs', subcases(c), (el) => el.querySelectorAll('[data-tick]').forEach((box) => box.addEventListener('change', () => {
      const child = c.children.find((x) => x.number === box.dataset.tick);
      // unticking brings back the status from before closing
      run(async () => {
        const patch = box.checked ? await CaseActions.phasePatch(ctx.meta.types.find((t) => t.key === child.type), 'done', ctx.meta.phases.done) : { reopen: true };
        return patch && (await CaseActions.update(child, patch)) ? CasesApi.get(c.number) : null;
      });
    })));
    document.querySelector('[data-sub]').hidden = c.depth >= 3;
    block('links', links(c), (el) => el.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', () => run(() => CasesApi.unlink(c.number, b.dataset.unlink, b.dataset.ref)))));
    block('history', CaseHistory.html(c, ctx.meta));
  }

  function linkForm(root, ctx, { run, current }) {
    const form = root.querySelector('[data-link]'); const target = form.querySelector('[data-link-target]');
    let kind = 'unit'; let chosen = null;
    const draw = () => {
      chosen = null;
      target.innerHTML = '';
      if (WEB.includes(kind)) {
        target.innerHTML = '<div class="cs-form"><input class="bh-input" name="url" type="url" placeholder="https://…" aria-label="Adresse" required><input class="bh-input" name="label" placeholder="Bezeichnung" aria-label="Bezeichnung" maxlength="200"></div>';
        return;
      }
      CasePicker.mount(target.appendChild(document.createElement('div')), { kind, label: ctx.meta.link_kinds[kind], placeholder: `${ctx.meta.link_kinds[kind]} wählen`,
        exclude: kind === 'case' ? (ref) => ref === current().number : null, onPick: (item) => { chosen = item; } });
    };
    const s = BHSelectCore.create(form.querySelector('[data-link-kind]'), { value: kind, label: 'Art der Verknüpfung', options: [...SEARCH, ...WEB].map((k) => ({ value: k, label: ctx.meta.link_kinds[k] })),
      onChange: (v) => { kind = v; s.update({ value: v }); draw(); } });
    // other apps are asked only when the person starts to link
    form.addEventListener('focusin', () => { if (!target.childElementCount) draw(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = WEB.includes(kind) ? { kind, url: form.elements.url.value, label: form.elements.label.value } : chosen && { kind, ref: chosen.ref, label: chosen.label };
      if (!body) { Toast.show('Bitte zuerst ein Ziel wählen', 'error'); return; }
      if (await run(() => CasesApi.link(current().number, body))) draw();
    });
  }

  /** Wire the forms once. A text is cleared only after it was saved. */
  function bind(root, ctx, tools) {
    const { run, current, reload } = tools;
    const send = (selector, work) => root.querySelector(selector).addEventListener('submit', async (e) => {
      e.preventDefault();
      const field = e.target.elements[0]; const text = field.value;
      if (await run(() => work(text)) && field.value === text) field.value = '';
    });
    send('[data-sub]', async (title) => { await CasesApi.createSub(current().number, { title }); return reload(); });
    send('[data-comment]', (text) => CasesApi.comment(current().number, text));
    linkForm(root, ctx, tools);
  }

  return { frame, paint, bind };
})();
