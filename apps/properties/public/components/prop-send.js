'use strict';
/**
 * "Jetzt verschicken": one button, one confirmation. The letter is handed to BH Versand, marked as checked and sent through the
 * routes of BH Versand that exist only for a signed-in person in the browser (/dispatch/api, same origin, same session). Nothing
 * here goes server to server or through a tool. BH Versand keeps all its checks and sends each way only once.
 */
window.PropSend = (() => {
  const { esc, euro, date } = PropUI;
  const REGISTERED = { einwurf: 'Einwurf-Einschreiben', einschreiben: 'Einschreiben' };
  const WAY = { email: 'E-Mail', post: 'Post' };

  async function api(method, path, body) {
    let r;
    try { r = await fetch(`/dispatch/api${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) }); } catch { throw new Error('BH Versand ist gerade nicht erreichbar'); }
    const data = (r.headers.get('content-type') || '').includes('application/json') ? await r.json().catch(() => null) : null;
    if (!r.ok || !data) throw Object.assign(new Error(data?.error || `BH Versand antwortet nicht (${r.status})`), { status: r.status, data });
    return data;
  }
  const one = (n) => `/shipments/${encodeURIComponent(n)}`;
  const page = (n) => `/dispatch/s/${encodeURIComponent(n)}`;
  const open = (n, text, cls = 'bh-btn bh-btn-primary') => `<a class="${cls}" href="${esc(page(n))}">${esc(text)}</a>`;
  const berlin = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(new Date(iso));

  /** What BH Versand says about a shipment: the ways as they stand, and what can be done. */
  function summary(s) {
    const live = s.deliveries.filter((d) => d.state !== 'storniert' && d.state !== 'geplant');
    const lines = live.map((d) => {
      const way = WAY[d.channel];
      if (d.state === 'gesendet' || d.state === 'zugestellt') return { tone: 'ok', text: `${way}: ${d.state === 'zugestellt' ? `Zugestellt am ${date(berlin(d.delivered_at))}` : `Versendet am ${date(berlin(d.sent_at))}`}` };
      if (d.state === 'läuft') return { tone: '', text: `${way}: Wird versendet …` };
      return { tone: 'bad', text: `${way}${d.to_address ? ` an ${d.to_address}` : ''}: ${d.state === 'unklar' ? 'Ausgang unklar' : d.state === 'angehalten' ? 'Angehalten' : 'Nicht gesendet'}. ${d.error || ''}`.trim() };
    });
    const has = (state) => live.some((d) => d.state === state);
    const kind = s.status === 'Verworfen' ? 'discarded' : has('läuft') ? 'running' : has('unklar') ? 'unclear' : has('angehalten') ? 'held' : ['Versendet', 'Zugestellt'].includes(s.status) ? 'sent' : has('fehlgeschlagen') ? 'failed' : 'open';
    return { kind, lines, number: s.number };
  }

  /** ship: null (not handed over), { loading }, { error, number } or summary(); → what the step shows. */
  function card(ship, letter) {
    const list = (lines) => (lines.length ? `<ul class="pr-nk-ways" role="status">${lines.map((l) => `<li class="${l.tone ? `is-${l.tone}` : ''}">${esc(l.text)}</li>`).join('')}</ul>` : '');
    const note = (text) => `<p class="pr-muted">${esc(text)}</p>`;
    if (!ship) return { info: PropUI.hint('Noch nicht verschickt. Porto und Kosten werden vor dem Senden angezeigt. Gesendet wird erst nach der Bestätigung.', 'info'), action: 'send' };
    if (ship.loading) return { info: note('Versandstand wird geladen …'), action: 'send', off: true };
    if (ship.error) return { info: PropUI.hint(ship.error, 'warning'), action: open(ship.number || letter.shipment, 'Sendung in BH Versand öffnen') };
    const link = `<p>${open(ship.number, `Sendung ${ship.number} in BH Versand`, 'pr-link')}</p>`;
    if (ship.kind === 'running') return { info: `<p role="status"><strong>Wird versendet …</strong></p>${list(ship.lines)}`, action: open(ship.number, 'Sendung in BH Versand öffnen') };
    if (ship.kind === 'sent') return { info: list(ship.lines), action: open(ship.number, 'Sendung in BH Versand öffnen') };
    if (ship.kind === 'unclear') return { info: `${list(ship.lines)}${note('Erst in BH Versand beim Anbieter nachsehen. Nichts wird von selbst wiederholt.')}`, action: open(ship.number, 'In BH Versand klären') };
    if (ship.kind === 'held') return { info: list(ship.lines), action: open(ship.number, 'In BH Versand ansehen') };
    if (ship.kind === 'failed') return { info: `${list(ship.lines)}${note('Ein neuer Versuch nimmt nur, was noch nicht raus ist.')}${link}`, action: 'send' };
    if (ship.kind === 'discarded') return { info: note('Die Sendung wurde in BH Versand verworfen.'), action: 'send' };
    return { info: `${list(ship.lines)}${note(ship.lines.length ? 'Ein Weg ist noch offen.' : 'Liegt in BH Versand, noch nicht gesendet.')}${link}`, action: 'send' };
  }

  const load = async (number) => summary(await api('GET', one(number)));

  /** The case follows once the person has sent; a refusal there is said, the post is out anyway. */
  async function markCase(number) {
    try { if ((await api('GET', `${one(number)}/case`)).can_mark) await api('POST', `${one(number)}/case/sent`, {}); } catch (e) { Toast.show(`Vorgang nicht auf „Versendet“ gesetzt: ${e.message}`, 'error'); }
  }

  /** What BH Versand reports as sent goes into the statement once; a date typed by hand stays. */
  async function record(statement, number) {
    const sent = (await api('GET', one(number))).deliveries.filter((d) => d.state === 'gesendet' || d.state === 'zugestellt');
    if (!sent.length || statement.sent_on) return false;
    await PropApi.delivery(statement.number, { version: statement.version, sent_on: berlin(sent.map((d) => d.sent_at).sort()[0]), sent_via: sent.some((d) => d.channel === 'post') ? 'post' : 'email' });
    return true;
  }

  /** Follows a run of BH Versand to its end. → '' or what went wrong, in plain words */
  async function watch(id, alive) {
    for (let misses = 0; alive();) {
      let run = null;
      try { run = await api('GET', `/run?id=${encodeURIComponent(id)}`); } catch { misses += 1; }
      if (misses > 4) return 'Der Stand ist nicht abrufbar. Bitte die Seite neu laden.';
      if (run && run.phase === 'failed') return `Nicht versendet: ${run.error}${run.missing_cents ? ` Es fehlen ${euro(run.missing_cents)}.` : ''}`;
      if (run && run.phase === 'lost') return 'BH Versand wurde neu gestartet. Was nicht als versendet dasteht, ist nicht rausgegangen.';
      if (run && run.phase === 'done') return run.skipped?.length ? 'Während des Versands geändert und deshalb nicht gesendet. Bitte erneut verschicken.' : '';
      await new Promise((r) => setTimeout(r, 1000));
    }
    return '';
  }

  return { api, one, open, REGISTERED, load, summary, card, watch, record, markCase };
})();
