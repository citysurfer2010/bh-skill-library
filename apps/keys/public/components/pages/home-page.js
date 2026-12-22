'use strict';
/**
 *   /              list of the own entries (BHListPage + BHDataTable)
 *   /new           same list + empty form in the side panel
 *   /entries/<id>  same list + entry in the side panel
 *   /log           own usage log
 * Loading standard: navbar and breadcrumb before any request, placeholders until data arrives, links without reload.
 */
(async () => {
  const esc = AppShell.esc;
  const BASE = '/keys';
  const host = document.getElementById('page-host');
  const path = () => location.pathname.slice(BASE.length) || '/';
  const day = (s) => (s ? s.split('-').reverse().join('.') : '');
  const period = (r) => (r.valid_from || r.valid_to ? `${day(r.valid_from) || '…'} – ${day(r.valid_to) || 'heute'}` : '');
  const flats = (r) => r.units.map((u) => u.label).join('; ');
  const autoWord = (r) => (r.locked ? 'Gesperrt' : r.bank ? 'Einzeln' : r.auto ? 'Ja' : 'Nein');
  const autoPill = (r) => `<span class="pill ${r.locked ? 'danger' : r.auto ? 'ok' : 'info'}">${autoWord(r)}</span>`;
  // On the phone the column is off screen: the same word as a second line under the name.
  const nameCell = (r) => `${esc(r.name)}<span class="keys-row-auto">Automatik: ${autoWord(r)}</span>`;
  const LOCKED = {
    wrong_password: 'Das Portal hat dieses Passwort abgelehnt.', account_locked: 'Das Portal hat das Konto gesperrt.',
    approval_timeout: 'Zweimal nacheinander wurde in der Banking-App nicht bestätigt.',
    unclear: 'Der letzte Anmeldeversuch blieb ohne Erfolg oder ohne Antwort.',
  };
  function notices(e) {
    const locked = e.locked ? `<div class="keys-banner" role="status"><span>${LOCKED[e.lock_code] || 'Gesperrt.'} Erst im Portal prüfen, dann ein neues Passwort speichern oder erneut erlauben.</span>
      <button type="button" class="bh-btn bh-btn-sm" data-unlock>Geprüft, erneut erlauben</button></div>` : '';
    const host = e.pending_host ? `<div class="keys-banner" role="status"><span>Dieses Portal meldet sich über <strong>${esc(e.pending_host)}</strong> an. Erlauben?</span>
      <button type="button" class="bh-btn bh-btn-sm" data-allow-host>Erlauben</button></div>` : '';
    return locked + host;
  }
  const clock = (s) => new Date(s).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  /** A bank is signed in only after this click, once. */
  const release = (e) => (e.bank ? `<div class="keys-release"><button type="button" class="bh-btn bh-btn-primary" data-allow-login>Eine Anmeldung erlauben</button>
      <span>Gleich am Handy bestätigen. Es wird nur angesehen.</span>
      ${e.login_allowed_until ? `<span role="status">Erlaubt bis ${clock(e.login_allowed_until)} Uhr, genau einmal.</span>` : ''}</div>` : '');
  const ACTIONS = { allow_login: 'Anmeldung erlaubt', unlock: 'Erneut erlaubt', allow_host: 'Adresse erlaubt', login: 'Anmeldung', show_password: 'Passwort angezeigt', copy_password: 'Passwort kopiert', show_note: 'Notiz angezeigt', copy_note: 'Notiz kopiert', delete: 'Gelöscht' };
  const RESULTS = { open: 'Ausgang offen', ok: 'Erledigt', logged_in: 'Angemeldet', blocked: 'Du musst selbst ran', failed: 'Fehlgeschlagen', denied: 'Abgelehnt', approval_timeout: 'Nicht bestätigt' };
  const CODES = {
    ok: '', open: '', unknown: 'Ausgang unbekannt', account_locked: 'Konto beim Portal gesperrt', too_soon: 'Weniger als 10 Minuten seit dem letzten Versuch',
    locked_account: 'Gesperrt: Konto beim Portal gesperrt', locked_approval: 'Gesperrt: zweimal nicht bestätigt', not_released: 'Anmeldung nicht erlaubt', locked_unclear: 'Gesperrt: letzter Versuch ungeklärt',
    switch_off: 'Automatik ist aus', locked_wrong_password: 'Gesperrt nach falschem Passwort', busy: 'Anmeldung lief schon', captcha: 'Captcha', code: 'Code nötig',
    wrong_password: 'Falsches Passwort', no_form: 'Kein Anmeldeformular', origin_mismatch: 'Weiterleitung auf fremde Adresse', gateway_unavailable: 'Browser-Dienst nicht erreichbar',
    portal_error: 'Fehler im Portal', unreachable: 'Portal nicht erreichbar', insecure_form: 'Unsicheres Anmeldeformular', not_https: 'Nicht über https',
    invalid_url: 'Ungültige Adresse', blocked_address: 'Gesperrte Adresse', double_send: 'Zweites Absenden verhindert', error: 'Fehler im Browser-Dienst',
    not_configured: 'Browser-Dienst nicht eingerichtet', invalid_seal: 'Auftrag nicht lesbar (Schlüssel prüfen)', expired: 'Auftrag abgelaufen',
    wrong_user: 'Falsche Person', replay: 'Auftrag doppelt',
    approval_timeout: 'In der Banking-App nicht bestätigt', approval: 'Bestätigung in der App nötig', qr: 'QR-Code nötig', device_choice: 'Gerät oder Verfahren wählen', bank_busy: 'Eine Bank-Anmeldung lief schon',
    bad_answer: 'Unverständliche Antwort', other: 'Sonstiger Grund', no_key: 'Schlüssel fehlt', no_browser_key: 'Automatik nicht eingerichtet', key_mismatch: 'Anderer Schlüssel',
    decrypt_failed: 'Nicht entschlüsselbar', internal: 'Interner Fehler',
  };

  let rows = []; let page = null; let shown = null; let setup = { vault: true, browser: true };

  async function reload() {
    rows = (await KeysApi.list()).items;
    if (page) page.table.setRows(rows);
  }

  function banner() {
    const text = !setup.vault ? 'Es ist kein Schlüssel eingerichtet. Passwörter können weder gespeichert noch angezeigt werden.'
      : !setup.browser ? 'Das automatische Anmelden ist noch nicht eingerichtet.' : '';
    return text ? `<div class="keys-banner" role="status">${esc(text)}</div>` : '';
  }

  async function list() {
    if (!page || !host.contains(page.root)) {
      page = BHListPage.render(host, {
        title: 'Zugänge', sub: 'Nur für dich sichtbar.', search: { placeholder: 'Zugänge suchen …' }, countLabel: ['Zugang', 'Zugänge'],
        topActions: [{ label: 'Neuer Zugang', primary: true, icon: 'plus', onClick: () => go(`${BASE}/new`) }],
        table: {
          storageKey: 'keys-entries', rowHref: (r) => `${BASE}/entries/${r.id}`, itemLabel: ['Zugang', 'Zugänge'],
          emptyMessage: 'Noch keine Zugänge. Lege mit „Neuer Zugang“ den ersten an.',
          columns: [
            { key: 'name', label: 'Name', width: 240, render: nameCell, sortValue: (r) => r.name }, { key: 'host', label: 'Adresse', width: 220 },
            { key: 'units', label: 'Wohnungen', render: (r) => esc(flats(r)), sortValue: flats },
            { key: 'provider', label: 'Verwalter/Anbieter', width: 180 },
            { key: 'valid_from', label: 'Zeitraum', width: 210, render: (r) => esc(period(r)), sortValue: (r) => r.valid_from },
            { key: 'auto', label: 'Automatik', width: 130, render: autoPill, sortValue: (r) => (r.locked ? 2 : r.auto ? 1 : 0) },
          ],
        },
      });
      page.root.insertAdjacentHTML('afterbegin', banner());
      await reload();
    }
  }

  const close = () => go(`${BASE}/`);

  async function panel(id) {
    if (shown === (id || 'new') && BHSideDrawer.isOpen()) return;
    const entry = id ? await KeysApi.get(id).catch(() => null) : null; // with the user name, for the form
    if (id && !entry) { Toast.error('Diesen Eintrag gibt es nicht.'); close(); return; }
    shown = id || 'new';
    AppShell.crumbs([['BH Keys', `${BASE}/`], [entry ? entry.name : 'Neuer Zugang']]);
    const units = await KeysApi.units().catch(() => ({ available: false, items: [] }));
    const secrets = entry ? `<div class="keys-view">
        ${notices(entry)}
        ${release(entry)}
        <a class="bh-btn" href="${esc(entry.url)}" target="_blank" rel="noopener noreferrer">Portal öffnen</a>
        ${SecretField.html('Passwort', 'password')}${entry.has_note ? SecretField.html('Notiz', 'note') : ''}</div>` : '';
    const o = {
      title: esc(entry ? entry.name : 'Neuer Zugang'), storageKey: 'keys-detail', body: secrets + PortalForm.html(entry),
      onClose: () => { shown = null; if (path() !== '/') close(); },
    };
    if (BHSideDrawer.isOpen()) BHSideDrawer.update(o); else BHSideDrawer.open(o);
    const body = document.querySelector('.bh-sd-panel .bh-sd-body');
    const act = (selector, call) => body.querySelector(selector)?.addEventListener('click', async () => {
      try { await call(); await reload(); shown = null; await panel(entry.id); } catch (e) { Toast.error(e.message); }
    });
    act('[data-allow-login]', () => KeysApi.allowLogin(entry.id));
    act('[data-unlock]', () => KeysApi.unlock(entry.id));
    act('[data-allow-host]', () => KeysApi.allowHost(entry.id, entry.pending_host));
    if (entry) SecretField.bind(body, async (field, copy) => (await KeysApi.reveal(entry.id, field, copy)).value);
    PortalForm.bind(body, entry, {
      units,
      onSaved: async (saved) => { await reload(); shown = null; go(`${BASE}/entries/${saved.id}`); },
      onDelete: async () => { await reload(); close(); },
    });
  }

  async function log() {
    AppShell.crumbs([['BH Keys', `${BASE}/`], ['Protokoll']]);
    AppShell.loading(host, 'Protokoll');
    const items = (await KeysApi.log()).items;
    const when = (s) => new Date(s).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    AppShell.render(host, `<header class="app-topbar"><div><h1>Protokoll</h1><div class="sub">Die letzten 200 Nutzungen deiner Zugänge.</div></div></header>
      ${AppShell.list({
        storageKey: 'keys-log', empty: 'Noch keine Einträge.', rows: items, className: 'keys-log',
        columns: [
          { key: 'at', label: 'Wann', html: (r) => esc(when(r.at)), sortValue: (r) => Date.parse(r.at) }, { key: 'portal_name', label: 'Zugang' },
          { key: 'actor', label: 'Wer' }, { key: 'action', label: 'Was', html: (r) => esc(ACTIONS[r.action] || r.action) },
          { key: 'purpose', label: 'Wofür' }, { key: 'result', label: 'Ergebnis', html: (r) => esc(RESULTS[r.result] || r.result) },
          { key: 'code', label: 'Grund', html: (r) => esc(CODES[r.code] ?? r.code) },
        ],
      })}`);
  }

  async function route() {
    const p = path();
    const m = p.match(/^\/entries\/([^/]+)\/?$/);
    Navbar.render(p === '/log' ? 'log' : 'home', null);
    if (p !== '/new' && !m && BHSideDrawer.isOpen()) { shown = null; BHSideDrawer.close({ silent: true }); }
    if (p === '/log') { page = null; return log(); }
    AppShell.crumbs([['BH Keys', `${BASE}/`], ['Zugänge']]);
    await list();
    if (m) return panel(m[1]);
    if (p === '/new') return panel(null);
    return undefined;
  }
  const failed = (e) => Toast.error(e.message || 'Fehler beim Laden');
  function go(href) { history.pushState(null, '', href); route().catch(failed); }
  AppShell.links(`${BASE}/`, go);
  window.addEventListener('popstate', () => route().catch(failed));
  try {
    Navbar.render('home', null); // navbar at once; the user menu fills in when /api/me answers
    setup = await KeysApi.status().catch(() => setup);
    const pending = route();
    const me = await KeysApi.me();
    Navbar.render(path() === '/log' ? 'log' : 'home', me);
    await pending;
  } catch (e) { failed(e); }
})();
