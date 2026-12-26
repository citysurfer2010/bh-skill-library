'use strict';
/** Markup of the page "Personen": named persons, questions, unnamed groups, one person's pictures. */
window.PeopleView = (() => {
  const esc = (s) => AppShell.esc(s);
  const num = (n) => Number(n).toLocaleString('de-DE');
  const year = (m) => String(m || '').slice(0, 4);
  const span = (from, to) => (!from ? '' : year(from) === year(to) ? year(from) : `${year(from)} bis ${year(to)}`);
  const face = (id, alt = '') => `<img class="pp-face" src="${window.APP_BASE}/api/people/face/${Number(id)}" alt="${esc(alt)}" loading="lazy" decoding="async" width="112" height="112">`;
  const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;

  const tiles = (persons) => (persons.length ? `<div class="pp-people">${persons.map((p) => `<button type="button" class="pp-person" data-open="${p.id}">${p.face ? face(p.face) : '<span class="pp-face"></span>'}<b>${esc(p.name)}</b><small>${plural(p.photos, 'Foto', 'Fotos')}</small><small>${esc(span(p.from, p.to))}</small>${p.hidden ? '<small class="pp-flag">Wird nicht gezeigt</small>' : ''}</button>`).join('')}</div>` : '');

  const samples = (card) => `<div class="pp-samples">${card.faces.map((id) => face(id)).join('')}</div><small>${plural(card.count, 'Gesicht', 'Gesichter')}${card.from ? ` · ${esc(span(card.from, card.to))}` : ''}</small>`;

  /** "Ist das X?" rows, the person whose answer clears most pictures first. */
  function questions(data) {
    const rows = [...data.questions].sort((a, b) => b.items[0].count - a.items[0].count);
    return rows.map((q) => {
      const name = data.persons.find((p) => p.id === q.person)?.name || '';
      return `<section class="pp-section" data-person="${q.person}"><div class="pp-head"><h2>Ist das ${esc(name)}?</h2>${q.items.length > 1 ? `<button type="button" class="bh-btn" data-all-yes="${q.person}">Alle ${num(q.items.length)} sind ${esc(name)}</button>` : ''}</div>
        <div class="pp-cards">${q.items.map((c, i) => `<article class="pp-card">${samples(c)}<div class="pp-actions"><button type="button" class="bh-btn bh-btn-primary" data-yes="${i}">Ja</button><button type="button" class="bh-btn" data-no="${i}">Nein</button></div></article>`).join('')}</div></section>`;
    }).join('');
  }

  function unnamed(data) {
    if (!data.unnamed.length) return '';
    const chips = data.persons.map((p) => `<button type="button" class="pp-chip" data-is="${p.id}">${p.face ? face(p.face) : ''}<span>${esc(p.name)}</span></button>`).join('');
    return `<section class="pp-section"><div class="pp-head"><h2>Wer ist das?</h2><span class="pp-note">${data.unnamedOpen > data.unnamed.length ? `${num(data.unnamed.length)} von ${num(data.unnamedOpen)} Gruppen, die größten zuerst` : ''}</span></div>
      ${data.persons.length < 2 ? '<p class="pp-hint">Am besten zuerst alle Kinder benennen.</p>' : ''}
      <div class="pp-cards pp-unnamed">${data.unnamed.map((c, i) => `<article class="pp-card" data-group="${i}">${samples(c)}${chips ? `<div class="pp-chips">${chips}</div>` : ''}<form class="pp-name"><input class="bh-input" name="name" maxlength="40" autocomplete="off" placeholder="Neuer Name" aria-label="Name für diese Gruppe"><input class="bh-input pp-born" name="born" inputmode="numeric" pattern="(19|20)[0-9]{2}" maxlength="4" autocomplete="off" placeholder="Geburtsjahr" aria-label="Geburtsjahr, freiwillig" title="Geburtsjahr, freiwillig"><button type="submit" class="bh-btn bh-btn-primary">Speichern</button></form><button type="button" class="bh-btn pp-skip" data-skip="${i}">Überspringen</button></article>`).join('')}</div></section>`;
  }

  function overview(data) {
    const body = tiles(data.persons) + questions(data) + unnamed(data);
    return body || `<div class="empty">${data.faces ? 'Die Gesichter werden noch gruppiert. Das geschieht nachts, schau morgen wieder vorbei.' : 'Noch sind keine Gesichter erfasst.'}</div>`;
  }

  function person(p, items, total, selected) {
    return `<div class="pp-head"><button type="button" class="bh-btn" data-back>Zurück</button><h2>${esc(p.name)}</h2><span class="pp-note">${plural(p.photos, 'Foto', 'Fotos')}${p.from ? ` · ${esc(span(p.from, p.to))}` : ''}</span></div>
      <div class="pp-actions pp-manage"><button type="button" class="bh-btn" data-rename>Umbenennen</button><button type="button" class="bh-btn" data-merge>Zusammenlegen</button><button type="button" class="bh-btn" data-hide aria-pressed="${p.hidden}">${p.hidden ? 'Wieder zeigen' : 'Nicht zeigen'}</button><button type="button" class="bh-btn bh-btn-danger" data-delete>Löschen</button></div>
      <p class="pp-note">Falsche Bilder antippen und entfernen. Die unsichersten stehen vorn.</p>
      <div class="pp-grid">${items.map((f) => `<button type="button" class="pp-pick" data-face="${f.id}" aria-pressed="${selected.has(f.id)}" aria-label="Gesicht${f.when ? ` von ${esc(f.when.split('-').reverse().join('.'))}` : ''}">${face(f.id)}</button>`).join('')}</div>
      ${items.length < total ? '<button type="button" class="bh-btn" data-more>Weitere laden</button>' : ''}`;
  }

  function bar(selected, name, last) {
    if (selected) return `<span>${plural(selected, 'Bild', 'Bilder')} ausgewählt</span><div><button type="button" class="bh-btn bh-btn-primary" data-remove>Nicht ${esc(name)}</button><button type="button" class="bh-btn" data-clear>Auswahl aufheben</button></div>`;
    return last ? `<span>${esc(last.text)}</span><div><button type="button" class="bh-btn" data-undo>Rückgängig</button></div>` : '';
  }

  return { overview, person, bar, face, num, esc, plural };
})();
