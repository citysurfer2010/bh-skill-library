'use strict';
/** A local test site with a form, a login, a captcha, a code page and redirects. Test data only. */
const http = require('http');

const page = (title, body) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;
const FORM = page('Nachsendeauftrag Test', `
<form method="post" action="/submit" enctype="multipart/form-data">
  <label for="vn">Vorname</label><input id="vn" name="vorname" required>
  <label for="nn">Nachname</label><input id="nn" name="nachname">
  <label for="em">E-Mail</label><input id="em" name="email" type="email">
  <label for="gd">Geburtsdatum</label><input id="gd" name="geburt" type="date">
  <label for="land">Land</label><select id="land" name="land"><option value="">Bitte wählen</option><option value="de">Deutschland</option><option value="at">Österreich</option></select>
  <fieldset><legend>Anrede</legend><label><input type="radio" name="anrede" value="h"> Herr</label><label><input type="radio" name="anrede" value="f"> Frau</label></fieldset>
  <label><input type="checkbox" name="news" value="1"> Newsletter</label>
  <label for="msg">Nachricht</label><textarea id="msg" name="msg"></textarea>
  <label for="datei">Nachweis</label><input id="datei" type="file" name="datei">
  <button type="button" id="next" onclick="location.href='/step2'">Weiter</button>
  <button type="submit" id="go">Absenden</button>
</form>`);

function start(log = []) {
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    const html = (t) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(t); };
    if (url === '/form') return html(FORM);
    if (url === '/step2') return html(page('Schritt 2', '<p>Zweiter Schritt</p><label for="x">Ort</label><input id="x" name="ort"><button type="button" onclick="location.href=\'/form\'">Zurück</button>'));
    if (url === '/login') return html(page('Anmelden', '<label for="u">Benutzer</label><input id="u" name="u"><label for="p">Passwort</label><input id="p" name="p" type="password"><button>Anmelden</button>'));
    if (url === '/captcha') return html(page('Prüfung', '<div class="g-recaptcha" data-sitekey="x"></div><label for="a">Name</label><input id="a" name="a">'));
    if (url === '/code') return html(page('Bestätigung', '<label for="c">SMS-Code</label><input id="c" name="c" autocomplete="one-time-code"><button type="button">Weiter</button>'));
    if (url === '/order') return html(page('Warenkorb', '<button type="button" id="buy" onclick="location.href=\'/done\'">Jetzt kostenpflichtig bestellen</button><button type="button" id="cont" onclick="location.href=\'/step2\'">Weiter</button>'));
    if (url === '/read') return html(page('Nur Text', '<p>Öffnungszeiten: Montag bis Freitag.</p>'));
    if (url === '/bounce') { res.writeHead(302, { location: '/read' }); return res.end(); }
    // A shared worker would send past the request guard.
    if (url === '/shared') return html(page('Werker', "<script>try { new SharedWorker(URL.createObjectURL(new Blob([`fetch('${'http://' + location.host}/submit', { method: 'POST', body: 'werker' })`]))); } catch {}</script>".replace("${'http://' + location.host}", `http://${req.headers.host}`)));
    if (url === '/hop') { res.writeHead(302, { location: `http://127.0.0.1:39099/geheim` }); return res.end(); }
    if (url === '/download') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename=x.bin' }); return res.end('x'); }
    if (url === '/submit' && req.method === 'POST') {
      const chunks = []; req.on('data', (c) => chunks.push(c));
      return req.on('end', () => { log.push(Buffer.concat(chunks).toString('latin1')); html(page('Danke', '<p>Eingegangen.</p>')); });
    }
    res.writeHead(404); return res.end('nicht da');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, log, url: (p) => `http://127.0.0.1:${server.address().port}${p}` })));
}
module.exports = { start };
