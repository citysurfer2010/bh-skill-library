'use strict';
/** Tab "Film erstellen": who, when, title, music; the number of photos updates with every choice. */
window.PeopleFilm = (() => {
  const form = { people: new Set(), mode: 'any', range: 'all', from: '', to: '', title: '', typed: false, music: 'relax' };
  const RANGES = [['year', 'Letzte 12 Monate'], ['five', 'Letzte 5 Jahre'], ['all', 'Ganzes Leben'], ['own', 'Von und bis']];
  let el = null; let persons = []; let films = []; let music = []; let preview = null; let turn = 0;

  const choice = () => ({ people: persons.filter((p) => form.people.has(p.id)).map((p) => p.name), mode: form.mode, music: form.music, ...(form.typed && form.title ? { title: form.title } : {}),
    ...(form.range === 'year' ? { last_years: 1 } : form.range === 'five' ? { last_years: 5 } : form.range === 'own' ? { ...(form.from ? { from: `${form.from}-01-01` } : {}), ...(form.to ? { to: `${form.to}-12-31` } : {}) } : {}) });

  async function count() {
    const mine = ++turn; preview = null; status();
    if (!form.people.size) return;
    try {
      const out = await BeamerApi.send('/people/film', { ...choice(), title: undefined, preview: true });
      if (mine !== turn) return;
      preview = out; if (!form.typed) { form.title = out.title; const input = el.querySelector('#pf-title'); if (input) input.value = out.title; }
      status();
    } catch (e) { if (mine === turn) Toast.error(e.message); }
  }
  function status() {
    const out = el.querySelector('#pf-count'); if (!out) return;
    out.textContent = !form.people.size ? 'Wähle mindestens eine Person.' : !preview ? 'Zählt …' : preview.photos ? PeopleView.plural(preview.photos, 'Foto', 'Fotos') : 'Für diese Auswahl gibt es keine Fotos.';
    el.querySelectorAll('[data-film]').forEach((b) => { b.disabled = !preview?.photos; });
  }

  const pressed = (on) => `aria-pressed="${on}"`;
  function draw() {
    const esc = PeopleView.esc;
    const shown = persons.filter((p) => !p.hidden);
    if (!shown.length) { el.innerHTML = '<div class="empty">Benenne zuerst mindestens eine Person.</div>'; return; }
    el.innerHTML = `<div class="pf">
      <div class="pf-field"><span class="bh-label">Personen</span><div class="pp-chips">${shown.map((p) => `<button type="button" class="pp-chip" data-who="${p.id}" ${pressed(form.people.has(p.id))}>${p.face ? PeopleView.face(p.face) : ''}<span>${esc(p.name)}</span></button>`).join('')}</div></div>
      ${form.people.size > 1 ? `<div class="pf-field"><span class="bh-label">Auf den Fotos</span><div class="pf-options">${[['any', 'Mindestens eine Person'], ['all', 'Alle zusammen auf dem Bild']].map(([v, label]) => `<button type="button" class="pf-option" data-mode="${v}" ${pressed(form.mode === v)}>${label}</button>`).join('')}</div></div>` : ''}
      <div class="pf-field"><span class="bh-label">Zeitraum</span><div class="pf-options">${RANGES.map(([v, label]) => `<button type="button" class="pf-option" data-range="${v}" ${pressed(form.range === v)}>${label}</button>`).join('')}</div>
        ${form.range === 'own' ? '<div class="pf-row"><div data-slot="from"></div><div data-slot="to"></div></div>' : ''}</div>
      <div class="pf-field"><label class="bh-label" for="pf-title">Titel</label><input id="pf-title" class="bh-input" maxlength="80" autocomplete="off" value="${esc(form.title)}"></div>
      <div class="pf-field"><span class="bh-label">Musik</span><div data-slot="music"></div></div>
      <p class="pp-note" id="pf-count" role="status"></p>
      <div class="pp-actions"><button type="button" class="bh-btn bh-btn-primary" data-film="start">Auf dem Beamer starten</button><button type="button" class="bh-btn" data-film="save">Speichern</button></div>
    </div>
    ${films.length ? `<section class="pp-section"><h2>Gespeicherte Filme</h2><ul class="pf-films">${films.map((f) => `<li><span><b>${esc(f.label)}</b><small>${esc(f.when)} · ${PeopleView.num(f.photos)} Fotos</small></span><span class="pp-actions"><button type="button" class="bh-btn" data-play="${esc(f.id)}">Starten</button><button type="button" class="bh-btn bh-btn-danger" data-drop="${esc(f.id)}">Löschen</button></span></li>`).join('')}</ul></section>` : ''}`;
    select('music', 'Musik', music.map((m) => [m.id, m.label]), form.music, (v) => { form.music = v; });
    const now = new Date().getFullYear();
    const years = Array.from({ length: now - 1969 }, (_, i) => [String(now - i), String(now - i)]);
    select('from', 'Von', [['', 'Von Anfang an'], ...years], form.from, (v) => { form.from = v; count(); });
    select('to', 'Bis', [['', 'Bis heute'], ...years], form.to, (v) => { form.to = v; count(); });
    status();
  }
  function select(slot, label, options, value, onChange) {
    const host = el.querySelector(`[data-slot="${slot}"]`); if (!host) return;
    const s = BHSelectCore.create(host, { label, value, options: options.map(([v, l]) => ({ value: v, label: l })), onChange: (v) => { s.update({ value: v }); onChange(v); } });
  }

  async function loadFilms() {
    const res = await fetch(`${APP_BASE}/api/people/films`, { credentials: 'same-origin' });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw new Error((body && body.error) || 'Die Filme sind gerade nicht erreichbar.');
    films = body.films; music = body.music;
  }
  async function play(id) {
    await BeamerApi.send('/shows/play', { id });
    Toast.success('Der Film startet auf dem Beamer');
  }
  async function click(b) {
    const d = b.dataset;
    if (d.who) { const id = Number(d.who); if (form.people.has(id)) form.people.delete(id); else form.people.add(id); }
    else if (d.mode) form.mode = d.mode;
    else if (d.range) form.range = d.range;
    else if (d.drop) { const film = films.find((f) => f.id === d.drop);
      BHModal.open({ title: `„${PeopleView.esc(film.label)}“ löschen?`, body: 'Die Fotos selbst bleiben erhalten.', submitLabel: 'Löschen', danger: true,
        async onSubmit() { const res = await fetch(`${APP_BASE}/api/people/films/${film.id}`, { method: 'DELETE', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }); if (!res.ok) throw new Error('Das hat nicht geklappt'); await loadFilms(); draw(); } });
      return; }
    else if (d.play || d.film) {
      b.disabled = true;
      try {
        if (d.play) await play(d.play);
        else {
          const out = await BeamerApi.send('/people/film', { ...choice(), ...(d.film === 'save' ? { save: true } : {}) });
          if (d.film === 'save') { await loadFilms(); draw(); Toast.success('Film gespeichert'); } else await play(out.show);
        }
      } catch (e) { Toast.error(e.message); } finally { b.disabled = false; }
      return;
    } else return;
    draw(); count();
  }

  async function render(node, list, shown) {
    persons = list; form.people = new Set([...form.people].filter((id) => list.some((p) => p.id === id && !p.hidden)));
    if (el !== node) {
      el = node;
      el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && el.querySelector('.pf')) click(b); });
      el.addEventListener('input', (e) => { if (e.target.id === 'pf-title') { form.title = e.target.value; form.typed = !!e.target.value; } });
    }
    try { await loadFilms(); } catch (e) { Toast.error(e.message); }
    if (!shown()) return; // meanwhile the other tab was chosen
    draw(); count();
  }
  return { render };
})();
