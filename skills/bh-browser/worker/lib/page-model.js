'use strict';
/**
 * Runs inside the page (page.evaluate): form fields with stable refs, buttons and signals for blockers.
 * Self-contained on purpose, it is serialized into the browser. Refs are data-zref attributes, kept while the
 * page stays the same.
 */
function collect({ maxText, links: withLinks, hidden }) {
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
  const buttons = [...document.querySelectorAll('button, input[type=submit], input[type=button], input[type=image], [role=button], [role=tab], a[href]')].filter(shown).filter((el) => el.tagName !== 'A' || /^(weiter|zurück|next|back|continue|fortfahren)/i.test(clean(el.innerText))).slice(0, 40).map((el) => ({
    ref: ref(el), text: clean(el.innerText || el.value || el.getAttribute('aria-label') || el.title, 80), tag: el.tagName.toLowerCase(), type: (el.type || '').toLowerCase(), value: el.tagName === 'INPUT' ? el.value : '', title: clean(el.title, 80), ariaLabel: clean(el.getAttribute('aria-label'), 80), name: el.name || '', id: el.id || '', inForm: !!el.form,
  }));
  // In a signed-in portal the links are needed too: that is where the documents are.
  const links = withLinks ? [...document.querySelectorAll('a[href]')].filter((a) => shown(a) && /^https?:/.test(a.href)).slice(0, 80).map((a) => ({ ref: ref(a), text: clean(a.innerText || a.getAttribute('aria-label') || a.title, 120), href: hide(a.href) })) : null;
  const text = hide(document.body?.innerText).replace(/\n{3,}/g, '\n\n').trim();
  const captcha = !!document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[src*="captcha"], .g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]');
  return { title: hide(document.title), url: hide(location.href), text: text.slice(0, maxText), textLength: text.length, fields, buttons, ...(links ? { links } : {}), signals: { password: fields.some((f) => f.type === 'password'), captcha, codeField, codeLabels, text: text.slice(0, 1500) } };
}

/** Describes one element (by ref) for the checks before clicking and filling. */
function describe(ref) {
  const el = document.querySelector(`[data-zref="${ref}"]`);
  if (!el) return null;
  const clean = (s, n = 80) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const visible = (x) => { const s = getComputedStyle(x); const r = x.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && (r.width > 0 || r.height > 0); };
  const formHasFields = !!el.form && [...el.form.elements].some((x) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(x.tagName) && !['hidden', 'submit', 'button', 'image', 'reset'].includes(x.type) && (visible(x) || [...(x.labels || [])].some(visible)));
  return { formHasFields, tag: el.tagName.toLowerCase(), type: (el.type || '').toLowerCase(), text: clean(el.innerText || el.value), value: el.tagName === 'INPUT' ? el.value : '', title: clean(el.title), ariaLabel: clean(el.getAttribute('aria-label')), name: el.name || '', id: el.id || '', inForm: !!el.form, multiple: !!el.multiple, disabled: !!el.disabled, href: el.tagName === 'A' ? el.href : '', role: el.getAttribute('role') || '' };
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
