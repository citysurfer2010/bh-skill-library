'use strict';
/**
 * Runs inside the page (page.evaluate): form fields with stable refs, buttons and signals for blockers.
 * Self-contained on purpose, it is serialized into the browser. Refs are data-zref attributes, kept while the
 * page stays the same.
 */
function collect({ maxText, offset = 0, links: withLinks, hidden }) {
  const state = (window.__bhBrowser = window.__bhBrowser || { n: 0 });
  // The password is taken out before anything is shortened, so no half of it survives a cut.
  const hide = (s) => (hidden || []).reduce((t, n) => t.split(n).join('•••'), String(s || ''));
  const clean = (s, n = 160) => hide(s).replace(/\s+/g, ' ').trim().slice(0, n);
  const shown = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && (r.width > 0 || r.height > 0); };
  const labelShown = (el) => [...(el.labels || [])].some(shown);
  const ref = (el) => { if (!el.dataset.zref) el.dataset.zref = `f${++state.n}`; return el.dataset.zref; };
  const labelOf = (el) => {
    const byLabel = clean([...(el.labels || [])].map((l) => l.innerText || l.textContent).join(' '));
    if (byLabel) return byLabel;
    const ids = el.getAttribute('aria-labelledby');
    const byIds = ids ? clean(ids.split(/\s+/).map((i) => document.getElementById(i)?.innerText || '').join(' ')) : '';
    return byIds || clean(el.getAttribute('aria-label')) || clean(el.title) || clean(el.placeholder) || clean(el.name) || clean(el.id);
  };
  const legendOf = (el) => clean(el.closest('fieldset')?.querySelector('legend')?.innerText) || clean(el.closest('[role=radiogroup]')?.getAttribute('aria-label'));
  const inputs = [...document.querySelectorAll('input, textarea, select')].filter((el) => {
    const t = (el.type || '').toLowerCase();
    if (['hidden', 'submit', 'button', 'image', 'reset'].includes(t)) return false;
    return shown(el) || (['checkbox', 'radio', 'file'].includes(t) && labelShown(el));
  });
  const fields = []; const groups = new Map(); const codeLabels = []; let codeField = false;
  for (const el of inputs) {
    const tag = el.tagName.toLowerCase(); const type = tag === 'input' ? (el.type || 'text').toLowerCase() : tag === 'select' ? 'select' : tag;
    const label = labelOf(el);
    if (el.autocomplete === 'one-time-code') codeField = true;
    if (type !== 'password') codeLabels.push(`${label} ${el.name || ''} ${el.id || ''}`);
    const base = { ref: ref(el), label, type, required: el.required || el.getAttribute('aria-required') === 'true', ...(el.disabled ? { disabled: true } : {}) };
    if (type === 'radio') {
      const key = `${el.form ? [...document.forms].indexOf(el.form) : -1}/${el.name}`;
      let g = groups.get(key);
      if (!g) { g = { ...base, label: legendOf(el) || label, options: [], value: '' }; groups.set(key, g); fields.push(g); }
      g.options.push({ value: el.value, label }); if (el.checked) g.value = label || el.value;
      if (el.required) g.required = true;
    } else if (type === 'select') {
      const options = [...el.options].slice(0, 60).map((o) => ({ value: o.value, label: clean(o.textContent, 80) }));
      fields.push({ ...base, multiple: el.multiple, options, value: el.multiple ? [...el.selectedOptions].map((o) => o.value) : el.value });
    } else if (type === 'checkbox') fields.push({ ...base, value: el.checked });
    else if (type === 'password') fields.push({ ...base, value: '' }); // never read, never filled
    else if (type === 'file') fields.push({ ...base, value: [...(el.files || [])].map((f) => f.name).join(', '), ...(el.accept ? { accept: el.accept } : {}) });
    else fields.push({ ...base, value: clean(el.value, 500), ...(el.placeholder ? { placeholder: clean(el.placeholder, 80) } : {}) });
  }
  // In a signed-in portal also page numbers and arrows written as links.
  const isPageMark = (el) => !!withLinks && el.tagName === 'A' && /^(\d{1,4}|[«»‹›<>]{1,2}|nächste|vorherige|(\d{1,4} )?(einträge )?(pro|je) seite)$/i.test(clean(el.innerText));
  const buttons = [...document.querySelectorAll('button, input[type=submit], input[type=button], input[type=image], [role=button], [role=tab], a[href]')].filter(shown).filter((el) => el.tagName !== 'A' || /^(weiter|zurück|next|back|continue|fortfahren)/i.test(clean(el.innerText)) || isPageMark(el))
    // Paging sits below long lists: it is never cut off.
    .filter((el, i) => i < (withLinks ? 150 : 40) || isPageMark(el)).map((el) => ({
    ref: ref(el), text: clean(el.innerText || el.value || el.getAttribute('aria-label') || el.title, 200), tag: el.tagName.toLowerCase(), type: (el.type || '').toLowerCase(), value: el.tagName === 'INPUT' ? el.value : '', title: clean(el.title, 80), ariaLabel: clean(el.getAttribute('aria-label'), 80), name: el.name || '', id: el.id || '', inForm: !!el.form,
  }));
  // Things one can click that say nothing about themselves (folder rows and document names in many portals). Only
  // labelled ones; a row carries its own words only: not those of the controls and rows inside it, and not the size
  // and date of a document it holds (a branch with a file name and a control, without a "(n)" of its own).
  const SEMANTIC = 'a[href], button, input, select, textarea, label, [role=button], [role=tab]';
  const FILE = /[^\s./\\]\.(pdf|jpe?g|png|tiff?)(?![a-z0-9])/i;
  const pointer = (el) => !!el && getComputedStyle(el).cursor === 'pointer';
  const all = [...document.querySelectorAll('body *')].slice(0, 4000);
  all.forEach((el) => el.removeAttribute('data-zclick'));
  const namesFile = (el) => FILE.test(el.textContent || '') && FILE.test(el.innerText || '');
  for (const el of all) {
    const own = el.hasAttribute('onclick') || el.hasAttribute('tabindex') && el.tabIndex >= 0;
    const marked = own || el.hasAttribute('aria-expanded') || el.tagName === 'SUMMARY' || (pointer(el) && !pointer(el.parentElement));
    // A file name is clickable wherever the cursor says so, also inside a row that is clickable itself.
    const file = (own || pointer(el) || !!el.parentElement.closest('[onclick], [aria-expanded], [data-zclick]')) && namesFile(el) && ![...el.children].some(namesFile);
    if ((marked || file) && !el.closest(SEMANTIC) && !el.querySelector('input, select, textarea') && shown(el)) el.dataset.zclick = '1';
  }
  const ownText = (el) => [...el.childNodes].map((n) => (n.nodeType === 3 ? n.textContent : n.nodeType === 1 && !n.matches(`${SEMANTIC}, [data-zclick]`) && shown(n) && !holdsDocument(n) ? ownText(n) : '')).join(' ');
  const holdsDocument = (el) => !!el.querySelector(`${SEMANTIC}, [data-zclick]`) && FILE.test(el.textContent) && !/\(\d+\)(?!\s*\.)/.test(el.textContent);
  const textOf = (el) => clean(el.querySelector(`${SEMANTIC}, [data-zclick]`) ? ownText(el) : el.innerText || el.getAttribute('aria-label') || el.title, 300);
  const clickables = [...document.querySelectorAll('[data-zclick]')].map((el) => ({ el, text: textOf(el) })).filter((c) => c.text && c.text.length <= 200).slice(0, 80);
  for (const { el, text } of clickables) {
    buttons.push({ ref: ref(el), text, tag: el.tagName.toLowerCase(), type: '', value: '', title: clean(el.title, 80), ariaLabel: clean(el.getAttribute('aria-label'), 80), name: '', id: el.id || '', inForm: false });
  }
  // In a signed-in portal the links are needed too: that is where the documents are. Several links per document are
  // usual: an unlabeled one (icon) is left out when a labelled one goes to the same address.
  let links = null; let linksTotal = 0;
  if (withLinks) {
    const all = [...document.querySelectorAll('a[href]')].filter((a) => shown(a) && /^https?:/.test(a.href)).map((a) => ({ a, text: clean(a.innerText || a.getAttribute('aria-label') || a.title, 120), href: a.href }));
    const named = new Set(all.filter((l) => l.text).map((l) => l.href)); const unnamed = new Set();
    const kept = all.filter((l) => l.text || (!named.has(l.href) && !unnamed.has(l.href) && unnamed.add(l.href)));
    // A very long address (tokens) is left out to keep the answer small; the ref still works.
    links = kept.slice(0, 500).map((l) => ({ ref: ref(l.a), text: l.text, ...(l.href.length <= 500 ? { href: hide(l.href) } : {}) }));
    if (kept.length > links.length) linksTotal = kept.length;
  }
  const text = hide(document.body?.innerText).replace(/\n{3,}/g, '\n\n').trim();
  const captcha = !!document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[src*="captcha"], .g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]');
  return { title: hide(document.title), url: hide(location.href), text: text.slice(offset, offset + maxText), textLength: text.length, fields, buttons, ...(links ? { links } : {}), ...(linksTotal ? { linksTotal } : {}), signals: { password: fields.some((f) => f.type === 'password'), captcha, codeField, codeLabels, text: text.slice(0, 1500) } };
}

/** Describes one element (by ref) for the checks before clicking and filling: nothing is shortened here. */
function describe(ref) {
  const el = document.querySelector(`[data-zref="${ref}"]`);
  if (!el) return null;
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const clickable = el.hasAttribute('data-zclick');
  // The same own words as in the list: without the controls and rows inside.
  const INNER = 'a[href], button, input, select, textarea, label, [role=button], [role=tab], [data-zclick]';
  const ownText = (x) => [...x.childNodes].map((n) => (n.nodeType === 3 ? n.textContent : n.nodeType === 1 && !n.matches(INNER) && n.getBoundingClientRect().width > 0 && !holdsDocument(n) ? ownText(n) : '')).join(' ');
  const holdsDocument = (x) => !!x.querySelector(INNER) && /[^\s./\\]\.(pdf|jpe?g|png|tiff?)(?![a-z0-9])/i.test(x.textContent) && !/\(\d+\)(?!\s*\.)/.test(x.textContent);
  const words = clickable && el.querySelector(INNER) ? ownText(el) : el.innerText || el.value || (clickable ? el.getAttribute('aria-label') || el.title : '');
  // Inside a page navigation: marked as one, or a neighbour (also over the list item) is a page number too.
  const item = el.closest('li') || el;
  const pager = !!el.closest('nav, .pagination, [role=navigation]') || [...(item.parentElement?.children || [])].some((x) => x !== item && /^\d{1,4}$/.test((x.textContent || '').trim()));
  const visible = (x) => { const s = getComputedStyle(x); const r = x.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && (r.width > 0 || r.height > 0); };
  const formHasFields = !!el.form && [...el.form.elements].some((x) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(x.tagName) && !['hidden', 'submit', 'button', 'image', 'reset'].includes(x.type) && (visible(x) || [...(x.labels || [])].some(visible)));
  // Everything else that names the element: hidden text, picture and icon names, referenced labels. Of a clickable row
  // without a role not what belongs to a control of its own inside it.
  const said = [];
  for (const x of [el, ...el.querySelectorAll('*')]) {
    const control = x.closest(INNER);
    if ((clickable && control !== el && el.contains(control)) || ['SCRIPT', 'STYLE'].includes(x.tagName)) continue;
    said.push(...[...x.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent));
    said.push(...['alt', 'title', 'aria-label', 'aria-description', 'value'].map((a) => x.getAttribute(a)));
    for (const a of ['aria-labelledby', 'aria-describedby']) said.push(...(x.getAttribute(a) || '').split(/\s+/).map((id) => document.getElementById(id)?.textContent));
  }
  const link = el.closest('a[href], area[href]');
  const href = link ? String(link.href.baseVal ?? link.href) : '';
  return { extra: clean(said.filter(Boolean).join(' ')), formHasFields, pager, clickable, expandable: el.hasAttribute('aria-expanded') || el.tagName === 'SUMMARY', tag: el.tagName.toLowerCase(), type: (el.type || '').toLowerCase(), text: clean(words), value: el.tagName === 'INPUT' ? el.value : '', title: clean(el.title), ariaLabel: clean(el.getAttribute('aria-label')), name: el.name || '', id: el.id || '', inForm: !!el.form, multiple: !!el.multiple, disabled: !!el.disabled, href, role: el.getAttribute('role') || '' };
}

/** The radio buttons that share the group of the given radio: ref, value and label each. */
function radios(ref) {
  const el = document.querySelector(`[data-zref="${ref}"]`);
  if (!el || !el.name) return [];
  const scope = el.form || document;
  return [...scope.querySelectorAll('input[type=radio]')].filter((r) => r.name === el.name).map((r) => {
    if (!r.dataset.zref) { const s = (window.__bhBrowser = window.__bhBrowser || { n: 0 }); r.dataset.zref = `f${++s.n}`; }
    const l = [...(r.labels || [])].map((x) => x.innerText).join(' ');
    return { ref: r.dataset.zref, value: r.value, label: String(l || r.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim() };
  });
}

module.exports = { collect, describe, radios };
