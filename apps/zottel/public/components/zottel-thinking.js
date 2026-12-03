'use strict';
/** The waiting row in the conversation. It says what is happening and turns into the answer once Zottel writes. */
window.ZottelThinking = (() => {
  const CALM = ['Zottel denkt nach', 'Noch einen Moment', 'Zottel sortiert die Gedanken', 'Das dauert etwas länger'];
  const HOLD_MS = 900; const FRAME_MS = 70; const PAUSE_MS = 500;
  const calmLine = (seconds) => CALM[seconds < 8 ? 0 : seconds < 20 ? 1 : seconds < 40 ? 2 : 3];
  const elapsed = (seconds) => (seconds < 5 ? '' : seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`);

  /** How many characters to show in this step. Catches up quickly, so the text never lags noticeably behind. */
  const stride = (backlog) => Math.max(2, Math.ceil(backlog / 4));

  /** "A, B und C", from the fourth on "und 1 weiterer". */
  function join(areas) {
    const shown = areas.length > 3 ? [...areas.slice(0, 3), areas.length === 4 ? '1 weiterer' : `${areas.length - 3} weitere`] : areas;
    return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} und ${shown.at(-1)}` : shown[0] || '';
  }

  /** Finished areas, each once, newest last. A failure stays visible until the same area worked. */
  function trailAdd(trail, area, failed) {
    return [...trail.filter((t) => t.area !== area), { area, failed: !!failed }].slice(-5);
  }

  function trailHtml(trail, esc) {
    const ok = trail.filter((t) => !t.failed).map((t) => t.area); const bad = trail.filter((t) => t.failed).map((t) => t.area);
    const parts = [ok.length ? `Nachgesehen: ${esc(ok.join(', '))}` : '', bad.length ? `<span class="zt-trail-failed">${esc(bad.join(', '))}: hat nicht geklappt</span>` : ''].filter(Boolean);
    return parts.length ? `<p class="zt-trail">${parts.join('<span aria-hidden="true"> · </span>')}</p>` : '';
  }

  const quiet = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function create(log, { esc, figure, onFrame }) {
    let row = null; let timer = null; let since = 0; let now = new Map(); let trail = []; let special = ''; let shownAt = 0;
    const seconds = () => Math.floor((Date.now() - since) / 1000);
    function label() {
      if (special) return special;
      const acting = [...now].filter(([, v]) => v.action).map(([a]) => a);
      if (acting.length) return `Führt aus: ${join(acting)}`;
      return now.size ? `Sieht nach: ${join([...now.keys()])}` : calmLine(seconds());
    }
    function paint(force) {
      if (!row) return;
      row.querySelector('[data-time]').textContent = elapsed(seconds());
      const line = row.querySelector('[data-line]'); const next = label();
      if (line.textContent !== next && (force || Date.now() - shownAt > HOLD_MS || !line.textContent)) {
        const first = !line.textContent; line.textContent = next; shownAt = Date.now();
        if (!first) { line.classList.remove('zt-swap'); void line.offsetWidth; line.classList.add('zt-swap'); }
      }
      const list = row.querySelector('[data-trail]'); const html = trailHtml(trail, esc);
      if (list.dataset.key !== html) { list.dataset.key = html; list.innerHTML = html; }
    }
    function show() {
      if (!row) {
        log.insertAdjacentHTML('beforeend', `<div class="zt-msg zt-msg--assistant zt-think" aria-hidden="true"><span class="zt-face">${figure('think')}</span><div class="zt-body"><div data-trail></div><p class="zt-think-line"><span data-line></span><span class="zt-dots"><i></i><i></i><i></i></span><span class="zt-think-time" data-time></span></p></div></div>`);
        row = log.lastElementChild; timer = setInterval(paint, 300);
      } else if (row !== log.lastElementChild) log.append(row);
      paint(); onFrame();
    }
    function hide() { clearInterval(timer); row?.remove(); row = null; }
    return {
      show, hide, label,
      begin(elapsedMs = 0) { since = Date.now() - elapsedMs; now = new Map(); trail = []; special = ''; show(); },
      tool(area, state, action) {
        if (!since) since = Date.now();
        const n = (now.get(area)?.n || 0) + (state === 'start' ? 1 : -1);
        if (n > 0) now.set(area, { n, action }); else now.delete(area);
        if (state !== 'start') trail = trailAdd(trail, area, state === 'failed');
      },
      say(text) { special = text; show(); paint(true); },
      /** The same row becomes the answer: the figure stays where it is. */
      toAnswer() {
        show(); clearInterval(timer);
        const el = row; row = null; trail = [];
        el.classList.remove('zt-think'); el.removeAttribute('aria-hidden'); el.setAttribute('aria-busy', 'true');
        el.querySelector('.zt-think-line').remove(); el.querySelector('.zt-face').innerHTML = figure('write');
        el.querySelector('.zt-body').insertAdjacentHTML('beforeend', '<div class="zt-bubble"></div>');
        return el;
      },
      reset() { hide(); since = 0; now = new Map(); trail = []; special = ''; },
    };
  }

  /** Lets streamed text flow in instead of jumping in chunks. */
  function writer(row, { render, onFrame, figure }) {
    const el = row.querySelector('.zt-bubble'); let text = ''; let shown = 0; let frame = 0; let pause = 0;
    const draw = () => { el.innerHTML = render(text.slice(0, shown)); onFrame(); };
    const step = () => { frame = 0; shown = Math.min(text.length, shown + stride(text.length - shown)); draw(); if (shown < text.length) frame = setTimeout(step, FRAME_MS); };
    el.classList.add('zt-writing');
    return {
      add(more) {
        text += more; clearTimeout(pause); el.classList.remove('zt-paused'); pause = setTimeout(() => el.classList.add('zt-paused'), PAUSE_MS);
        if (quiet() || document.hidden) { shown = text.length; if (!frame) frame = setTimeout(() => { frame = 0; shown = text.length; draw(); }, FRAME_MS); } else if (!frame) step();
      },
      end() {
        clearTimeout(frame); clearTimeout(pause); shown = text.length; draw(); el.classList.remove('zt-writing', 'zt-paused');
        row.removeAttribute('aria-busy'); row.querySelector('.zt-face').innerHTML = figure('idle');
      },
    };
  }

  return { create, writer, calmLine, elapsed, stride, join, trailAdd, trailHtml };
})();
