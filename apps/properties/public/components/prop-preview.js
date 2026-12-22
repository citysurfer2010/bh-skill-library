'use strict';
/** Service charge preview of one agreement and year: the way of calculation, overrides, method, draft, release, correction and storno. Nothing is sent. */
window.PropPreview = (() => {
  const { esc, euro, amount, date } = PropUI;
  const METHODS = [{ value: '', label: 'Nicht gewählt' }, { value: 'reading', label: 'Zwischenablesung' }, { value: 'degree_days', label: 'Gradtage (Heizung), Tage (Wasser)' }, { value: 'days', label: 'Tage' }];
  const warn = (text) => `<p class="pr-warn">${esc(text)}</p>`;
  /** A result in words: never a minus amount. */
  const outcome = (cents) => (cents > 0 ? `Nachzahlung ${euro(cents)}` : cents < 0 ? `Guthaben ${euro(-cents)}` : 'Ausgeglichen');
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
  function result(p, viewing) {
    const who = `<p class="pr-muted">${esc([p.tenant_names, p.address].filter(Boolean).join(' · '))}</p>`;
    if (p.cancelled) return `${who}${warn(`Storniert: ${p.cancel_reason}`)}<p class="pr-muted">${esc(`${p.statement.number} hebt ${p.corrects} auf. Der alte Stand bleibt lesbar.`)}</p>${history(p, viewing)}`;
    const lines = p.lines.map((l) => `<li><span>${esc(l.label)}<span class="pr-muted">${esc(l.way || '')}</span></span><span class="pr-num">${esc(euro(l.amount_cents))}</span></li>`).join('');
    const sum = (label, cents, cls = '') => `<li class="${cls}"><strong>${esc(label)}</strong><span class="pr-num">${esc(euro(cents))}</span></li>`;
    const last = p.versions.find((v) => v.number === p.corrects);
    const state = p.released ? `Freigegeben: ${p.statement.number}, Fassung ${p.statement.revision}. Fester Stand, spätere Änderungen wirken nicht mehr darauf.`
      : last?.cancelled ? `Neue Abrechnung nach Storno ${last.number}.` : p.corrects ? `Korrektur zu ${p.corrects} (bisher ${outcome(p.corrected_result_cents)}).` : '';
    return `${who}${p.stale ? warn('Entwurf veraltet, bitte neu speichern') : ''}${p.blockers.map((b) => warn(`Freigabe gesperrt: ${b}`)).join('')}${p.warnings.map(warn).join('')}
      <ul class="pr-calc">${lines}${sum('Umlagefähige Kosten', p.costs_cents, 'pr-sum')}${sum('Grundsteuer', p.tax_cents)}
        ${sum('abzüglich CO2-Anteil Vermieter', -p.co2_cents || 0)}${sum('abzüglich Vorauszahlungen', -p.prepayments_cents || 0)}
        ${sum(p.result_cents > 0 ? 'Nachzahlung' : p.result_cents < 0 ? 'Guthaben' : 'Ausgeglichen', Math.abs(p.result_cents), 'pr-result')}</ul>
      ${state ? `<p class="pr-muted">${esc(state)}</p>` : ''}${history(p, viewing)}`;
  }

  const FORM = `<form class="pr-form" data-override>
    <label class="bh-field"><span class="bh-label">Tatsächlich gezahlte Vorauszahlungen</span><input class="bh-input" name="paid" inputmode="decimal" autocomplete="off"></label>
    <div class="bh-field" data-method><span class="bh-label">Heizkosten im Teiljahr</span><div data-method-pick></div></div>
    <label class="bh-field"><span class="bh-label">Heizkostenanteil laut Zwischenablesung</span><input class="bh-input" name="heating" inputmode="decimal" autocomplete="off" placeholder="kein Ablesewert"></label>
    <label class="pr-check"><input type="checkbox" name="without_co2"> Ablesewert ist bereits ohne CO2-Anteil</label>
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
        await PropApi.cancel(p.statement.number, { version: p.statement.version, reason }); await done();
      } });
  }

  function confirmRelease(p, done) {
    const notes = p.warnings.length ? `<p><strong>Offene Hinweise</strong></p>${p.warnings.map(warn).join('')}` : '';
    const scheduled = p.scheduled ? '<label class="pr-check"><input type="checkbox" name="scheduled"> Vorauszahlungen nach Soll so abrechnen</label>' : '';
    BHModal.open({ title: 'Abrechnung freigeben', submitLabel: 'Freigeben',
      body: `<p>Der gespeicherte Entwurf ${esc(p.statement.number)} (${esc(date(p.period_from))} bis ${esc(date(p.period_to))}, ${esc(outcome(p.statement.result_cents))}) wird fest. Es wird nichts versendet.</p>${notes}${scheduled}`,
      onSubmit: async (form) => {
        if (p.scheduled && !form.elements.scheduled.checked) throw new Error('Bitte die Vorauszahlungen nach Soll bestätigen');
        try { await PropApi.release(p.statement.number, { version: p.statement.version, confirm_scheduled_prepayments: p.scheduled }); } finally { await done(); }
      } });
  }

  /** → refresh(): computes again with what is typed, without touching the inputs. */
  function mount(root, agreement) {
    const box = root.querySelector('[data-preview]');
    box.innerHTML = `<div data-result></div>${FORM}`;
    const form = box.querySelector('form'); const out = box.querySelector('[data-result]');
    const [release, correct, discard, storno] = ['[data-release]', '[data-correct]', '[data-discard]', '[data-cancel-statement]'].map((s) => box.querySelector(s));
    let year = new Date().getFullYear() - 1; let over = {}; let correcting = false; let method = ''; let last = null; let ticket = 0; let viewing = '';
    const select = BHSelectCore.create(form.querySelector('[data-method-pick]'), { value: '', label: 'Heizkosten im Teiljahr', options: METHODS,
      onChange: (v) => { method = v; select.update({ value: v }); attempt(async () => { over = read(); await draw(); }); } });
    const query = () => (viewing ? { statement: viewing } : { year, ...over, ...(correcting ? { correct: 1 } : {}) });

    async function draw({ fill = false } = {}) {
      const mine = ++ticket;
      try {
        const p = await PropUI.slow(() => { if (!out.childElementCount) out.textContent = 'Rechnet …'; }, PropApi.preview(agreement, query()));
        if (mine !== ticket) return;
        last = p; out.innerHTML = result(p, viewing); form.hidden = p.released;
        const current = p.released && !viewing;
        correct.hidden = !current; storno.hidden = !current || !!p.cancelled; discard.hidden = p.released || !p.statement;
        correct.textContent = p.cancelled ? 'Neue Abrechnung erstellen' : 'Korrektur erstellen';
        if (p.released) return;
        release.hidden = !p.statement; release.disabled = p.stale || p.blockers.length > 0;
        form.querySelector('[data-method]').hidden = !(p.part_year || p.heating_method);
        form.elements.paid.placeholder = `laut Vertrag ${amount(p.prepayments_calculated_cents)}`;
        method = p.heating_method || ''; select.update({ value: method });
        if (fill) { form.elements.paid.value = amount(p.paid_override_cents); form.elements.heating.value = amount(p.heating_override_cents); form.elements.without_co2.checked = p.heating_override_co2_deducted; }
      } catch (e) { if (mine === ticket) out.innerHTML = warn(e.message); }
    }
    function read() {
      const values = { heating_method: method, heating_override_co2_deducted: form.elements.without_co2.checked };
      for (const [name, key] of [['paid', 'paid_override_cents'], ['heating', 'heating_override_cents']]) {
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
    out.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el) return;
      e.stopPropagation(); // the panel has its own data-act buttons
      viewing = el.dataset.act === 'view' ? el.dataset.number : ''; draw({ fill: true });
    });
    correct.addEventListener('click', () => { correcting = true; over = {}; draw({ fill: true }); });
    root.querySelector('[data-year]').addEventListener('change', (e) => { const y = Number(e.target.value); if (y > 1900 && y < 2200) { year = y; over = {}; correcting = false; viewing = ''; draw({ fill: true }); } });
    draw({ fill: true });
    return () => draw();
  }

  const frame = () => `<section class="pr-box"><header class="pr-box-head"><h3>Nebenkosten-Vorschau</h3><label class="pr-year">Jahr <input class="bh-input" data-year type="number" inputmode="numeric" value="${new Date().getFullYear() - 1}" min="2000" max="2100"></label></header><div data-preview></div></section>`;

  return { frame, mount };
})();
