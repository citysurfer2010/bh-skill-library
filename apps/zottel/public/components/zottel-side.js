'use strict';
/**
 * Right column as in Buddy (Matti 08.12.2026): plan of this chat, what Zottel works on, next routines, results.
 * Wide screens show it next to the chat; narrow ones open it from the "Überblick" button in the header.
 * Polls every 5 s while something runs, else every 30 s, and not while the tab is hidden.
 */
window.ZottelSide = (() => {
  const esc = (s) => AppShell.esc(s); const BASE = () => window.APP_BASE;
  const FAST = 5000; const SLOW = 30000;
  let host = null; let aside = null; let timer = null; let last = '';

  const chatId = () => /\/c\/([a-f0-9]+)$/.exec(location.pathname)?.[1] || null;
  const pad = (n) => String(n).padStart(2, '0');
  function when(iso) {
    const d = new Date(iso); if (Number.isNaN(+d)) return '';
    const t = `${pad(d.getHours())}:${pad(d.getMinutes())}`; const day = new Date(); const tomorrow = new Date(Date.now() + 86_400_000);
    if (d.toDateString() === day.toDateString()) return `heute ${t}`;
    if (d.toDateString() === tomorrow.toDateString()) return `morgen ${t}`;
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${t}`;
  }
  const box = (key, title, count, body) => `<section class="zt-side-box" data-box="${key}"><details open><summary><span>${esc(title)}</span>${count ? `<span class="zt-side-count">${esc(count)}</span>` : ''}</summary>${body}</details></section>`;
  const empty = (text) => `<p class="zt-side-empty">${esc(text)}</p>`;

  function plan(p) {
    if (!p || !p.steps.length) return box('plan', 'Plan', '', empty(p?.busy ? 'Zottel arbeitet ohne festen Plan.' : 'Für dieses Gespräch gibt es keinen Plan. Bei längeren Aufgaben erscheint er hier.'));
    const now = p.steps.findIndex((s) => !s.done); const done = p.steps.filter((s) => s.done).length;
    const state = (s, i) => (s.done ? ['done', 'erledigt'] : i === now ? [p.busy ? 'now' : 'paused', p.busy ? 'läuft' : 'angehalten'] : ['open', 'offen']);
    const rows = p.steps.map((s, i) => { const [k, label] = state(s, i); return `<li><button type="button" class="zt-side-step zt-side-step--${k}" data-step="${i}" aria-pressed="${s.done}" title="${s.done ? 'Wieder öffnen' : 'Als erledigt abhaken'}"${p.busy ? ' disabled' : ''}><span class="zt-side-mark" aria-hidden="true"></span><span><span class="zt-sr">${label}: </span>${esc(s.text)}</span></button></li>`; }).join('');
    const head = done === p.steps.length ? 'Alle Schritte erledigt' : `Schritt ${Math.min(done + 1, p.steps.length)} von ${p.steps.length}`;
    return box('plan', 'Plan', head, `<ol class="zt-side-steps">${rows}</ol>${p.busy ? '' : '<button type="button" class="zt-side-clear" data-plan-clear>Plan entfernen</button>'}`);
  }
  function activity(list, routines) {
    const here = chatId();
    const rows = list.map((a) => `<li><a class="zt-side-row${a.id === here ? ' zt-side-row--here' : ''}" href="${BASE()}/c/${esc(a.id)}"><span class="zt-side-dot zt-side-dot--${a.state}" aria-hidden="true"></span><span class="zt-side-main"><span class="zt-side-title">${esc(a.title)}</span><span class="zt-side-sub">${a.state === 'working' ? (a.progress?.current ? `Läuft: ${esc(a.progress.current)}` : 'Zottel arbeitet') : 'Wartet auf dich'}${a.progress ? ` · ${a.progress.done} von ${a.progress.total}` : ''}</span></span></a></li>`).join('');
    const next = routines.map((r) => `<li><a class="zt-side-row" href="${r.chatId ? `${BASE()}/c/${esc(r.chatId)}` : `${BASE()}/memory`}"><span class="zt-side-dot zt-side-dot--plan" aria-hidden="true"></span><span class="zt-side-main"><span class="zt-side-title">${esc(r.title)}</span><span class="zt-side-sub">Routine, ${esc(when(r.next))}</span></span></a></li>`).join('');
    const body = (rows ? `<ul class="zt-side-list">${rows}</ul>` : empty('Gerade läuft nichts im Hintergrund.')) + (next ? `<p class="zt-side-label">Als Nächstes</p><ul class="zt-side-list">${next}</ul>` : '');
    const working = list.filter((a) => a.state === 'working').length; const waiting = list.length - working;
    return box('activity', 'Hintergrund', [working && `${working} läuft`, waiting && `${waiting} wartet`].filter(Boolean).join(', '), body);
  }
  let find = ''; let known = []; // what is typed into the search of the results, and the results themselves
  const matches = (r) => find.toLowerCase().split(/\s+/).every((w) => `${r.kind} ${r.title}`.toLowerCase().includes(w));
  function rowsOf(list) {
    const hits = list.filter(matches);
    return hits.map((r) => {
      const inner = `<span class="zt-side-kind">${esc(r.kind)}</span><span class="zt-side-title">${esc(r.title)}</span>`;
      if (r.file) return `<li><button type="button" class="zt-side-row zt-side-result" data-doc="${esc(r.file)}">${inner}</button></li>`;
      return `<li>${r.url ? `<a class="zt-side-row zt-side-result" href="${esc(r.url)}" target="_blank" rel="noopener">${inner}</a>` : `<span class="zt-side-row zt-side-result">${inner}</span>`}</li>`;
    }).join('') || `<li>${empty('Nichts gefunden')}</li>`;
  }
  function results(list) {
    if (!list.length) return box('results', 'Ergebnisse', '', empty('Tabellen, Briefe, PDFs, Mails und Termine aus diesem Gespräch erscheinen hier.'));
    const search = list.length > 4 ? `<input type="search" class="bh-input zt-side-search" data-result-search placeholder="Ergebnisse suchen" aria-label="Ergebnisse suchen" value="${esc(find)}">` : '';
    return box('results', 'Ergebnisse', String(list.length), `${search}<ul class="zt-side-list" data-results>${rowsOf(list)}</ul>`);
  }

  function render(data) {
    known = data.results; const id = chatId(); if (id) ZottelDocs.fromAddress(id, known);
    const typing = document.activeElement?.matches('[data-result-search]');
    const key = JSON.stringify(data); if (key === last || typing) return; last = key;
    const open = new Set([...aside.querySelectorAll('details:not([open])')].map((d) => d.closest('[data-box]').dataset.box));
    aside.querySelector('.zt-side-body').innerHTML = (data.plan ? plan(data.plan) : '') + activity(data.activity, data.routines) + (data.plan ? results(data.results) : '');
    for (const k of open) aside.querySelector(`[data-box="${k}"] details`)?.removeAttribute('open');
    const busy = data.activity.filter((a) => a.state === 'working').length;
    const pill = host.querySelector('[data-side-open]');
    if (pill) { pill.querySelector('.zt-side-badge').textContent = busy || ''; pill.title = busy ? `Zottel arbeitet an ${busy} ${busy === 1 ? 'Aufgabe' : 'Aufgaben'}` : 'Plan, Hintergrund und Ergebnisse'; }
  }
  async function poll() {
    clearTimeout(timer); if (!aside?.isConnected) return;
    let busy = false;
    if (!document.hidden) {
      try { const id = chatId(); const data = await ZottelChat.api('GET', `/side${id ? `?chat=${id}` : ''}`); render(data); busy = !!data.plan?.busy || data.activity.some((a) => a.state === 'working'); } catch { /* next round */ }
    }
    timer = setTimeout(poll, busy ? FAST : SLOW);
  }
  /** Ticking or removing the plan: the server first, then the fresh state. */
  async function changePlan(method, path, body) {
    try { await ZottelChat.api(method, `/chats/${chatId()}/steps${path}`, body); } catch (e) { Toast.show(e.message, 'error'); }
    poll();
  }
  const show = (doc) => ZottelDocs.open(chatId(), doc, known.filter((r) => r.file));
  /** A plain click on a document Zottel links in an answer opens it here too. */
  function onAnswerLink(e) {
    const a = e.target.closest('.zt-log a[href]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    const doc = known.find((r) => r.file && a.href.includes(r.file)); if (doc) { e.preventDefault(); show(doc); }
  }
  function onClick(e) {
    const step = e.target.closest('[data-step]'); const doc = e.target.closest('[data-doc]');
    if (step) changePlan('PATCH', `/${step.dataset.step}`, { done: step.getAttribute('aria-pressed') !== 'true' });
    else if (e.target.closest('[data-plan-clear]')) changePlan('DELETE', '');
    else if (doc) { const found = known.find((r) => r.file === doc.dataset.doc); if (found) { toggle(false); show(found); } }
  }
  const toggle = (on) => { host.classList.toggle('zt-side-open', on); aside.querySelector('[data-side-close]').hidden = !on; if (on) aside.querySelector('[data-side-close]').focus(); };

  /** Adds the column to the chat page; call after ZottelChat.start. */
  function start(page) {
    host = page; last = ''; find = '';
    host.classList.add('zt-with-side');
    aside = document.createElement('aside'); aside.className = 'zt-side'; aside.setAttribute('aria-label', 'Überblick');
    aside.innerHTML = '<div class="zt-side-top"><span>Überblick</span><button type="button" class="bh-btn" data-side-close hidden>Schließen</button></div><div class="zt-side-body"></div>';
    host.append(aside);
    const head = host.querySelector('.zt-head');
    if (head) head.querySelector('[data-del]')?.insertAdjacentHTML('beforebegin', '<button type="button" class="bh-btn zt-side-pill" data-side-open>Überblick<span class="zt-side-badge"></span></button>');
    host.addEventListener('click', (e) => { if (e.target.closest('[data-side-open]')) toggle(true); else if (e.target.closest('[data-side-close]') || (e.target.closest('.zt-side a') && host.classList.contains('zt-side-open'))) toggle(false); });
    aside.addEventListener('click', onClick); host.addEventListener('click', onAnswerLink);
    aside.addEventListener('input', (e) => { if (e.target.matches('[data-result-search]')) { find = e.target.value.trim(); aside.querySelector('[data-results]').innerHTML = rowsOf(known); } });
    BHSideColumn.attach({ column: aside, storageKey: 'zottel-side-width', min: 260, onWidth: (px) => { host.style.gridTemplateColumns = px ? `minmax(0, 1fr) ${px}px` : ''; } });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && host.classList.contains('zt-side-open')) toggle(false); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
    poll();
  }
  /** Ask for fresh data now, e.g. after a run finished. */
  const refresh = () => { if (aside) poll(); };
  return { start, refresh, when };
})();
