'use strict';
/** The look of action buttons, follow-up cases, and the hints and date suggestions of the type. */
window.CaseExtra = (() => {
  const esc = (s) => CaseUI.esc(s);

  /** A button that starts something looks the same everywhere: symbol and verb, in the box it belongs to. Blue text only shows or opens. short: what fits on a phone. */
  const action = (attr, label, icon = 'plus', cls = 'cs-do', short = '') => `<button type="button" class="bh-btn ${cls}" ${attr} ${short ? `aria-label="${esc(label)}"` : ''}>${BHAppShell.ICONS[icon]}<span${short ? ' class="cs-long"' : ''}>${esc(label)}</span>${short ? `<span class="cs-short">${esc(short)}</span>` : ''}</button>`;

  /** Create the follow-up case and go there. */
  const followup = (c, type, run) => run(async () => {
    const made = await CasesApi.followup(c.number, type);
    Toast.show(made.duplicate ? `${made.number} gibt es schon` : `${made.number} angelegt`, 'success');
    history.pushState(null, '', `/cases/c/${made.number}`);
    dispatchEvent(new PopStateEvent('popstate'));
    return null;
  });

  const notices = (c) => c.notices.map((n, i) => `<div class="cs-notice${n.tone === 'warn' ? ' is-warn' : ''}"><span>${esc(n.text)}</span>${n.apply ? `<button type="button" class="bh-btn" data-apply="${i}">Übernehmen</button>` : ''}</div>`).join('');

  function paint(c, { block, save }) {
    block('notices', notices(c), (el) => el.querySelectorAll('[data-apply]').forEach((b) => b.addEventListener('click', () => {
      const { field, value } = c.notices[b.dataset.apply].apply;
      save({ fields: { [field]: value } });
    })));
  }

  return { paint, action, followup };
})();
