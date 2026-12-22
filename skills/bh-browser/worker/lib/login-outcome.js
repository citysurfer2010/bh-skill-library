'use strict';
/**
 * How the login ended. Success needs proof: the password was answered, the mask stayed away and there is a positive
 * sign (a way to sign out, a new address or a new session cookie). Texts count only when they were not there before
 * the click. When in doubt the answer is "unknown".
 */
const { loginSignals, findLogin } = require('./login-page');

const L = '[^.?!\\n]{0,60}';
const WRONG = new RegExp(`(passwort|kennwort|zugangsdaten|anmeldedaten|benutzername|benutzerdaten|e-?mail|anmeldung|login|zugang)${L}(falsch|ungültig|nicht korrekt|inkorrekt|fehlgeschlagen|nicht erfolgreich|stimm\\w+ nicht|nicht bekannt|unbekannt)|(falsche[sr]?|ungültige[sr]?)\\s+(passwort|kennwort|benutzername|zugangsdaten|anmeldedaten)|(invalid|incorrect|wrong)${L}(password|username|credentials|login)|login failed`, 'i');
const LOCKED = new RegExp(`(konto|zugang|account|benutzer)${L}(gesperrt|blockiert|locked)(?![^.\\n]*\\?)`, 'i');
const MAINTENANCE = /wartungsarbeiten|wartungsmodus|wird (zurzeit |derzeit )?gewartet|(vorübergehend|momentan|derzeit) nicht (verfügbar|erreichbar)|under maintenance/i;
const CODE = /(bestätigungs|sicherheits|verifizierungs|einmal)code|code[^.\n]{0,40}(gesendet|geschickt|zugeschickt)|zwei-?faktor|authenticator/i;
const WAIT_MS = () => Number(process.env.LOGIN_WAIT_MS || 20_000);
const STABLE_MS = () => Number(process.env.LOGIN_STABLE_MS || 1500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Stop extends Error { constructor(state, reason, blockedHost) { super(reason); this.state = state; this.reason = reason; this.blockedHost = blockedHost; } }
const failed = (reason, blockedHost) => new Stop('failed', reason, blockedHost);

/** evaluate that survives a navigation happening at the same moment. */
async function look(page, fn, arg) {
  for (let i = 0; ; i++) {
    try { return await page.evaluate(fn, arg); } catch {
      if (i === 5) throw failed('error');
      await page.waitForLoadState('domcontentloaded').catch(() => {}); await sleep(200);
    }
  }
}
async function cookiesOf(h) {
  const all = await h.context.cookies();
  return new Map(all.filter((c) => c.httpOnly || c.expires === -1).map((c) => [`${c.name}|${c.domain}|${c.path}`, c.value]));
}
/** The state of the page at this moment. */
async function stateOf(h) {
  const signals = await look(h.page, loginSignals); const found = await look(h.page, findLogin);
  return { ...signals, found, url: h.page.url().replace(/#$/, ''), cookies: await cookiesOf(h) };
}
const freshText = (before, now) => { const old = new Set(before.lines); return now.lines.filter((l) => !old.has(l)).join('\n'); };
/** Only a way to sign out that was not there before the click says anything. */
const newLogout = (before, now) => now.logout && !before.logout;
const positive = (before, now) => newLogout(before, now) || now.url !== before.url || [...now.cookies].some(([k, v]) => before.cookies.get(k) !== v);

function checkAnswer(h) {
  const { flags, answer, blockedHost } = h.net;
  if (flags.foreign) throw failed('origin_mismatch', blockedHost);
  if (flags.leak || flags.redirect) throw failed('insecure_form');
  if (answer === 401 || answer === 403) throw failed('wrong_password');
  if (answer === 429 || answer >= 500 || h.status === 429 || h.status >= 500) throw failed('portal_error');
  // The page tried to send the password a second time: that was dropped, how the first one ended is unknown.
  if (h.page.url().startsWith('chrome-error:')) throw failed(flags.again ? 'double_send' : 'unreachable');
}
/** A refusal the page words: the mask (still there) or a page without any way to sign out. */
function checkText(fresh) {
  if (LOCKED.test(fresh)) throw failed('account_locked');
  if (MAINTENANCE.test(fresh)) throw failed('portal_error');
}

/** After the name of a two-step login: waits for the password field. */
async function awaitPassword(h, before, check) {
  const end = Date.now() + WAIT_MS();
  for (;;) {
    await sleep(300);
    checkAnswer(h); await check();
    const now = await stateOf(h); const fresh = freshText(before, now);
    if (now.found.pass) return;
    checkText(fresh);
    if (WRONG.test(fresh)) throw failed('wrong_password');
    if (Date.now() > end) throw failed('unknown');
  }
}

/** After the password was sent: returns when signed in, else throws. check() refuses captcha, code and other hosts. */
async function awaitResult(h, before, check, gate) {
  const end = Date.now() + WAIT_MS();
  // A bank page may show the request for the approval a moment after the mask: success has to hold longer there.
  const stable = gate ? 2 * STABLE_MS() : STABLE_MS();
  let gone = null; let address = '';
  for (;;) {
    await sleep(250);
    checkAnswer(h);
    if (gate && await gate()) return 'approval';
    await check();
    const now = await stateOf(h); const fresh = freshText(before, now);
    const pending = h.net.sends > 0 && h.net.answer === undefined;
    if (!pending && now.ready) {
      if (now.found.mask) {
        gone = null; checkText(fresh);
        if (WRONG.test(fresh)) throw failed('wrong_password');
      } else {
        if (gone === null || now.url !== address) { gone = Date.now(); address = now.url; }
        if (Date.now() - gone >= stable) {
          if (!newLogout(before, now)) {
            checkText(fresh);
            if (WRONG.test(fresh)) throw failed('unknown');
          }
          if (positive(before, now)) return 'signed';
        }
      }
    }
    if (Date.now() > end) throw failed('unknown');
  }
}

module.exports = { Stop, failed, look, stateOf, awaitPassword, awaitResult, checkAnswer, CODE, MAINTENANCE, LOCKED, WRONG, STABLE_MS };
