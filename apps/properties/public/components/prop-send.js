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
      return { tone: 'bad', text: `${way}: ${d.state === 'unklar' ? 'Ausgang unklar' : d.state === 'angehalten' ? 'Angehalten' : 'Nicht gesendet'}. ${d.error || ''}`.trim() };
    });
    const has = (state) => live.some((d) => d.state === state);
    const kind = s.status === 'Verworfen' ? 'discarded' : has('läuft') ? 'running' : has('unklar') ? 'unclear' : has('angehalten') ? 'held' : ['Versendet', 'Zugestellt'].includes(s.status) ? 'sent' : has('fehlgeschlagen') ? 'failed' : 'open';
    return { kind, lines, number: s.number };
  }

  /** ship: null (not handed over), { loading }, { error, number } or summary(); → what the step shows. */
  function card(ship, letter) {
    const list = (lines) => (lines.length ? `<ul class="pr-nk-ways" role="status">${lines.map((l) => `<li class="${l.tone ? `is-${l.tone}` : ''}">${esc(l.text)}</li>`).join('')}</ul>` : '');
    const note = (text) => `<p class="pr-muted">${esc(text)}</p>`;
    if (!ship) return { info: note('Noch nicht verschickt.'), action: 'send' };
    if (ship.loading) return { info: note('Versandstand wird geladen …'), action: 'send', off: true };
    if (ship.error) return { info: PropUI.hint(ship.error, 'warning'), action: open(ship.number || letter.shipment, 'Sendung in BH Versand öffnen') };
    const link = `<p>${open(ship.number, `Sendung ${ship.number} in BH Versand`, 'pr-link')}</p>`;
    if (ship.kind === 'running') return { info: `<p role="status"><strong>Wird versendet …</strong></p>${list(ship.lines)}`, action: open(ship.number, 'Sendung in BH Versand öffnen') };
    if (ship.kind === 'sent') return { info: list(ship.lines), action: open(ship.number, 'Sendung in BH Versand öffnen') };
    if (ship.kind === 'unclear') return { info: `${list(ship.lines)}${note('Erst in BH Versand beim Anbieter nachsehen. Nichts wird von selbst wiederholt.')}`, action: open(ship.number, 'In BH Versand klären') };
    if (ship.kind === 'held') return { info: list(ship.lines), action: open(ship.number, 'In BH Versand ansehen') };
    if (ship.kind === 'failed') return { info: `${list(ship.lines)}${note('„Jetzt verschicken“ versucht nur, was noch nicht raus ist.')}${link}`, action: 'send' };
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

  function body(q, quote, shipment, caseRef) {
    const letter = q.letter; const emails = q.emails;
    const way = (name, label, on) => `<button type="button" class="bh-btn" data-send-way="${name}" aria-pressed="${on}">${label}</button>`;
    const postage = letter ? q.postage_cents : 0;
    const unknown = letter && (postage === null || quote.balance_cents === null);
    const rest = unknown ? null : (quote.balance_cents ?? 0) - postage;
    const problems = [...q.problems, ...(!emails.length && !letter ? ['Kein Versandweg gewählt oder nichts mehr zu senden.'] : []), ...(unknown ? ['Porto oder Guthaben sind nicht abrufbar: Post ist gesperrt.'] : []), ...(letter && !unknown && rest < 0 ? [`Das Guthaben reicht nicht: es fehlen ${euro(-rest)}.`] : [])];
    const people = [...emails.map((m) => `<div>E-Mail an ${esc(m.name)} &lt;${esc(m.email)}&gt;</div>`), ...(letter ? [`<div>${esc(REGISTERED[q.registered] || 'Brief')} an ${esc(letter.name)}, ${esc(letter.address)}</div>`] : [])].join('');
    const money = letter ? `<dl><dt>Porto</dt><dd>${postage === null ? 'nicht abrufbar' : esc(euro(postage))}</dd><dt>Guthaben</dt><dd>${quote.balance_cents === null ? 'nicht abrufbar' : esc(euro(quote.balance_cents))}</dd>${unknown || rest < 0 ? '' : `<dt>Guthaben danach</dt><dd>${esc(euro(rest))}</dd>`}</dl>` : '<p>Kein Porto.</p>';
    const html = `<div class="pr-ways" role="group" aria-label="Weg">${way('email', 'E-Mail', emails.length > 0)}${way('post', 'Post', !!letter)}${way('registered', 'Einwurf-Einschreiben', !!letter && q.registered !== 'none')}</div>
      ${people}${emails.length ? `<div><strong>Betreff:</strong> ${esc(q.subject)}</div><div class="pr-nk-mail${q.body_html ? '' : ' is-plain'}" tabindex="0">${q.body_html || esc(q.body)}</div>` : ''}
      <p class="pr-muted">Anhang: ${q.files.map((f) => `<a class="pr-link" href="/dispatch/api${one(shipment)}/attachments/${f.id}/file" target="_blank" rel="noopener">${esc(f.name)}</a> (${f.pages} ${f.pages === 1 ? 'Seite' : 'Seiten'})`).join(', ')}</p>
      ${money}${problems.map((t) => PropUI.hint(t, 'blocking')).join('')}${letter && (rest < 0 || unknown) ? '<p><a class="pr-link" href="/dispatch/credit">Guthaben aufladen</a></p>' : ''}
      ${caseRef ? `<p class="pr-muted">Der Vorgang ${esc(caseRef)} wird auf „Versendet“ gesetzt.</p>` : ''}<p>${open(shipment, 'In BH Versand bearbeiten', 'pr-link')}</p>`;
    return { html, blocked: problems.length > 0 };
  }

  const quoteOf = async (number) => {
    const quote = await api('POST', '/preview', { numbers: [number] });
    return { quote, q: quote.items[0] };
  };

  /**
   * The confirmation of one handed-over shipment. onStarted(run id) once BH Versand has taken the run over;
   * onClose() whenever the dialog is gone.
   */
  async function confirm(number, { onStarted, onClose }) {
    let { quote, q } = await quoteOf(number);
    const caseRef = (await api('GET', `${one(number)}/case`).catch(() => ({}))).ref || '';
    let dialog; let blocked = false;
    const draw = () => {
      const out = body(q, quote, number, caseRef);
      blocked = out.blocked;
      dialog.querySelector('.bh-modal-body').innerHTML = out.html;
      dialog.querySelector('[type=submit]').disabled = blocked;
    };
    /** The ways are chosen here; BH Versand saves them and prices anew. */
    async function toggle(name) {
      const s = await api('GET', one(number));
      const patch = { version: s.version };
      if (name === 'email') patch.email_on = !s.email_on;
      if (name === 'post') {
        patch.post_on = !s.post_on;
        // the same rule as in BH Versand: its usual kind, and proof of receipt above its limit
        if (patch.post_on) { const usual = await api('GET', '/settings'); patch.registered = usual.registered === 'none' && s.amount_cents > usual.threshold_cents ? 'einwurf' : usual.registered; }
      }
      if (name === 'registered') Object.assign(patch, s.post_on && s.registered !== 'none' ? { registered: 'none' } : { post_on: true, registered: 'einwurf' });
      await api('PATCH', one(number), patch);
      ({ quote, q } = await quoteOf(number));
    }
    BHModal.open({ title: 'Jetzt verschicken', submitLabel: 'Verbindlich versenden', busyLabel: 'Wird geprüft …', body: '',
      onOpen: (d) => {
        dialog = d; d.classList.add('pr-send'); draw();
        d.addEventListener('close', onClose);
        d.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-send-way]');
          if (!b || b.disabled) return;
          d.querySelectorAll('[data-send-way], [type=submit]').forEach((x) => { x.disabled = true; });
          try { await toggle(b.dataset.sendWay); } catch (x) { Toast.show(x.message, 'error'); }
          draw();
          d.querySelector(`[data-send-way="${b.dataset.sendWay}"]`)?.focus();
        });
      },
      onSubmit: async () => {
        if (blocked) throw new Error('So kann noch nicht versendet werden.');
        // checked for exactly the version shown, then sent with the version the check returned
        const checked = await api('POST', `${one(number)}/review`, { version: q.version, reviewed: true });
        q.version = checked.version;
        const run = await api('POST', '/send', { items: [{ number, version: checked.version }], channels: ['email', 'post'] });
        onStarted(run.run);
      } });
  }

  return { load, card, confirm, watch, record, markCase };
})();
