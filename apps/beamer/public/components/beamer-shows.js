'use strict';
/** Picture shows on the control page: tiles, and the dialog for an own show (/shows/new, /shows/<id>). */
window.BeamerShows = (() => {
  const esc = (s) => AppShell.esc(s);
  const icon = (d) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const PICTURE = icon('M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01');
  const PENCIL = icon('M4 20h4L19 9l-4-4L4 16zM13 7l4 4');
  const KINDS = [['', 'Alle Ereignisse und Alben'], ['shooting', 'Familienshootings'], ['ski', 'Skiurlaube'], ['summer', 'Sommerurlaube'], ['christmas', 'Weihnachten'], ['travel', 'Reisen'], ['album', 'Alben']];
  const PER = [[5, '5 Fotos'], [12, '12 Fotos'], [20, '20 Fotos'], [40, '40 Fotos']];
  const FIRST = 8;
  let shows = []; let open = false; let el = null;

  // A person film is edited on the page "Personen"; its not saved draft is no show of its own.
  const tile = (s) => `<div class="bm-show"><button type="button" class="bm-station" data-send="/shows/play" data-label="${esc(s.label)}" data-body="${esc(JSON.stringify({ id: s.id }))}" data-now="show:${esc(s.id)}">${PICTURE}<span><b>${esc(s.label)}</b><small>${esc(s.when)}</small><small>${s.photos} Fotos · ${esc(s.music.label)}</small></span></button>${s.type === 'own' && !s.personal ? `<button type="button" class="bm-show-edit" data-show-edit="${esc(s.id)}" aria-label="${esc(s.label)} bearbeiten">${PENCIL}</button>` : ''}</div>`;
  function draw(state) {
    const list = open ? shows : shows.slice(0, FIRST);
    const body = state ? `<p class="bm-hint">${esc(state)}</p>` : shows.length ? `<div class="bm-stations bm-shows">${list.map(tile).join('')}</div>${shows.length > FIRST ? `<button type="button" class="bh-btn bm-show-more" data-show-more aria-expanded="${open}">${open ? 'Weniger zeigen' : `Alle ${shows.length} zeigen`}</button>` : ''}` : '<p class="bm-hint">Noch keine Bilderschau gefunden.</p>';
    el.innerHTML = `<div class="bm-head"><h2>Bilderschauen</h2><button type="button" class="bh-btn bh-btn-sm" data-show-new>Neue Bilderschau</button></div>${body}`;
  }
  async function load() { try { shows = (await BeamerApi.shows.list()).shows; draw(); } catch { draw('Bilderschauen gerade nicht abrufbar.'); } if (el.dispatchEvent) el.dispatchEvent(new CustomEvent('shows-drawn', { bubbles: true })); }

  const path = (p) => { if (location.pathname !== window.APP_BASE + p) history.pushState(null, '', window.APP_BASE + p); };
  const row = (p, on) => `<label class="bm-part"><input type="checkbox" value="${esc(p.id)}" ${on ? 'checked' : ''}><span><b>${esc(p.label)}</b><small>${esc(p.when)}</small></span><small>${p.photos} Fotos</small></label>`;
  const fold = (s) => s.toLowerCase();

  async function edit(id) {
    const show = id ? shows.find((s) => s.id === id && s.type === 'own' && !s.personal) : null;
    if (id && !show) { Toast.error('Diese eigene Bilderschau gibt es nicht mehr.'); path('/'); return; }
    let data;
    try { data = await BeamerApi.shows.sources(); } catch (e) { Toast.error(e.message); path('/'); return; }
    path(id ? `/shows/${id}` : '/shows/new');
    const chosen = new Set(show ? show.parts : []); const form = { kind: '', per: show ? show.per_part : 12, music: show ? show.music.id : 'relax' };
    const per = PER.some(([n]) => n === form.per) ? PER : [...PER, [form.per, `${form.per} Fotos`]];
    const field = (label, slot) => `<div class="bm-field"><span class="bh-label">${label}</span><div data-slot="${slot}"></div></div>`;
    const dialog = BHModal.open({
      title: show ? 'Bilderschau bearbeiten' : 'Neue Bilderschau', submitLabel: 'Speichern',
      body: `<label class="bh-label" for="show-title">Name</label><input id="show-title" class="bh-input" name="title" maxlength="60" required autocomplete="off" placeholder="Zum Beispiel: Sommer am Meer" value="${esc(show ? show.label : '')}">
        <div class="bm-part-filter"><input class="bh-input" type="search" data-find placeholder="Suchen, zum Beispiel 2024" aria-label="Ereignisse und Alben suchen"><div data-slot="kind"></div></div>
        <div class="bm-parts" role="group" aria-label="Ereignisse und Alben"></div><p class="bm-hint" data-count aria-live="polite"></p>
        <div class="bm-field-row">${field('Je Ereignis höchstens', 'per')}${field('Musik', 'music')}</div>${show ? '<button type="button" class="bh-btn bm-show-delete" data-delete>Bilderschau löschen</button>' : ''}`,
      onOpen(d) {
        d.classList.add('bm-show-dialog');
        const box = d.querySelector('.bm-parts'); const find = d.querySelector('[data-find]');
        const list = () => { const words = fold(find.value).split(/\s+/).filter(Boolean); return data.parts.filter((p) => (!form.kind || p.kind === form.kind) && words.every((w) => fold(`${p.label} ${p.when}`).includes(w))); };
        const count = () => { d.querySelector('[data-count]').textContent = chosen.size ? `${chosen.size} ausgewählt` : 'Noch nichts ausgewählt'; };
        // What is already chosen stays on top, so nothing is hidden further down a long list.
        const paint = () => { const hits = list(); box.innerHTML = [...hits.filter((p) => chosen.has(p.id)), ...hits.filter((p) => !chosen.has(p.id))].map((p) => row(p, chosen.has(p.id))).join('') || '<p class="bm-hint">Nichts gefunden.</p>'; count(); };
        const select = (slot, options, value, onChange) => { const s = BHSelectCore.create(d.querySelector(`[data-slot="${slot}"]`), { label: { kind: 'Art', per: 'Fotos je Ereignis', music: 'Musik' }[slot], value, searchable: false, options: options.map(([v, label]) => ({ value: v, label })), onChange: (v) => { s.update({ value: v }); onChange(v); } }); };
        select('kind', KINDS, form.kind, (v) => { form.kind = v; paint(); });
        select('per', per, form.per, (v) => { form.per = v; });
        select('music', data.music.map((m) => [m.id, m.label]), form.music, (v) => { form.music = v; });
        box.addEventListener('change', (e) => { if (e.target.checked) chosen.add(e.target.value); else chosen.delete(e.target.value); if (chosen.size) d.querySelector('.bh-modal-error').hidden = true; count(); });
        find.addEventListener('input', paint);
        find.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
        d.addEventListener('close', () => { if (location.pathname.startsWith(`${window.APP_BASE}/shows/`)) path('/'); });
        const del = d.querySelector('[data-delete]');
        if (del) del.addEventListener('click', () => { dialog.close(); confirmDelete(show); });
        paint();
      },
      async onSubmit(f) {
        if (!chosen.size) throw new Error('Bitte mindestens ein Ereignis oder Album auswählen');
        await BeamerApi.shows.save(id, { title: f.title.value.trim(), parts: [...chosen], per_part: form.per, music: form.music });
        await load(); Toast.success('Bilderschau gespeichert');
      },
    });
  }
  function confirmDelete(show) {
    BHModal.open({ title: `„${esc(show.label)}“ löschen?`, body: 'Die Fotos selbst bleiben erhalten.', submitLabel: 'Löschen', busyLabel: 'Löscht …', danger: true,
      async onSubmit() { await BeamerApi.shows.remove(show.id); await load(); Toast.success('Bilderschau gelöscht'); } });
  }
  function fromPath() { const m = location.pathname.match(/\/shows\/([a-z0-9]+)$/); if (m) edit(m[1] === 'new' ? null : m[1]); }

  async function mount(node) {
    el = node; draw('Wird geladen …');
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if ('showNew' in b.dataset) edit(null); else if (b.dataset.showEdit) edit(b.dataset.showEdit);
      else if ('showMore' in b.dataset) { open = !open; draw(); el.dispatchEvent(new CustomEvent('shows-drawn', { bubbles: true })); el.querySelector('[data-show-more]').focus(); }
    });
    window.addEventListener('popstate', () => { if (!BHModal.back()) fromPath(); });
    await load(); fromPath();
  }
  return { mount };
})();
