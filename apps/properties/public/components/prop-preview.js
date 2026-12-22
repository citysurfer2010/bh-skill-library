'use strict';
/** Service charge preview of one agreement and year: the way of calculation, overrides, method, draft, release, correction and storno. Nothing is sent. */
window.PropPreview = (() => {
  const { esc, euro, amount, date } = PropUI;
  const METHODS = [{ value: '', label: 'Nicht gewählt' }, { value: 'reading', label: 'Zwischenablesung' }, { value: 'degree_days', label: 'Gradtage (Heizung), Tage (Wasser)' }, { value: 'days', label: 'Tage' }];
  const warn = (text) => PropUI.hint(text, 'blocking');
  /** Missing costs may be overruled with a reason at the release; every other blocker forbids it. */
  const overrulable = (p, text) => (p.missing_costs || []).includes(text);
  /** Only what blocks the release is red. */
  const notices = (p) => p.notices.map((n) => PropUI.hint(n.severity === 'blocking' ? `${overrulable(p, n.text) ? 'Freigabe nur mit Grund' : 'Freigabe gesperrt'}: ${n.text}` : n.text, n.severity)).join('');
  const outcome = (cents) => PropUI.outcome(cents) || 'Keine Abrechnung';
  const versionText = (v) => `Fassung ${v.revision}: ${v.number}, ${v.cancelled ? 'Storno' : outcome(v.result_cents)}`;
  const act = (name, label, more = '') => `<button type="button" class="bh-btn" data-act="${name}" ${more}>${esc(label)}</button>`;

  /** A draft names the valid version it would replace; every released version can be opened. */
  function history(p, viewing) {
    const old = p.versions.filter((v) => v.status === 'released' && v.number !== p.statement?.number);
    const rows = old.map((v) => {
      const valid = !viewing && p.statement?.status === 'draft' && v.number === p.corrects && !v.cancelled;
      return `<p class="pr-muted">${esc(versionText(v))}</p><div class="pr-actions">${act('view', `${valid ? 'Gültige Fassung' : 'Fassung'} ${v.number} ansehen`, `data-number="${esc(v.number)}"`)}</div>`;
    }).join('');
    return `${viewing ? `<div class="pr-actions">${act('back', p.versions.some((v) => v.status === 'draft') ? 'Zurück zum Entwurf' : 'Zurück')}</div>` : ''}${rows}`;
  }

  /** The computed part only; the inputs beside it are never redrawn. */
  function result(p, viewing, ui) {
    const who = `<p class="pr-muted">${esc([p.tenant_names, p.address].filter(Boolean).join(' · '))}</p>`;
    if (p.cancelled) return `${who}${warn(`Storniert: ${p.cancel_reason}`)}<p class="pr-muted">${esc(`${p.statement.number} hebt ${p.corrects} auf. Der alte Stand bleibt lesbar.`)}</p>${history(p, viewing)}`;
    const line = (l) => `<li><span>${esc(l.label)}<span class="pr-muted">${esc(l.way || '')}</span></span><span class="pr-num">${esc(euro(l.amount_cents))}</span></li>`;
    const lines = p.lines.filter((l) => l.kind !== 'repair').map(line).join('');
    const own = p.lines.filter((l) => l.kind === 'repair');
    const sum = (label, cents, cls = '') => `<li class="${cls}"><strong>${esc(label)}</strong><span class="pr-num">${esc(euro(cents))}</span></li>`;
    const last = p.versions.find((v) => v.number === p.corrects);
    const state = p.released ? `Freigegeben: ${p.statement.number}, Fassung ${p.statement.revision}. Fester Stand, spätere Änderungen wirken nicht mehr darauf.`
      : last?.cancelled ? `Neue Abrechnung nach Storno ${last.number}.` : p.corrects ? `Korrektur zu ${p.corrects} (bisher ${outcome(p.corrected_result_cents)}).` : '';
    const charges = p.repairs_only ? '' : `${lines}${sum('Umlagefähige Kosten', p.costs_cents, 'pr-sum')}${sum('Grundsteuer', p.tax_cents)}
        ${sum('abzüglich CO2-Anteil Vermieter', -p.co2_cents || 0)}${sum('abzüglich Vorauszahlungen', -p.prepayments_cents || 0)}
        ${p.result_cents === null ? '' : sum(p.result_cents > 0 ? 'Nachzahlung' : p.result_cents < 0 ? 'Guthaben des Mieters' : 'Ausgeglichen', Math.abs(p.result_cents), 'pr-result')}`;
    // repair costs are no operating costs: a part of their own after the result
    const extra = own.length ? `<li class="pr-sum"><strong>Reparaturkosten (keine Betriebskosten, gesonderte Position)</strong></li>${own.map(line).join('')}${sum('Summe Reparaturkosten', p.repairs_cents)}
        ${sum(p.total_cents < 0 ? 'Gesamtbetrag Guthaben des Mieters' : 'Gesamtbetrag Nachzahlung', Math.abs(p.total_cents), 'pr-result')}` : '';
    const why = p.released && p.statement?.missing_costs_reason ? `<p class="pr-muted">${esc(`Ohne fehlende Posten freigegeben, weil: ${p.statement.missing_costs_reason}`)}</p>` : '';
    const from = p.released && p.heating_source_label ? `<p class="pr-muted">${esc(`Heizkosten aus: ${p.heating_source_label}`)}</p>` : '';
    const delivery = p.released && !viewing && !p.cancelled && p.statement ? PropDelivery.section(p) : '';
    return `${who}<div class="pr-hints">${p.stale ? warn('Entwurf veraltet, bitte neu speichern') : ''}${notices(p)}</div>
      <ul class="pr-calc">${charges}${extra}</ul>
      ${state ? `<p class="pr-muted">${esc(state)}</p>` : ''}${from}${why}${delivery}${PropRepairs.section(p.repairs, ui.chosen, !p.released)}${history(p, viewing)}`;
  }

  const FORM = `<form class="pr-form" data-override>
    <label class="bh-field"><span class="bh-label">Tatsächlich gezahlte Vorauszahlungen</span><input class="bh-input" name="paid" inputmode="decimal" autocomplete="off"></label>
    <div class="bh-field" data-method><span class="bh-label">Heizkosten im Teiljahr</span><div data-method-pick></div></div>
    <div class="bh-field" data-source hidden><span class="bh-label">Heizkosten aus</span><div data-source-pick></div><div class="pr-muted" data-source-amounts></div></div>
    <label class="bh-field"><span class="bh-label">Heizkostenanteil laut Zwischenablesung</span><input class="bh-input" name="heating" inputmode="decimal" autocomplete="off" placeholder="kein Ablesewert"></label>
    <label class="pr-check"><input type="checkbox" name="without_co2"> Ablesewert ist bereits ohne CO2-Anteil</label>
    <label class="bh-field"><span class="bh-label">Warmwasser laut Zwischenablesung</span><input class="bh-input" name="hot" inputmode="decimal" autocomplete="off" placeholder="kein Ablesewert"></label>
    <label class="bh-field"><span class="bh-label">Kaltwasser laut Zwischenablesung</span><input class="bh-input" name="cold_water" inputmode="decimal" autocomplete="off" placeholder="kein Ablesewert"></label>
    <div class="pr-actions"><button type="submit" class="bh-btn">Neu rechnen</button><button type="button" class="bh-btn" data-save>Als Entwurf speichern</button>
    <button type="button" class="bh-btn bh-btn-primary" data-release hidden>Freigeben</button></div></form>
    <div class="pr-actions"><button type="button" class="bh-btn" data-discard hidden>Entwurf verwerfen</button><button type="button" class="bh-btn" data-correct hidden></button>
    <button type="button" class="bh-btn bh-btn-danger" data-cancel-statement hidden>Stornieren</button></div>`;

  function confirmDiscard(p, done) {
    BHModal.open({ title: 'Entwurf verwerfen', danger: true, submitLabel: 'Verwerfen',
      body: `<p>${esc(`Den Entwurf ${p.statement.number} verwerfen?${p.corrects ? ` Die Fassung ${p.corrects} bleibt gültig.` : ''}`)}</p>`,
      onSubmit: async () => { await PropApi.archive('utility_statement', p.statement.number, p.statement.version); await done(); } });
  }

  function confirmCancel(p, done) {
    BHModal.open({ title: 'Abrechnung stornieren', danger: true, submitLabel: 'Stornieren',
      body: `<p>${esc(`${p.statement.number} (${outcome(p.result_cents)}) stornieren? Der alte Stand bleibt lesbar, es wird nichts versendet.`)}</p>
        <label class="bh-field"><span class="bh-label bh-label-required">Grund</span><textarea class="bh-input" name="reason" rows="3" maxlength="2000" required></textarea></label>`,
      onSubmit: async (form) => {
        const reason = form.elements.reason.value.trim();
        if (!reason) throw new Error('Grund für das Storno fehlt');
        const out = await PropApi.cancel(p.statement.number, { version: p.statement.version, reason });
        for (const note of out.notes || []) Toast.show(note, note.startsWith('Achtung') ? 'error' : 'success');
        await done();
      } });
  }

  function confirmRelease(p, done) {
    const open = p.notices.filter((n) => n.severity !== 'blocking');
    const notes = open.length ? `<p><strong>Offene Hinweise</strong></p>${open.map((n) => PropUI.hint(n.text, n.severity)).join('')}` : '';
    const missing = p.missing_costs?.length ? `${p.missing_costs.map((t) => PropUI.hint(t, 'blocking')).join('')}<label class="pr-check"><input type="checkbox" name="missing"> Trotzdem ohne diese Posten freigeben</label>
      <label class="bh-field" data-field="missing_reason"><span class="bh-label bh-label-required">Grund</span><textarea class="bh-input" name="missing_reason" rows="2" maxlength="2000"></textarea></label>` : '';
    const scheduled = `${p.scheduled ? '<label class="pr-check"><input type="checkbox" name="scheduled"> Vorauszahlungen nach Soll so abrechnen</label>' : ''}${p.needs_co2_check ? '<label class="pr-check"><input type="checkbox" name="co2"> CO2-Anteil geprüft</label>' : ''}`;
    BHModal.open({ title: 'Abrechnung freigeben', submitLabel: 'Freigeben',
      body: `${missing}<p>Der gespeicherte Entwurf ${esc(p.statement.number)} (${esc(date(p.period_from))} bis ${esc(date(p.period_to))}, ${esc(outcome(p.statement.result_cents))}) wird fest. Es wird nichts versendet.</p>${notes}${scheduled}`,
      onSubmit: async (form) => {
        if (p.scheduled && !form.elements.scheduled.checked) throw new Error('Bitte die Vorauszahlungen nach Soll bestätigen');
        if (p.needs_co2_check && !form.elements.co2.checked) throw new Error('Bitte bestätigen, dass der CO2-Anteil geprüft ist');
        const body = { version: p.statement.version, confirm_scheduled_prepayments: p.scheduled, confirm_co2_checked: p.needs_co2_check };
        if (missing) {
          const reason = form.elements.missing_reason.value.trim();
          if (!form.elements.missing.checked || !reason) throw new Error('Ohne die fehlenden Posten: Häkchen setzen und den Grund angeben.');
          Object.assign(body, { confirm_missing_costs: true, missing_costs_reason: reason });
        }
        try { await PropApi.release(p.statement.number, body); } finally { await done(); }
      } });
  }

  /** → refresh(): computes again with what is typed, without touching the inputs. */
  function mount(root, agreement, first = lastYear()) {
    const box = root.querySelector('[data-preview]');
    box.innerHTML = `<label class="pr-check"><input type="checkbox" data-only> Nur Reparaturen</label><div data-result></div>${FORM}`;
    const only = box.querySelector('[data-only]'); const ui = { chosen: new Set() };
    const form = box.querySelector('form'); const out = box.querySelector('[data-result]');
    const [release, correct, discard, storno] = ['[data-release]', '[data-correct]', '[data-discard]', '[data-cancel-statement]'].map((s) => box.querySelector(s));
    let year = first; let over = {}; let correcting = false; let method = ''; let source = ''; let last = null; let ticket = 0; let viewing = '';
    const select = BHSelectCore.create(form.querySelector('[data-method-pick]'), { value: '', label: 'Heizkosten im Teiljahr', options: METHODS,
      onChange: (v) => { method = v; select.update({ value: v }); attempt(async () => { over = read(); await draw(); }); } });
    const sources = BHSelectCore.create(form.querySelector('[data-source-pick]'), { value: '', label: 'Heizkosten aus', options: [],
      onChange: (v) => { source = v; sources.update({ value: v }); attempt(async () => { over = read(); await draw(); }); } });
    /** Two sources bill the heating: the server says what each comes to and whether one has to be chosen. */
    function offer(p) {
      const found = p.heating_sources || [];
      const box_ = form.querySelector('[data-source]');
      box_.hidden = !found.length;
      source = p.heating_source || '';
      sources.update({ value: source, options: [{ value: '', label: 'Nicht gewählt' }, ...found.map((s) => ({ value: s.source, label: s.label }))] });
      box_.querySelector('.bh-label').classList.toggle('bh-label-required', !!p.heating_choice_needed);
      box_.querySelector('[data-source-amounts]').innerHTML = found.map((s) => `<div>${esc(`${s.label}: Heizkosten ${euro(s.amount_cents)}, ${outcome(s.result_cents)}`)}</div>`).join('');
    }
    const query = () => (viewing ? { statement: viewing } : { year, ...over, ...(only.checked ? { repairs_only: 1 } : {}), ...(correcting ? { correct: 1 } : {}) });

    async function draw({ fill = false } = {}) {
      const mine = ++ticket;
      try {
        const p = await PropUI.slow(() => { if (!out.childElementCount) out.textContent = 'Rechnet …'; }, PropApi.preview(agreement, query()));
        if (mine !== ticket) return;
        last = p; out.innerHTML = result(p, viewing, ui); form.hidden = p.released;
        const current = p.released && !viewing;
        correct.hidden = !current; storno.hidden = !current || !!p.cancelled; discard.hidden = p.released || !p.statement;
        correct.textContent = p.cancelled ? 'Neue Abrechnung erstellen' : 'Korrektur erstellen';
        PropLetter.attach(box, current && !p.cancelled ? p.statement.number : null, () => draw());
        if (p.released) return;
        release.hidden = !p.statement; release.disabled = p.stale || p.blockers.some((t) => !overrulable(p, t));
        form.querySelector('[data-method]').hidden = !(p.part_year || p.heating_method);
        form.elements.paid.placeholder = `laut Vertrag ${amount(p.prepayments_calculated_cents)}`;
        method = p.heating_method || ''; select.update({ value: method });
        offer(p);
        if (fill) { form.elements.paid.value = amount(p.paid_override_cents); form.elements.heating.value = amount(p.heating_override_cents); form.elements.without_co2.checked = p.heating_override_co2_deducted; form.elements.hot.value = amount(p.hot_water_override_cents); form.elements.cold_water.value = amount(p.cold_water_override_cents); }
      } catch (e) { if (mine === ticket) out.innerHTML = warn(e.message); }
    }
    function read() {
      const values = { heating_method: method, heating_source: source, heating_override_co2_deducted: form.elements.without_co2.checked };
      for (const [name, key] of [['paid', 'paid_override_cents'], ['heating', 'heating_override_cents'], ['hot', 'hot_water_override_cents'], ['cold_water', 'cold_water_override_cents']]) {
        const v = PropUI.parseAmount(form.elements[name].value);
        if (v === null) throw new Error('Bitte als Betrag, z. B. 1.234,50');
        values[key] = v;
      }
      return values;
    }
    const attempt = async (work) => { try { await work(); } catch (e) { Toast.show(e.message, 'error'); } };
    form.addEventListener('submit', (e) => { e.preventDefault(); attempt(async () => { over = read(); await draw(); }); });
    form.querySelector('[data-save]').addEventListener('click', () => attempt(async () => {
      over = read(); await PropApi.saveStatement(agreement, { ...query(), version: last?.statement?.version }); Toast.show('Entwurf gespeichert', 'success'); correcting = false; await draw();
    }));
    const anew = async () => { over = {}; correcting = false; await draw({ fill: true }); };
    release.addEventListener('click', () => confirmRelease(last, anew));
    discard.addEventListener('click', () => confirmDiscard(last, anew));
    storno.addEventListener('click', () => confirmCancel(last, anew));
    async function decide(decision) {
      const reason = out.querySelector('[data-reason]').value.trim();
      await PropApi.decideRepairs(agreement, { year, items: [...ui.chosen].map((cost_ref) => ({ cost_ref, decision, reason })) });
      ui.chosen.clear();
      await draw();
    }
    out.addEventListener('change', (e) => {
      const c = e.target.closest('[data-cost]');
      if (!c) return;
      ui.chosen[c.checked ? 'add' : 'delete'](c.dataset.cost);
      out.querySelectorAll('[data-decide]').forEach((b) => { b.disabled = !ui.chosen.size; });
    });
    only.addEventListener('change', () => { over = {}; correcting = false; viewing = ''; ui.chosen.clear(); draw({ fill: true }); });
    out.addEventListener('click', (e) => {
      const d = e.target.closest('[data-decide]');
      if (d) { attempt(() => decide(d.dataset.decide)); return; }
      const el = e.target.closest('[data-act]');
      if (!el) return;
      e.stopPropagation(); // the panel has its own data-act buttons
      if (el.dataset.act === 'delivery') { PropDelivery.run(last, () => draw()); return; }
      viewing = el.dataset.act === 'view' ? el.dataset.number : ''; draw({ fill: true });
    });
    correct.addEventListener('click', () => { correcting = true; over = {}; draw({ fill: true }); });
    root.querySelector('[data-year]').addEventListener('change', (e) => { const y = Number(e.target.value); if (y > 1900 && y < 2200) { year = y; ui.chosen.clear(); over = {}; correcting = false; viewing = ''; draw({ fill: true }); } });
    draw({ fill: true });
    return () => draw();
  }

  const lastYear = () => Number(PropUI.today().slice(0, 4)) - 1;
  const frame = (year = lastYear()) => `<section class="pr-box"><header class="pr-box-head"><h3>Nebenkosten-Vorschau</h3><label class="pr-year">Jahr <input class="bh-input" data-year type="number" inputmode="numeric" value="${Number(year)}" min="2000" max="2100"></label></header><div data-preview></div></section>`;

  return { frame, mount };
})();
