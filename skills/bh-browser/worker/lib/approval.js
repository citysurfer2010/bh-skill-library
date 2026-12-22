'use strict';
/**
 * "Confirm in your banking app" (bank entries only). The service only looks and waits for the person: it confirms,
 * enters, chooses and presses nothing. A code field, captcha or QR code ends as blocked, as does choosing a device.
 */
const { collect } = require('./page-model');
const { detect } = require('./blockers');
const { Stop, failed, look, stateOf, LOCKED, WRONG, MAINTENANCE } = require('./login-outcome');

const APPROVAL_MS = () => Math.min(Number(process.env.APPROVAL_WAIT_MS) || 180_000, 180_000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CONFIRM = '(bestätig|freigeb|freizugeb|genehmig|gib\\w* [^.?!]{0,20}frei)';
const APP = '(in|mit|über) (der |ihrer |unserer |deiner )?[\\wäöü-]*app(?![a-zäöü])';
const PHONE = '(auf|mit) (ihrem|deinem) (smartphone|handy|mobilgerät|mobiltelefon)';
const any = (...parts) => new RegExp(parts.join('|'), 'i');
/** About the sign-in itself: counts even when the page already offers to sign out. */
const ABOUT_LOGIN = any(`(anmeldung|login|zugriff)[^.?!]{0,60}${CONFIRM}`, `${CONFIRM}[^.?!]{0,30}(anmeldung|login|zugriff)`, 'approve [^.?!]{0,30}(login|sign[- ]?in)');
/** Waiting for the app or the phone, or push wording: only while there is no way to sign out yet. */
const APP_WORDS = any(`${CONFIRM}[^.?!]{0,80}(${APP}|${PHONE})`, `(${APP}|${PHONE})[^.?!]{0,80}${CONFIRM}`, 'approve [^.?!]{0,60}(app|phone|device)', 'confirm [^.?!]{0,60}in (your|the) app',
  'wartet? auf (ihre )?(freigabe|bestätigung)', 'push-?tan', 'secure ?go', 'push-?(nachricht|mitteilung)');
const CHOOSE = /(wählen sie|bitte wählen|wähle)[^.?!]{0,60}(gerät|verfahren|methode|smartphone)|(gerät|verfahren|freigabemethode)[^.?!]{0,30}(wählen|auswählen)|wie möchten sie[^?]{0,60}(bestätigen|freigeben)|(choose|select) (a |your )?(device|method)/i;
const QR = /qr-?code|photo-?tan|foto-?tan|flicker|chip-?tan|farbcode|grafik[^.?!]{0,30}scan/i;
const REJECTED = /(freigabe|anmeldung|bestätigung|login|anfrage)[^.?!]{0,60}(abgelehnt|abgebrochen|abgelaufen|nicht (erteilt|bestätigt|freigegeben|erfolgt)|fehlgeschlagen)|zeit(limit)? (ist )?(abgelaufen|überschritten)/i;

// Banks call the password PIN and the name "Anmeldename": the general words (login-outcome.js) do not cover that.
const WRONG_PIN = /(pin|anmeldename|legitimations-?id|zugangsnummer)[^.?!]{0,60}(falsch|ungültig|nicht korrekt)|(falsche[sr]?|ungültige[sr]?) (pin|anmeldename)/i;

/** A visible field that asks for a code (any type), and whether there is any field to type into at all. */
function inputs() {
  const shown = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
  const all = [...document.querySelectorAll('input, textarea')].filter((el) => !el.disabled && shown(el) && ['text', 'tel', 'number', 'password', 'textarea'].includes(el.type));
  const hint = (el) => [el.name, el.id, el.autocomplete, el.getAttribute('aria-label'), el.placeholder, ...[...(el.labels || [])].map((l) => l.innerText)].join(' ');
  return { code: all.some((el) => /(^|[^a-z])(i|m|push|chip|photo|sms)?tan([^a-z]|$)|code|otp|one-time|freigabenummer|einmal/i.test(hint(el))), any: all.some((el) => !/such|search/i.test(hint(el)) && el.type !== 'password') };
}

const textOf = (lines) => lines.join(' ');
const freshOf = (before, now) => { const old = new Set(before.lines); return textOf(now.lines.filter((l) => !old.has(l))); };
const asksForApproval = (before, now) => {
  // A sentence that stood on the login page already counts once the mask is gone.
  const text = now.found.mask ? freshOf(before, now) : textOf(now.lines);
  return ABOUT_LOGIN.test(text) || (!(now.logout && !before.logout) && APP_WORDS.test(text));
};

/** Captcha, QR code, device choice or anything to type in: the person's business, never ours. */
async function refuseOwnSteps(h, before, now, asking) {
  const signedOutButton = now.logout && !before.logout;
  const fresh = freshOf(before, now);
  const { signals } = await look(h.page, collect, { maxText: 1500 });
  if (detect({ ...signals, password: false, codeField: false, codeLabels: [] })?.kind === 'captcha') throw new Stop('blocked', 'captcha');
  if (signedOutButton) return;
  if (CHOOSE.test(fresh)) throw new Stop('blocked', 'device_choice');
  if (QR.test(fresh) && (!now.found.mask || asking)) throw new Stop('blocked', 'qr');
  const fields = await look(h.page, inputs);
  if ((fields.code && (!now.found.mask || /tan|code/i.test(fresh))) || (asking && !now.found.mask && fields.any)) throw new Stop('blocked', 'code');
}

/** After the password, on every look at the page → true when it asks for the approval in the app. */
function approvalGate(h, before, onPortal) {
  return async () => {
    onPortal();
    const now = await stateOf(h);
    const fresh = freshOf(before, now);
    // A rejected password or a locked account is worded by the normal outcome.
    if (LOCKED.test(fresh) || (now.found.mask && WRONG.test(fresh))) return false;
    if (now.found.mask && WRONG_PIN.test(fresh)) throw failed('wrong_password');
    const asking = asksForApproval(before, now);
    await refuseOwnSteps(h, before, now, asking);
    return asking;
  };
}

/** Waits for the person, at most 3 minutes. Returns when signed in, else throws. */
async function awaitApproval(h, before, checkAnswer, onPortal, stableMs) {
  const end = Date.now() + APPROVAL_MS();
  const waiting = await stateOf(h);
  let since = null; let address = '';
  for (;;) {
    await sleep(400);
    checkAnswer(h); onPortal();
    const now = await stateOf(h); const text = textOf(now.lines);
    if (LOCKED.test(freshOf(waiting, now))) throw failed('account_locked');
    // A PIN or name refused only now is a wrong password, whatever else the page says about the approval. Without the
    // login mask only what appeared after the request for the approval counts (help texts of that page do not).
    const refusal = freshOf(now.found.mask ? before : waiting, now);
    if (WRONG.test(refusal) || WRONG_PIN.test(refusal)) throw failed('wrong_password');
    if (REJECTED.test(freshOf(before, now))) throw new Stop('approval_timeout');
    if (MAINTENANCE.test(freshOf(waiting, now))) throw failed('portal_error');
    const asking = asksForApproval(before, now);
    await refuseOwnSteps(h, before, now, asking);
    if (asking) since = null;
    else if (since === null || now.url !== address) { since = Date.now(); address = now.url; }
    else if (now.ready && Date.now() - since >= stableMs) {
      // Back at the login mask: the approval was not given.
      if (now.found.mask) throw new Stop('approval_timeout');
      const proof = (now.logout && !before.logout) || now.url !== waiting.url || [...now.cookies].some(([k, v]) => waiting.cookies.get(k) !== v);
      if (proof && text) return;
    }
    if (Date.now() > end) { if (asking || now.found.mask) throw new Stop('approval_timeout'); throw failed('unknown'); }
  }
}

module.exports = { approvalGate, awaitApproval, APPROVAL_MS };
