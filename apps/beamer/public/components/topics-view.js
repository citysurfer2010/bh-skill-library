'use strict';
/** Markup of the page "Fotos sortieren"; the logic is in pages/topics-page.js. */
window.TopicsView = (() => {
  const VIEWS = [['work', 'Beruflich'], ['paper', 'Dokumente und Screenshots'], ['unsure', 'Unsicher'], ['private', 'Privat']];
  const EMPTY = { work: 'Keine beruflichen Bilder gefunden.', paper: 'Keine Dokumente oder Screenshots gefunden.', unsure: 'Nichts ist unsicher.', private: 'Keine privaten Bilder.' };
  const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const num = (n) => Number(n || 0).toLocaleString('de-DE');
  const esc = (s) => AppShell.esc(s);
  const monthName = (m) => (m === 'unknown' ? 'Ohne Datum' : `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`);
  const dayName = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Ohne Datum');

  /** One line about the run. */
  function progress(s) {
    if (!s || (!s.seen && !s.modelMissing)) return ''; // before the first run the empty state says it all
    const total = s.seen + s.open + s.unreadable;
    let text = `${num(s.seen)} von ${num(total)} Fotos automatisch geprüft`;
    if (s.modelMissing) text += ' · Die Bilderkennung ist noch nicht eingerichtet';
    else if (s.open) text += ` · läuft nachts, noch etwa ${s.nightsLeft === 1 ? 'eine Nacht' : `${num(s.nightsLeft)} Nächte`}`;
    else text += ' · fertig';
    return `${text} · ${num(s.byPerson)} von dir entschieden`;
  }

  const tabs = (active, counts) => VIEWS.map(([key, label]) => `<button type="button" role="tab" class="tp-tab" data-view="${key}" aria-selected="${key === active}">${label}${counts ? ` <span>${num(counts[key])}</span>` : ''}</button>`).join('');

  function tile(item, selected, dated) {
    const on = selected.has(item.id);
    const label = `Bild vom ${dayName(item.day)}${item.time ? `, ${item.time} Uhr` : ''}`;
    return `<button type="button" class="tp-tile" data-id="${item.id}" aria-pressed="${on}" aria-label="${esc(label)}">`
      + `<img src="${APP_BASE}/api/topics/thumb/${item.id}" alt="" loading="lazy" decoding="async">`
      + '<span class="tp-check" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>'
      + `<span class="tp-meta">${esc(dated && item.day ? `${item.day.slice(8)}.${item.day.slice(5, 7)}. ` : '')}${esc(item.time || '')}${item.setBy === 'person' ? '<b>Von dir</b>' : ''}</span></button>`;
  }

  const HINTS = { unsure: 'Ohne Gesicht erscheinen diese Bilder nur in Reisen. Bitte kurz entscheiden.', private: 'Zuerst die Bilder ohne Gesicht, die am ehesten beruflich sind.' };
  const NEXT = [['unsure', 'Unsichere Bilder entscheiden'], ['work', 'Berufliche Bilder ansehen'], ['paper', 'Dokumente ansehen'], ['private', 'Private Bilder durchsehen']];

  /** Nothing here: before the first run say when to come back, else lead on to the next view that has pictures. */
  function empty(view, status) {
    if (status && !status.seen && !status.modelMissing) return '<div class="empty">Die Fotos werden nachts geprüft, schau morgen wieder vorbei.</div>';
    const next = NEXT.find(([key]) => key !== view && status && status.topics[key]);
    return `<div class="empty">${EMPTY[view]}${next ? `<br><button type="button" class="bh-btn bh-btn-primary mt-12" data-view="${next[0]}">${next[1]}</button>` : ''}</div>`;
  }

  /** The pictures of the month, one block per day. Private ones are in one block, sorted by how likely they were missed. */
  function days(items, view, selected, status) {
    if (!items.length) return empty(view, status);
    const head = `<div class="tp-tools">${HINTS[view] ? `<p class="tp-progress">${HINTS[view]}</p>` : ''}<button type="button" class="bh-btn bh-btn-sm" data-all>Alle auf dieser Seite wählen</button></div>`;
    if (view === 'private') return `${head}<div class="tp-grid">${items.map((i) => tile(i, selected, true)).join('')}</div>`;
    const groups = new Map();
    for (const item of items) { if (!groups.has(item.day)) groups.set(item.day, []); groups.get(item.day).push(item); }
    return head + [...groups].map(([day, list]) => `<section class="tp-day"><div class="tp-day-head"><h2>${esc(dayName(day))}</h2>`
      + (day ? `<div class="tp-day-actions"><span>Ganzer Tag:</span><button type="button" class="bh-btn bh-btn-sm" data-day="${day}" data-topic="private">Privat</button>`
        + `<button type="button" class="bh-btn bh-btn-sm" data-day="${day}" data-topic="work">Beruflich</button></div>` : '')
      + `</div><div class="tp-grid">${list.map((i) => tile(i, selected)).join('')}</div></section>`).join('');
  }

  /** Fixed at the bottom: the choice for the selected pictures, or the last change with its way back. */
  function bar(count, last, view) {
    if (count) {
      // The filled button is the change that makes sense in this view.
      const button = (topic, label) => `<button type="button" class="bh-btn${(view === 'private') === (topic === 'work') ? ' bh-btn-primary' : ''}" data-choose="${topic}">${label}</button>`;
      const look = count === 1 ? '<button type="button" class="bh-btn" data-look><span class="tp-wide">Groß ansehen</span><span class="tp-narrow">Ansehen</span></button>' : '';
      return `<span><b>${num(count)}</b><span class="tp-wide"> ausgewählt</span></span><div>${button('private', 'Privat')}${button('work', 'Beruflich')}${look}<button type="button" class="bh-btn" data-clear>Aufheben</button></div>`;
    }
    if (!last) return '';
    if (last.undone) return '<span role="status">Zurückgenommen.</span>';
    return `<span>${last.changed === 1 ? 'Ein Bild ist' : `${num(last.changed)} Bilder sind`} jetzt ${last.topic === 'work' ? 'beruflich' : 'privat'}${last.also ? `, ${num(last.also)} ähnliche vom selben Tag auch` : ''}.</span><div><button type="button" class="bh-btn" data-undo>Rückgängig</button></div>`;
  }

  /** One picture large, to see what it is before deciding. */
  function look(id, label) {
    const d = document.createElement('dialog');
    d.className = 'tp-look'; d.setAttribute('aria-label', 'Bild ansehen');
    d.innerHTML = `<img src="${APP_BASE}/api/topics/thumb/${id}?size=large" alt="${esc(label)}"><button type="button" class="bh-btn">Schließen</button>`;
    d.querySelector('button').addEventListener('click', () => d.close());
    d.addEventListener('close', () => d.remove());
    document.body.appendChild(d); d.showModal();
  }

  return { VIEWS, monthName, progress, tabs, days, bar, look, num };
})();
