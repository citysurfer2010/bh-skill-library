'use strict';
/** Page "Personen": naming, questions, one person, undo. The film tab is in people-film.js, the markup in people-view.js. */
(async () => {
  const host = document.getElementById('page-host');
  const $ = (id) => document.getElementById(id);
  const V = PeopleView;
  const query = new URLSearchParams(location.search);
  let tab = query.get('view') === 'film' ? 'film' : 'name'; let open = Number(query.get('person')) || 0;
  let data = null; let faces = []; let total = 0; let last = null; let busy = false;
  const selected = new Set();

  async function get(url) {
    const res = await fetch(APP_BASE + url, { credentials: 'same-origin' });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw new Error((body && body.error) || 'Die Personen sind gerade nicht erreichbar.');
    return body;
  }
  const current = () => data.persons.find((p) => p.id === open);
  const paintBar = () => { const html = V.bar(selected.size, open && current()?.name, last); $('pp-bar').hidden = !html || tab !== 'name'; $('pp-bar').innerHTML = html; };

  function paint() {
    host.querySelectorAll('[data-tab]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === tab)));
    history.replaceState(null, '', `${location.pathname}${tab === 'film' ? '?view=film' : open ? `?person=${open}` : ''}`);
    $('pp-progress').textContent = data.waiting ? `${V.num(data.waiting)} Gesichter werden noch gruppiert.` : '';
    $('pp-body').removeAttribute('aria-busy');
    if (tab === 'film') PeopleFilm.render($('pp-body'), data.persons, () => tab === 'film');
    else if (open && current()) $('pp-body').innerHTML = V.person(current(), faces, total, selected);
    else { open = 0; $('pp-body').innerHTML = V.overview(data); }
    paintBar();
  }

  async function load() {
    $('pp-body').setAttribute('aria-busy', 'true');
    try {
      data = await get('/api/people');
      if (open) { const out = await get(`/api/people/person/${open}`); faces = out.items; total = out.total; }
      paint();
    } catch (e) {
      $('pp-body').removeAttribute('aria-busy');
      $('pp-body').innerHTML = `<div class="empty">${V.esc(e.message)}<br><button type="button" class="bh-btn mt-12" data-retry>Erneut laden</button></div>`;
    }
  }

  /** While a change runs nothing can be clicked a second time. */
  async function locked(fn) {
    if (busy) return;
    busy = true; $('pp-body').setAttribute('aria-busy', 'true'); host.querySelectorAll('#pp-body button, #pp-bar button').forEach((b) => { b.disabled = true; });
    try { await fn(); } catch (e) { Toast.error(e.message); }
    busy = false; host.querySelectorAll('#pp-body button, #pp-bar button').forEach((b) => { b.disabled = false; }); $('pp-body').removeAttribute('aria-busy');
  }
  async function send(body, text) {
    const out = await BeamerApi.send('/people/change', body);
    last = out.undo ? { undo: out.undo, text: `${text}${out.found ? ` ${V.num(out.found)} weitere zugeordnet.` : ''}${out.working ? ' Weitere werden gerade zugeordnet.' : ''}` } : null;
    selected.clear(); await load();
  }
  const change = (body, text) => locked(() => send(body, text));
  const nameOf = (id) => data.persons.find((p) => p.id === id)?.name || '';
  const which = (card) => (card.group !== undefined ? { group: card.group } : { faces: card.ids });

  function dialogs(action) {
    const p = current();
    if (action === 'rename') BHModal.open({ title: 'Person ändern', body: `<label class="bh-label" for="pp-new">Name</label><input id="pp-new" class="bh-input" name="name" maxlength="40" required value="${V.esc(p.name)}"><label class="bh-label" for="pp-born">Geburtsjahr (freiwillig)</label><input id="pp-born" class="bh-input" name="born" inputmode="numeric" pattern="(19|20)[0-9]{2}" value="${p.birth_year || ''}">`,
      onSubmit: (f) => send({ action: 'rename', person: p.id, name: f.name.value, birth_year: f.born.value ? Number(f.born.value) : null }, 'Gespeichert.') });
    else if (action === 'merge') {
      const others = data.persons.filter((x) => x.id !== p.id); let into = others[0]?.id;
      if (!into) { Toast.error('Es gibt noch keine zweite Person.'); return; }
      BHModal.open({ title: `${V.esc(p.name)} zusammenlegen`, submitLabel: 'Zusammenlegen', body: '<p>Alle Bilder gehen an die gewählte Person.</p><div data-slot></div>',
        onOpen(d) { const s = BHSelectCore.create(d.querySelector('[data-slot]'), { label: 'Mit welcher Person', value: into, options: others.map((x) => ({ value: x.id, label: x.name })), onChange: (v) => { into = v; s.update({ value: v }); } }); },
        onSubmit: async () => { const from = p.id; open = into; await send({ action: 'merge', from, into }, 'Zusammengelegt.'); } });
    } else BHModal.open({ title: `„${V.esc(p.name)}“ löschen?`, body: 'Name und Zuordnungen werden entfernt, die Fotos bleiben. Gespeicherte Filme nur mit dieser Person verschwinden.', submitLabel: 'Löschen', busyLabel: 'Löscht …', danger: true,
      onSubmit: async () => { open = 0; await send({ action: 'delete', person: p.id }, `${p.name} gelöscht.`); } });
  }

  function click(hit) {
    const d = hit.dataset;
    const section = hit.closest('[data-person]');
    const person = section && Number(section.dataset.person);
    const items = () => data.questions.find((q) => q.person === person).items;
    if (d.tab) { tab = d.tab; selected.clear(); paint(); }
    else if (d.open) { open = Number(d.open); selected.clear(); load().then(() => window.scrollTo(0, 0)); }
    else if ('back' in d) { open = 0; selected.clear(); paint(); }
    else if (d.yes) change({ action: 'name', person, ...which(items()[d.yes]) }, `Als ${nameOf(person)} gespeichert.`);
    else if (d.no) change({ action: 'no', person, ...which(items()[d.no]) }, `Nicht ${nameOf(person)}.`);
    else if (d.allYes) { const list = data.questions.find((q) => q.person === Number(d.allYes)).items;
      change({ action: 'name', person: Number(d.allYes), groups: list.filter((c) => c.group !== undefined).map((c) => c.group), faces: list.flatMap((c) => c.ids) }, `Als ${nameOf(Number(d.allYes))} gespeichert.`); }
    else if (d.is) { const card = data.unnamed[hit.closest('[data-group]').dataset.group]; change({ action: 'name', person: Number(d.is), group: card.group }, `Als ${nameOf(Number(d.is))} gespeichert.`); }
    else if (d.skip) change({ action: 'skip', group: data.unnamed[d.skip].group }, 'Übersprungen.');
    else if (d.face) { const id = Number(d.face); if (selected.has(id)) selected.delete(id); else selected.add(id); hit.setAttribute('aria-pressed', String(selected.has(id))); last = null; paintBar(); }
    else if ('remove' in d) change({ action: 'remove', person: open, faces: [...selected] }, 'Entfernt.');
    else if ('clear' in d) { selected.clear(); paint(); }
    else if ('undo' in d) change({ action: 'undo', undo: last.undo }, '').then(() => Toast.success('Zurückgenommen'));
    else if ('more' in d) locked(async () => { const out = await get(`/api/people/person/${open}?offset=${faces.length}`); faces = faces.concat(out.items); paint(); });
    else if ('hide' in d) change({ action: 'hide', person: open, hidden: !current().hidden }, current().hidden ? 'Wird wieder gezeigt.' : 'Fotos mit dieser Person werden nicht mehr gezeigt.');
    else if ('rename' in d) dialogs('rename');
    else if ('merge' in d) dialogs('merge');
    else if ('delete' in d) dialogs('delete');
    else if ('retry' in d) load();
  }

  host.addEventListener('click', (e) => { const hit = e.target.closest('button'); if (hit && data?.persons && hit.type !== 'submit') click(hit); else if (hit && 'retry' in hit.dataset) load(); });
  host.addEventListener('submit', (e) => {
    const form = e.target.closest('.pp-name');
    if (!form) return;
    e.preventDefault();
    const name = form.elements.name.value.trim();
    if (!name) { form.elements.name.focus(); return; }
    const born = Number(form.elements.born.value);
    change({ action: 'name', name, ...(born ? { birth_year: born } : {}), group: data.unnamed[form.closest('[data-group]').dataset.group].group }, `${name} gespeichert.`);
  });

  Navbar.render('home', null);
  AppShell.crumbs([['Beamer', '/beamer/'], ['Personen']]);
  AppShell.loading(host, 'Personen', 'cards');
  try { Navbar.render('home', await BeamerApi.me()); } catch (e) { Toast.error(e.message); }
  AppShell.render(host, `<header class="app-topbar"><div><h1>Personen</h1><div class="sub">Nur du benennst Personen. Gesichter und Namen bleiben auf dem Server.</div></div><div class="app-topbar-actions" data-page-actions></div></header>
    <div class="pp-tabs" role="tablist" aria-label="Ansicht"><button type="button" role="tab" class="pp-tab" data-tab="name">Benennen</button><button type="button" role="tab" class="pp-tab" data-tab="film">Film erstellen</button></div>
    <p class="pp-note" id="pp-progress" role="status"></p>
    <div id="pp-body" aria-busy="true">${AppShell.skeleton('cards')}</div>
    <div class="pp-bar" id="pp-bar" role="region" aria-label="Auswahl" hidden></div>`);
  load();
})();
