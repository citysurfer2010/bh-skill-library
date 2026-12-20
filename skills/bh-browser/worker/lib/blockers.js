'use strict';
/** Pages where the person has to act herself: login, captcha, SMS or TAN code. The browser never goes on there. */
const MESSAGES = {
  login: 'Hier musst du selbst ran: Die Seite verlangt eine Anmeldung. Passwörter gibt der Browser nie ein.',
  captcha: 'Hier musst du selbst ran: Die Seite zeigt eine Sicherheitsabfrage (Captcha).',
  code: 'Hier musst du selbst ran: Die Seite verlangt einen Code (SMS, TAN oder Authenticator).',
};
const CAPTCHA_TEXT = /ich bin kein roboter|i'?m not a robot|are you a human|captcha eingeben|sicherheitsabfrage/i;
const CODE_LABEL = /(^|[^a-z])(sms|tan|otp|2fa|mtan|pushtan|einmalcode|einmalpasswort|bestätigungscode|verifizierungscode|sicherheitscode|authenticator|one.?time)([^a-z]|$)/i;

/** @param {{password:boolean, captcha:boolean, codeField:boolean, codeLabels:string[], text:string}} s signals from the page */
function detect(s) {
  let kind = null;
  if (s.captcha || CAPTCHA_TEXT.test(s.text || '')) kind = 'captcha';
  else if (s.codeField || (s.codeLabels || []).some((l) => CODE_LABEL.test(l))) kind = 'code';
  else if (s.password) kind = 'login';
  return kind ? { kind, message: MESSAGES[kind] } : null;
}

module.exports = { detect, MESSAGES };
