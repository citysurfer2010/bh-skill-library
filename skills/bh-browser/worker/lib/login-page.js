'use strict';
/**
 * Runs inside the page: finds the login fields and marks them with data-zlogin = user | pass | go. Self-contained, it
 * is serialized into the browser. Returns what was found and the addresses the form would send to, never a value.
 */
function findLogin() {
  const shown = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
  document.querySelectorAll('[data-zlogin]').forEach((el) => el.removeAttribute('data-zlogin'));
  const hint = (el) => [el.name, el.id, el.autocomplete, el.getAttribute('aria-label'), el.placeholder, ...[...(el.labels || [])].map((l) => l.innerText)].join(' ');
  const LOGIN_NAME = /user|login|e-?mail|benutzer|kunden|mieter|kennung|anmelde/i;
  const visible = [...document.querySelectorAll('input')].filter(shown);
  // A disabled password field is still the login mask (many apps lock it while they send).
  const passwords = visible.filter((el) => el.type === 'password');
  const inputs = visible.filter((el) => !el.disabled);
  // Two password fields or a new password: registration or change of password, not a login.
  const pass = passwords.length === 1 && passwords[0].autocomplete !== 'new-password' ? passwords[0] : null;
  const names = inputs.filter((el) => ['text', 'email', 'tel', 'number'].includes(el.type) && !el.readOnly);
  let user = null;
  if (pass) {
    const scope = pass.form ? names.filter((el) => el.form === pass.form) : names;
    const before = scope.filter((el) => el.compareDocumentPosition(pass) & Node.DOCUMENT_POSITION_FOLLOWING);
    user = before.find((el) => /username|email/.test(el.autocomplete)) || before.filter((el) => LOGIN_NAME.test(hint(el))).pop() || before.pop() || null;
  } else if (!passwords.length) {
    user = names.find((el) => /username/.test(el.autocomplete)) || names.find((el) => (el.type === 'email' || LOGIN_NAME.test(hint(el))) && !/such|search|news/i.test(hint(el))) || null;
  }
  const main = pass || user;
  if (!main) return { user: false, pass: false, mask: passwords.length > 0, go: false, targets: [], method: '' };
  const form = main.form;
  const GO = /anmeld|einlogg|log ?in|sign ?in|weiter|next|continue|fortfahren/i;
  const NEVER = /registr|vergessen|forgot|abbrechen|zurück|zurueck|anzeigen|neu hier|newsletter|google|apple|facebook/i;
  const label = (el) => `${el.innerText || el.value || ''} ${el.getAttribute('aria-label') || ''} ${el.title || ''}`;
  const buttons = [...(form || document).querySelectorAll('button, input[type=submit], input[type=button], input[type=image], [role=button]')].filter((el) => shown(el) && !NEVER.test(label(el)));
  const go = buttons.find((el) => GO.test(label(el))) || (form ? buttons.find((el) => el.type === 'submit' || el.type === 'image') : null) || null;
  if (user) user.setAttribute('data-zlogin', 'user');
  if (pass) pass.setAttribute('data-zlogin', 'pass');
  if (go) go.setAttribute('data-zlogin', 'go');
  const abs = (a) => new URL(a || location.href, document.baseURI).href;
  const targets = [];
  if (form) targets.push(abs(form.getAttribute('action')));
  if (go?.getAttribute('formaction')) targets.push(abs(go.getAttribute('formaction')));
  const method = (go?.getAttribute('formmethod') || form?.getAttribute('method') || '').toLowerCase();
  // A username field alone counts as a login only with a button that says so.
  return { user: !!user && (!!pass || (!!go && GO.test(label(go)))), pass: !!pass, mask: passwords.length > 0, go: !!go, targets, method };
}

/** What tells how the click went: the lines of the page and whether there is a way to sign out. */
function loginSignals() {
  const shown = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
  const lines = (document.body?.innerText || '').slice(0, 20000).split('\n').map((l) => l.trim()).filter(Boolean);
  // The whole text of the control: "Newsletter abmelden" is no way to sign out.
  const OUT = /^\s*(abmelden|ausloggen|log ?out|sign ?out)\s*$/i;
  const logout = [...document.querySelectorAll('a, button, input[type=submit], input[type=button], [role=button], [role=menuitem]')]
    .some((el) => shown(el) && [el.innerText || el.value, el.getAttribute('aria-label')].some((label) => OUT.test(label || '')));
  return { lines, logout, ready: document.readyState === 'complete' };
}

module.exports = { findLogin, loginSignals };
