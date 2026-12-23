'use strict';
/** The look of action buttons, follow-up cases, and the hints and date suggestions of the type. */
window.CaseExtra = (() => {
  const esc = (s) => CaseUI.esc(s);

  /** A button that starts something looks the same everywhere: symbol and verb, in the box it belongs to. Blue text only shows or opens. short: what fits on a phone. */
  const action = (attr, label, icon = 'plus', cls = 'cs-do', short = '') => `<button type="button" class="bh-btn ${cls}" ${attr} ${short ? `aria-label="${esc(label)}"` : ''}>${BHAppShell.ICONS[icon]}<span${short ? ' class="cs-long"' : ''}>${esc(label)}</span>${short ? `<span class="cs-short">${esc(short)}</span>` : ''}</button>`;

  /** Create the follow-up case and go there. */
  const followup = (c, type, run) => CaseModal.leaveSafely(() => run(async () => {
    const made = await CasesApi.followup(c.number, type);
    Toast.show(made.duplicate ? `${made.number} gibt es schon` : `${made.number} angelegt`, 'success');
    history.pushState(null, '', CaseFilters.carry(`/cases/c/${made.number}`));
    dispatchEvent(new PopStateEvent('popstate'));
    return null;
  }));

  const notices = (c) => c.notices.map((n, i) => `<div class="cs-notice${n.tone === 'warn' ? ' is-warn' : ''}"><span>${esc(n.text)}</span>${n.apply ? `<button type="button" class="bh-btn" data-apply="${i}">Übernehmen</button>` : ''}</div>`).join('');

  function paint(c, { block, save }) {
    block('notices', notices(c), (el) => el.querySelectorAll('[data-apply]').forEach((b) => b.addEventListener('click', () => {
      const { field, value } = c.notices[b.dataset.apply].apply;
      save({ fields: { [field]: value } });
    })));
  }

  /** Opens something for editing. */
  const PENCIL = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';

  /** Only the pencil; it turns into a button under the pointer. label says what is edited. */
  const pencil = (attr, label) => `<button type="button" class="cs-pen" ${attr} aria-label="${esc(label)}" title="${esc(label)}">${PENCIL}</button>`;

  return { paint, action, followup, pencil, PENCIL };
})();
