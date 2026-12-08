'use strict';
/** One conversation: live text, tool activity, cards and steps. The server's state is the truth after every run. */
window.ZottelChat = (() => {
  const BASE = window.APP_BASE; const esc = (s) => AppShell.esc(s);

  async function api(method, url, body) {
    const r = await fetch(`${BASE}/api${url}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error(data?.error || 'Das hat nicht geklappt');
    return data;
  }

  function start(host, { chatId, me, onChange }) {
    let id = chatId; let events = null; let live = null; let open = 0; let busy = false; let mode = 'do'; let happyTimer; let againTimer; let stopping = false; let first = true; let loading = null; let queue = []; let lastSeq = 0; let reconnect;
    const SUGGEST = ['Was steht heute an?', 'Fasse meine neuen Mails zusammen', 'Wann fährt die nächste Bahn?'];
    host.innerHTML = `<div class="zt-page"><header class="zt-head"><span class="zt-mini" data-figure></span><h1 class="zt-title">Zottel</h1><span class="zt-spacer"></span><div class="zt-seg" role="group" aria-label="Modus"><button type="button" data-mode="do" title="Zottel darf nach deiner Bestätigung etwas ändern">Machen</button><button type="button" data-mode="look" title="Zottel liest nur, nichts wird geändert">Nur schauen</button></div><button type="button" class="bh-btn" data-del hidden>Löschen</button></header><div class="zt-log" role="log" aria-live="off" aria-label="Gespräch" tabindex="0"></div><button type="button" class="bh-btn zt-latest" data-latest hidden>Zum Neuesten</button><div class="zt-sr" data-said aria-live="polite"></div><div class="zt-steps" hidden></div><p class="zt-look" hidden>Nur schauen: Zottel liest nur und ändert nichts.</p><div class="zt-status" role="status" aria-live="polite"></div><p class="zt-note" role="alert" hidden></p><div class="zt-files" hidden></div><form class="zt-composer"><input type="file" data-file multiple hidden accept="image/*,.pdf,.docx,.xlsx,.txt,.csv"><button type="button" class="bh-btn zt-attach" data-attach aria-label="Datei oder Foto hinzufügen" title="Datei oder Foto hinzufügen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button><textarea rows="1" aria-label="Nachricht an Zottel" placeholder="Was liegt an?"></textarea><button type="submit" class="bh-btn bh-btn-primary" data-send>Senden</button></form></div>`;
    const $ = (s) => host.querySelector(s);
    const log = $('.zt-log'); const input = $('textarea'); const note = $('.zt-note'); const send = $('[data-send]');
    const figure = (mood) => { $('[data-figure]').innerHTML = ZottelFigure.html(mood); log.querySelectorAll('[data-big-figure]').forEach((b) => { b.innerHTML = ZottelFigure.html(mood); }); };
    let pinned = true; let lastTop = 0;
    const atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    const showLatest = () => { $('[data-latest]').hidden = pinned || log.scrollHeight - log.scrollTop - log.clientHeight < 160; };
    const toBottom = (force) => { if (force) pinned = true; if (pinned) { log.scrollTop = log.scrollHeight; lastTop = log.scrollTop; } showLatest(); };
    log.addEventListener('scroll', () => { if (atEnd()) pinned = true; else if (log.scrollTop < lastTop - 2) pinned = false; lastTop = log.scrollTop; showLatest(); }, { passive: true });
    const thinking = ZottelThinking.create(log, { esc, figure: ZottelFigure.html, onFrame: toBottom });
    const endLive = () => { live?.end(); live = null; };
    let statusTimer;
    const status = (text, fade) => { clearTimeout(statusTimer); const box = $('.zt-status'); box.textContent = text || ''; if (fade) statusTimer = setTimeout(() => { box.textContent = ''; }, 2500); };
    const warn = (m) => { note.textContent = m || ''; note.hidden = !m; };
    let files = null; const filesBusy = () => !!files?.busy();
    function refreshControls() {
      send.textContent = stopping ? 'Hält an …' : busy ? 'Stopp' : 'Senden'; send.disabled = stopping || (!busy && filesBusy());
      $('[data-attach]').disabled = open > 0 || busy; input.placeholder = open ? 'ja, nein oder Änderung' : 'Was liegt an?';
      host.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
      $('[data-del]').hidden = !id; $('.zt-look').hidden = mode !== 'look'; host.classList.toggle('zt-working', busy);
    }
    function hello() {
      log.innerHTML = `<div class="zt-hello"><div class="zt-big" data-big-figure>${ZottelFigure.html('idle')}</div><h2>Hallo ${esc((me.name || '').split(' ')[0])}, was liegt an?</h2><div class="zt-suggest" data-quick></div></div>`; ZottelQuick.fill(log.querySelector('[data-quick]'), SUGGEST);
    }
    const { bubble, withTrails } = ZottelLog;
    function steps(list) {
      const box = $('.zt-steps'); box.hidden = !list.length || list.every((s) => s.done); const now = list.findIndex((s) => !s.done); const n = list.filter((s) => s.done).length;
      box.innerHTML = `<div class="zt-steps-head">Plan <span>${n} von ${list.length} erledigt</span></div>${list.map((s, i) => `<div class="zt-step${s.done ? ' zt-step--done' : i === now ? ' zt-step--now' : ''}"><span class="zt-step-mark" aria-hidden="true">${s.done ? '✓' : i === now ? '●' : '○'}</span><span class="zt-sr">${s.done ? 'erledigt: ' : i === now ? 'gerade dran: ' : 'offen: '}</span><span>${esc(s.text)}</span></div>`).join('')}`;
    }
    /** The card itself gets the focus, never its button: the next key must not trigger an action. */
    function focusCard(cardId) {
      if (!cardId || document.activeElement?.closest?.('[data-edit], [data-mail], .zt-mail-link')) return;
      log.querySelector(`.zt-card[data-card-id="${CSS.escape(cardId)}"]`)?.focus({ preventScroll: true });
    }
    function draw(data) {
      const items = [...withTrails(data.messages), ...data.cards.map((c) => ({ at: c.created_at, html: ZottelCards.html(c) }))].sort((a, b) => a.at.localeCompare(b.at));
      const top = log.scrollTop; const focus = document.activeElement?.dataset?.card ? { card: document.activeElement.dataset.card, decision: document.activeElement.dataset.decision } : null;
      const onCard = document.activeElement?.matches?.('.zt-card') && document.activeElement.dataset.cardId;
      const editors = ZottelLog.openEditors(log); const keepMails = ZottelMail.keep(log);
      endLive(); thinking.reset(); log.innerHTML = items.map((i) => i.html).join('');
      mode = data.chat.mode; open = data.cards.filter((c) => c.status === 'pending').length; busy = data.busy; lastSeq = data.seq || 0;
      if (!busy) stopping = false;
      $('.zt-title').textContent = data.chat.title; steps(data.steps); refreshControls();
      if (first || pinned) toBottom(true); else { log.scrollTop = top; lastTop = top; showLatest(); }
      ZottelLog.restoreEditors(log, editors); keepMails(); ZottelMail.hydrate(log);
      if (onCard || (first && open)) focusCard(onCard || log.querySelector('.zt-card--open')?.dataset.cardId);
      first = false;
      if (focus) log.querySelector(`[data-card="${CSS.escape(focus.card)}"][data-decision="${CSS.escape(focus.decision)}"]`)?.focus({ preventScroll: true });
      if (busy && !open) {
        figure('think'); thinking.begin(data.run?.elapsed || 0);
        for (const t of data.run?.tools || []) if (ZottelCards.known(t.name)) thinking.tool(ZottelCards.area(t.name), t.state, t.action);
        thinking.show(); if (stopping) thinking.say('Wird angehalten');
        if (data.run?.text) write(data.run.text);
      }
    }
    /** Events that arrive while loading wait; the ones already contained in the loaded state are dropped. */
    function load() {
      loading ||= api('GET', `/chats/${id}`).then(draw).finally(() => { loading = null; const q = queue; queue = []; q.forEach(onEvent); });
      return loading;
    }
    function activity({ name, state, action }) {
      if (!busy || !ZottelCards.known(name)) return;
      thinking.tool(ZottelCards.area(name), state, action); if (live) endLive(); if (!open) thinking.show();
      status(state === 'failed' ? `${ZottelCards.area(name)} hat nicht geklappt` : `${thinking.label()} …`);
    }
    function write(text) {
      if (!live) { live = ZottelThinking.writer(thinking.toAnswer(), { render: ZottelText.render, onFrame: toBottom, figure: ZottelFigure.html }); status('Zottel schreibt …'); figure('write'); }
      live.add(text);
    }
    function happy() {
      figure('happy'); const last = [...log.querySelectorAll('.zt-msg--assistant .zt-face')].at(-1);
      if (last && last.closest('.zt-msg') === log.lastElementChild) last.innerHTML = ZottelFigure.html('happy');
      $('[data-said]').textContent = log.lastElementChild?.matches('.zt-msg--assistant') ? log.lastElementChild.querySelector('.zt-bubble').textContent : '';
      clearTimeout(happyTimer); happyTimer = setTimeout(() => { figure('idle'); if (last) last.innerHTML = ZottelFigure.html('idle'); }, 1200);
    }
    function onEvent(e) {
      if (loading) { queue.push(e); return; }
      if (e.seq && e.seq <= lastSeq) return;
      if (e.seq) lastSeq = e.seq;
      if (e.type === 'text') { write(e.text);
      } else if (e.type === 'message_end') { endLive(); clearTimeout(againTimer); againTimer = setTimeout(() => { if (busy && !open && !live) { figure('think'); thinking.show(); } }, 300);
      } else if (e.type === 'tool') { activity(e);
      } else if (e.type === 'steps') { steps(e.steps); window.ZottelSide?.refresh();
      } else if (e.type === 'card') {
        endLive(); thinking.hide();
        const old = log.querySelector(`[data-card-id="${CSS.escape(e.card.id)}"]`);
        const editing = old?.matches('.zt-mail--edit, .zt-event--edit, :has(.zt-editor:not([hidden]))') && e.card.status === 'pending';
        if (editing) return;
        if (old) old.outerHTML = ZottelCards.html(e.card); else log.insertAdjacentHTML('beforeend', ZottelCards.html(e.card));
        ZottelMail.hydrate(log); toBottom();
        if (e.card.status === 'pending') { open += 1; refreshControls(); focusCard(e.card.id); }
      } else if (e.type === 'error') { busy = false; endLive(); thinking.reset(); stopping = false; status(''); warn(e.message); figure('error'); refreshControls();
      } else if (e.type === 'state') {
        const started = e.state === 'thinking' && !busy; busy = e.state === 'thinking';
        if (busy) { warn(''); figure('think'); if (started) thinking.begin(); else if (!live) thinking.show(); status('Zottel denkt nach …'); } else { stopping = false; endLive(); thinking.reset(); }
        if (e.state === 'waiting') { figure('look'); status('Wartet auf deine Antwort'); }
        if (e.state === 'done') status('');
        if (!busy) { load().then(() => { if (e.state === 'done' && !busy) happy(); }).catch(() => {}); onChange?.(id); window.ZottelSide?.refresh(); }
        refreshControls();
      }
    }
    function listen() {
      events?.close(); events = new EventSource(`${BASE}/api/chats/${id}/events`);
      // Every (re)connect loads the state: events sent while the line was down are gone.
      events.onopen = () => { if ($('.zt-note').dataset.offline) { warn(''); delete $('.zt-note').dataset.offline; } load().catch((e) => warn(e.message)); };
      const source = events;
      events.onerror = () => {
        // After an HTTP error the browser gives up for good.
        if (source.readyState === EventSource.CLOSED && source === events) { clearTimeout(reconnect); reconnect = setTimeout(listen, 3000); }
        if (busy) { warn('Verbindung unterbrochen. Ich versuche es erneut.'); $('.zt-note').dataset.offline = '1'; } };
      events.onmessage = (m) => onEvent(JSON.parse(m.data));
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden && id && busy && events) load().catch(() => {}); });
    async function ensureChat() {
      if (id) return;
      const chat = await api('POST', '/chats'); id = chat.id;
      if (mode !== 'do') await api('PATCH', `/chats/${id}`, { mode });
      history.replaceState(null, '', `${BASE}/c/${id}`); log.innerHTML = ''; first = false;
    }
    files = ZottelFiles.create({ box: $('.zt-files'), esc, warn, onChange: () => refreshControls(), upload: async (name, blob, signal) => {
      await ensureChat();
      const r = await fetch(`${BASE}/api/chats/${id}/files?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: blob, signal });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error(data?.error || (r.status === 413 ? 'Die Datei ist größer als 10 MB' : 'Das Hochladen hat nicht geklappt'));
      return data;
    } });
    $('[data-file]').addEventListener('change', (e) => { files.add([...e.target.files]); e.target.value = ''; });
    host.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
    host.addEventListener('drop', (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); if (!busy && !open) files.add([...e.dataTransfer.files]); } });
    input.addEventListener('paste', (e) => { if (e.clipboardData.files.length) { e.preventDefault(); if (!busy && !open) files.add([...e.clipboardData.files]); } });
    async function submit(text) {
      const value = text.trim(); const sent = files.ready(); if (files.busy() || (!value && !sent.length) || busy) return;
      if (open) { if (value) answerCard(value); return; }
      warn(''); let connectLater = false;
      try {
        await ensureChat();
        if (!events) connectLater = true;
        input.value = ''; input.style.height = ''; log.insertAdjacentHTML('beforeend', bubble('user', value, [], sent.map((f) => f.name))); files.clear(); toBottom(true); busy = true; figure('think'); thinking.begin(); status('Zottel hat deine Nachricht bekommen'); refreshControls();
        await api('POST', `/chats/${id}/messages`, { text: value, files: sent.map((f) => f.id) });
        if (connectLater) listen();
      } catch (e) { busy = false; thinking.reset(); if (log.lastElementChild?.matches('.zt-msg--user')) { log.lastElementChild.remove(); input.value = value; files.restore(sent); } figure('idle'); status(''); warn(e.message); refreshControls(); }
    }
    /** Answers the open card in words; the server decides whether it was yes, no or a change. */
    async function answerCard(value) {
      warn(''); busy = true; refreshControls();
      const said = await ZottelCards.answer(log, id, value).catch((e) => { busy = false; warn(e.message); refreshControls(); });
      if (!said) return;
      input.value = ''; input.style.height = ''; if (said === 'message') log.insertAdjacentHTML('beforeend', bubble('user', value, [], []));
      open = 0; figure('think'); thinking.begin(); status({ no: 'Abgelehnt', yes: 'Wird ausgeführt' }[said] || 'Zottel hat deine Nachricht bekommen'); toBottom(true); refreshControls();
    }
    $('.zt-composer').addEventListener('submit', (e) => { e.preventDefault(); if (!busy) { submit(input.value); return; }
      stopping = true; refreshControls(); endLive(); thinking.say('Wird angehalten'); status('Wird angehalten …');
      api('POST', `/chats/${id}/stop`).catch((x) => { stopping = false; refreshControls(); warn(x.message); }); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(input.value); } });
    input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 180)}px`; });
    host.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.suggest) { if (b.dataset.query) api('POST', `/queries/${b.dataset.query}/use`).catch(() => {}); submit(b.dataset.suggest); }
      if (b.dataset.attach !== undefined) $('[data-file]').click();
      if (b.dataset.unfile) files.remove(b.dataset.unfile);
      if (b.dataset.latest !== undefined) toBottom(true);
      if (b.dataset.editCard !== undefined) ZottelCards.toggle(b);
      if (b.dataset.card) {
        if (!ZottelMail.ready(b)) return;
        const section = b.closest('.zt-card'); section.dataset.sent = '1';
        const args = b.dataset.decision === 'reject' ? null : ZottelEvent.values(section) || ZottelMail.values(section) || (b.dataset.decision === 'once' ? ZottelCards.edits(section) : null);
        host.querySelectorAll(`[data-card="${CSS.escape(b.dataset.card)}"]`).forEach((x) => { x.disabled = true; });
        open = Math.max(0, open - 1); busy = true; refreshControls();
        if (!open) { figure('think'); thinking.begin(); }
        api('POST', `/cards/${b.dataset.card}`, { decision: b.dataset.decision, ...(args ? { args } : {}) }).catch((x) => { busy = false; load().catch(() => {}); warn(x.message); });
      }
      if (b.dataset.mode) { const before = mode; mode = b.dataset.mode; refreshControls(); if (id) api('PATCH', `/chats/${id}`, { mode }).catch((x) => { mode = before; refreshControls(); warn(x.message); }); }
      if (b.dataset.del !== undefined) {
        if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Wirklich löschen?'; status('Nochmal klicken löscht dieses Gespräch endgültig.'); setTimeout(() => { delete b.dataset.sure; b.textContent = 'Löschen'; status(''); }, 5000); return; }
        events?.close(); await api('DELETE', `/chats/${id}`); location.href = `${BASE}/`;
      }
    });
    figure('idle'); refreshControls();
    if (id) { load().catch((e) => { log.innerHTML = ''; warn(e.message); }); listen(); } else hello();
    input.focus();
  }

  return { start, api };
})();
