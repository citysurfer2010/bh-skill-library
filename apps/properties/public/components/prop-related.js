'use strict';
/**
 * Related lists as in Salesforce: a titled block with its count, rows and "Neu". A row follows its link or opens its entry.
 *   const r = PropRelated(); r.block({ title, object, rows, main(row), sub(row)?, href(row)?, preset? }) → HTML; r.bind(root, reload)
 * Clicks are delegated to the root, so a block that stayed on screen through a refresh still opens the current record.
 */
window.PropRelated = () => {
  const { esc } = PropUI;
  const PENCIL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>';
  const blocks = [];
  const actions = [];

  /** A row opens the page of its record (href) or the dialog of the entry; amounts stand at the right edge. */
  function row(b, i, r, j) {
    const amount = b.amount?.(r);
    const inner = `<span class="pr-row-text"><span>${esc(b.main(r))}</span><span class="pr-muted">${esc(b.sub ? b.sub(r) : '')}</span></span>${amount ? `<span class="pr-num">${esc(amount)}</span>` : ''}`;
    const href = b.href?.(r);
    const change = b.change ? `<button type="button" class="pr-pencil" data-edit="${i}:${j}" aria-label="${esc(`${b.main(r)} bearbeiten`)}" title="Ändern">${PENCIL}</button>` : '';
    if (href) return `<li><a class="pr-row" href="${esc(href)}">${inner}</a>${change}</li>`;
    const open = b.open?.(r);
    const outward = open ? `<a class="bh-btn" href="${esc(open)}" target="_blank" rel="noopener">Öffnen</a>` : '';
    return b.object ? `<li><button type="button" class="pr-row" data-edit="${i}:${j}">${inner}</button>${outward}</li>` : `<li><span class="pr-row">${inner}</span>${outward}</li>`;
  }

  /** { id?, title, object, rows, main, sub?, amount?, href?, open?(row) (an outside address), change? (an "Ändern" beside the link), preset?, onAdd?, add: false, empty? } */
  function block(b) {
    const i = blocks.push(b) - 1;
    const add = b.add === false ? '' : b.onAdd ? button('Neu', b.onAdd) : b.object ? `<button type="button" class="bh-btn" data-add="${i}">Neu</button>` : '';
    const empty = b.empty || (add ? 'Noch keine. „Neu“ legt den ersten Eintrag an.' : 'Noch keine.');
    return `<section class="pr-box" data-block="${esc(b.id || b.title)}"><header class="pr-box-head"><h3>${esc(b.title)} <span class="pr-count">${b.rows.length}</span></h3>${add}</header>
      ${b.rows.length ? `<ul class="pr-list">${b.rows.map((r, j) => row(b, i, r, j)).join('')}</ul>` : `<p class="pr-muted">${esc(empty)}</p>`}</section>`;
  }

  /** A button with its own action inside any block. */
  const button = (label, run, cls = '') => {
    const act = actions.push(run) - 1;
    // editing is always the pencil, never a worded button
    return label === 'Ändern' ? `<button type="button" class="pr-pencil" data-act="${act}" aria-label="Ändern" title="Ändern">${PENCIL}</button>`
      : `<button type="button" class="bh-btn ${cls}" data-act="${act}">${esc(label)}</button>`;
  };

  function bind(root, reload) {
    root.prRelated = { blocks, actions, reload };
    if (root.prBound) return;
    root.prBound = true;
    root.addEventListener('click', (e) => {
      const el = e.target.closest('[data-add], [data-edit], [data-act]');
      if (!el) return;
      const now = root.prRelated;
      if (el.dataset.act !== undefined) { now.actions[el.dataset.act](); return; }
      const [i, j] = (el.dataset.add ?? el.dataset.edit).split(':').map(Number); const b = now.blocks[i];
      if (b?.object) PropForm.open({ object: b.object, record: el.dataset.add === undefined ? b.rows[j] : null, preset: b.preset || {}, onDone: now.reload }).catch((x) => Toast.show(x.message, 'error'));
    });
  }

  return { block, button, bind };
};

/**
 * Brings a panel up to date without redrawing it: a block whose markup did not change stays as it is, with its inputs, focus and scroll.
 */
window.PropPatch = (root, html) => {
  const next = document.createElement('template');
  next.innerHTML = html;
  const keyOf = (el, seen) => { const k = el.dataset.block || `${el.tagName} ${el.querySelector('h3')?.textContent || el.className}`; seen[k] = (seen[k] || 0) + 1; return `${k} ${seen[k]}`; };
  const have = {}; let seen = {};
  for (const el of [...root.children]) have[keyOf(el, seen)] = el;
  seen = {};
  let at = root.firstElementChild;
  for (const el of [...next.content.children]) {
    const old = have[keyOf(el, seen)];
    const source = el.outerHTML;
    const keep = old && old.prSource === source;
    const node = keep ? old : el;
    node.prSource = source;
    if (node === at) at = at.nextElementSibling; else root.insertBefore(node, at);
  }
  while (at) { const gone = at; at = at.nextElementSibling; gone.remove(); }
};
