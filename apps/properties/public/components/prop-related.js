'use strict';
/**
 * Related lists as in Salesforce: a titled block with rows and "Neu". A row opens its entry (or follows its link).
 *   const r = PropRelated(); r.block({ title, object, rows, main(row), sub(row), href(row)?, preset?, onAdd? }) → HTML; r.bind(root, reload)
 * Clicks are delegated to the root, so a block that stayed on screen through a refresh still opens the current record.
 */
window.PropRelated = () => {
  const { esc } = PropUI;
  const blocks = [];
  const actions = [];

  function row(b, i, r, j) {
    const inner = `<span class="pr-row-text"><span>${esc(b.main(r))}</span><span class="pr-muted">${esc(b.sub ? b.sub(r) : '')}</span></span>`;
    const href = b.href?.(r);
    const open = href ? `<a class="pr-row" href="${esc(href)}">${inner}</a>` : `<button type="button" class="pr-row" data-edit="${i}:${j}">${inner}</button>`;
    return `<li>${open}${href && b.object ? `<button type="button" class="bh-btn" data-edit="${i}:${j}" aria-label="${esc(`${b.main(r)} bearbeiten`)}">Ändern</button>` : ''}</li>`;
  }

  function block(b) {
    const i = blocks.push(b) - 1;
    const add = b.onAdd ? button('Neu', b.onAdd) : b.object ? `<button type="button" class="bh-btn" data-add="${i}">Neu</button>` : '';
    return `<section class="pr-box"><header class="pr-box-head"><h3>${esc(b.title)}</h3>${add}</header>
      ${b.rows.length ? `<ul class="pr-list">${b.rows.map((r, j) => row(b, i, r, j)).join('')}</ul>` : '<p class="pr-muted">Noch keine.</p>'}</section>`;
  }

  /** A button with its own action inside any block. */
  const button = (label, run, cls = '') => `<button type="button" class="bh-btn ${cls}" data-act="${actions.push(run) - 1}">${esc(label)}</button>`;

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
