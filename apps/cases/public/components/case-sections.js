'use strict';
/** Documents, sub cases (add, tick off), other links (adding: case-link-add.js) and the frame for notes and history (case-history.js). */
window.CaseSections = (() => {
  const esc = (s) => CaseUI.esc(s);
  const WEB = ['url', 'mail', 'drive_file'];

  /** The part that stays: what is typed in these forms survives every save. */
  const frame = () => `<section class="cs-box"><div class="cs-title-row">${CaseInfo.head('Dokumente', 'files')}${CaseExtra.action('data-file-open', 'Dokument hinzufügen', 'plus', 'cs-do', 'Hinzufügen')}</div><div data-r="files" class="cs-stack"></div></section>
    <section class="cs-box"><div data-r="subs" class="cs-stack"></div>
      <form class="cs-add" data-sub><input class="bh-input" name="title" placeholder="Neuer Untervorgang" aria-label="Neuer Untervorgang" maxlength="200" autocomplete="off" required><button type="submit" class="bh-btn cs-do">${BHAppShell.ICONS.plus}<span>Anlegen</span></button></form><div data-r="followups" class="cs-stack"></div></section>
    <section class="cs-box"><div class="cs-title-row">${CaseInfo.head('Verknüpfungen', 'links')}${CaseExtra.action('data-link-open', 'Verknüpfung hinzufügen', 'plus', 'cs-do', 'Hinzufügen')}</div><div data-r="links" class="cs-stack"></div></section>
    ${CaseHistory.frame()}`;

  function subcases(c) {
    const rows = c.children.map((x) => `<li class="cs-row"><label class="cs-tick"><input type="checkbox" data-tick="${esc(x.number)}" ${x.phase === 'done' ? 'checked' : ''} ${x.phase === 'cancelled' ? 'disabled' : ''} aria-label="${esc(`${x.title} erledigt`)}"></label>
      <span class="cs-row-text"><a href="/cases/c/${esc(x.number)}" class="${x.phase === 'done' || x.phase === 'cancelled' ? 'is-closed' : ''}">${esc(x.title)}</a><span class="cs-muted">${esc([x.status_label, x.assignee].join(' · '))}${x.progress ? ` · ${esc(CaseUI.progress(x))}` : ''}</span></span>${CaseUI.dueBadge(x)}</li>`).join('');
    return `${CaseInfo.head(`Untervorgänge${c.progress ? ` <span class="cs-muted">${esc(CaseUI.progress(c))}</span>` : ''}`, 'subs', 'Untervorgänge')}
      ${rows ? `<ul class="cs-list">${rows}</ul>` : '<p class="cs-muted">Noch keine.</p>'}`;
  }

  const ICON = { unit: 'home', building: 'building', contact: 'users', document: 'page', drive_file: 'page', contract: 'book', payment: 'euro', mail: 'mail', url: 'compass', case: 'folder' };
  const ORDER = Object.keys(ICON);
  const FILES = ['document', 'drive_file'];
  /** One line per link: icon, name, kind, and a small × to take it off. */
  function links(all, fixed = []) {
    const { ICONS } = BHAppShell;
    const rows = [...all].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).map((l) => `<li class="cs-link">${ICONS[ICON[l.kind]] || ICONS.page}<span class="cs-link-text"><a href="${esc(l.url)}" ${WEB.includes(l.kind) ? 'target="_blank" rel="noopener noreferrer"' : ''}>${esc(l.label || l.ref)}</a><span class="cs-muted">${esc(l.kind_label)}</span></span>
      <button type="button" class="cs-icon" data-unlink="${esc(l.kind)}" data-ref="${esc(l.ref)}" title="Verknüpfung entfernen" aria-label="${esc(`${l.kind_label} ${l.label || l.ref} entfernen`)}">${ICONS.x}</button></li>`).join('');
    const proofs = fixed.map((d) => `<li class="cs-link">${ICONS.page}<span class="cs-link-text"><a href="${esc(d.url)}" ${d.kind === 'document' ? '' : 'target="_blank" rel="noopener noreferrer"'}>${esc(d.label || d.ref)}</a><span class="cs-muted">${esc(d.item)}</span></span></li>`).join('');
    return rows || proofs ? `<ul class="cs-list">${rows}${proofs}</ul>` : '<p class="cs-muted">Noch keine.</p>';
  }
  /** Proofs of the checklist are documents of the case too; they are taken off there. */
  const proofsOf = (c) => c.documents.filter((d) => d.ref && FILES.includes(d.kind) && !c.links.some((l) => l.kind === d.kind && l.ref === d.ref));

  /** Off at once, and back by "Rückgängig". */
  async function unlink(c, l, run) {
    if (!await run(() => CasesApi.unlink(c.number, l.kind, l.ref), '')) return;
    Toast.show('Verknüpfung entfernt', 'success', { label: 'Rückgängig', onClick: () => run(() => CasesApi.link(c.number, { kind: l.kind, ref: l.ref, label: l.label })) });
  }

  function paint(c, ctx, { block, run }) {
    block('subs', subcases(c), (el) => el.querySelectorAll('[data-tick]').forEach((box) => box.addEventListener('change', () => {
      const child = c.children.find((x) => x.number === box.dataset.tick);
      const set = async (x, on) => {
        // unticking brings back the status from before closing
        const patch = on ? await CaseActions.phasePatch(ctx.meta.types.find((t) => t.key === x.type), 'done', ctx.meta.phases.done) : { reopen: true };
        return patch && (await CaseActions.update(x, patch)) ? CasesApi.get(c.number) : null;
      };
      const done = box.checked;
      run(() => set(child, done), '').then((saved) => saved && Toast.show(done ? 'Untervorgang erledigt' : 'Untervorgang wieder offen', 'success', { label: 'Rückgängig', onClick: () => run(async () => set(await CasesApi.get(child.number), !done)) }));
    })));
    // preparing a payment has one way: its own box
    const next = c.followups.filter((f) => f.type !== 'payment');
    block('followups', next.length ? `${CaseInfo.head('Folgevorgänge', 'followups')}<div class="cs-do-row">${next.map((f) => CaseExtra.action(`data-followup="${esc(f.type)}"`, f.label)).join('')}</div>` : '',
      (el) => el.querySelectorAll('[data-followup]').forEach((b) => b.addEventListener('click', () => CaseExtra.followup(c, b.dataset.followup, run))));
    document.querySelector('[data-sub]').hidden = c.depth >= 3;
    const wire = (el) => el.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', () => unlink(c, c.links.find((l) => l.kind === b.dataset.unlink && l.ref === b.dataset.ref), run)));
    block('files', links(c.links.filter((l) => FILES.includes(l.kind)), proofsOf(c)), wire);
    block('links', links(c.links.filter((l) => !FILES.includes(l.kind))), wire);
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
    const add = (selector, only) => root.querySelector(selector).addEventListener('click', () => CaseLinkAdd.open({ only, links: current().links, number: current().number, // what went wrong is said in the dialog
      onPick: (link) => new Promise((done, failed) => { run(() => CasesApi.link(current().number, link), 'Verknüpft', failed).then(done); }) }));
    add('[data-file-open]', 'document'); add('[data-link-open]', '');
  }

  return { frame, paint, bind };
})();
