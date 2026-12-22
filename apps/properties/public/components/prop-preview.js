'use strict';
/** The calculation of one statement: the way of it, the inputs to compute anew and the confirmations. Nothing is sent. */
window.PropPreview = (() => {
  const { esc, euro, amount, date } = PropUI;
  const METHODS = [{ value: '', label: 'Nicht gewählt' }, { value: 'reading', label: 'Zwischenablesung' }, { value: 'degree_days', label: 'Gradtage (Heizung), Tage (Wasser)' }, { value: 'days', label: 'Tage' }];
  /** Missing costs may be overruled with a reason at the release; every other blocker forbids it. */
  const overrulable = (p, text) => (p.missing_costs || []).includes(text);
  /** Only what blocks the release is red and always open; more than two other hints are folded away. */
  function notices(p, open) {
    const red = p.notices.filter((n) => n.severity === 'blocking').map((n) => PropUI.hint(`${overrulable(p, n.text) ? 'Freigabe nur mit Grund' : 'Freigabe gesperrt'}: ${n.text}`, n.severity));
    if (p.stale) red.unshift(PropUI.hint('Entwurf veraltet, bitte neu speichern', 'blocking'));
    const rest = p.notices.filter((n) => n.severity !== 'blocking').map((n) => PropUI.hint(n.text, n.severity));
    const folded = rest.length > 2 ? `<details class="pr-more" data-hints${open ? ' open' : ''}><summary>${rest.length} Hinweise</summary><div class="pr-hints">${rest.join('')}</div></details>` : rest.join('');
    return `<div class="pr-hints">${red.join('')}${folded}</div>`;
  }
  const outcome = (cents) => PropUI.outcome(cents) || 'Keine Abrechnung';
  const versionText = (v) => `Fassung ${v.revision}: ${v.number}, ${v.cancelled ? 'Storno' : outcome(v.result_cents)}`;
  const blocked = (p) => p.stale || p.blockers.some((t) => !overrulable(p, t));

  /** A draft names the valid version it would replace; every released version has its own address. */
  function history(p, shown) {
    const old = p.versions.filter((v) => v.status === 'released' && v.number !== shown);
    return old.map((v) => {
      const valid = p.statement?.status === 'draft' && v.number === p.corrects && !v.cancelled;
      return `<p class="pr-muted">${esc(versionText(v))}</p><div class="pr-actions"><a class="bh-btn" href="${esc(PropPaths.statement(v.number))}">${esc(`${valid ? 'Gültige Fassung' : 'Fassung'} ${v.number} ansehen`)}</a></div>`;
    }).join('');
  }

  /** The computed part only; the inputs below it are never redrawn. */
  function result(p, ui) {
    const shown = p.statement?.number;
    if (p.cancelled) return `${PropUI.hint(`Storniert: ${p.cancel_reason}`, 'blocking')}<p class="pr-muted">${esc(`${p.statement.number} hebt ${p.corrects} auf. Der alte Stand bleibt lesbar.`)}</p>${history(p, shown)}`;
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
    return `${notices(p, ui.hintsOpen)}
      <ul class="pr-calc">${charges}${extra}</ul>
      ${state ? `<p class="pr-muted">${esc(state)}</p>` : ''}${from}${why}${PropRepairs.section(p.repairs, ui.chosen, !p.released)}${history(p, shown)}`;
  }

  const INPUTS = `<details class="pr-more" data-inputs><summary>Eingaben zum Neurechnen</summary><label class="pr-check"><input type="checkbox" data-only> Nur Reparaturen</label>
    <form class="pr-form" data-override>
    <label class="bh-field"><span class="bh-label">Tatsächlich gezahlte Vorauszahlungen</span><input class="bh-input" name="paid" inputmode="decimal" autocomplete="off"></label>
    <div class="bh-field" data-method><span class="bh-label">Heizkosten im Teiljahr</span><div data-method-pick></div></div>
    <div class="bh-field" data-source hidden><span class="bh-label">Heizkosten aus</span><div data-source-pick></div><div class="pr-muted" data-source-amounts></div></div>
    <label class="bh-field"><span class="bh-label">Heizkostenanteil laut Zwischenablesung</span><input class="bh-input" name="heating" inputmode="decimal" autocomplete="off" placeholder="kein Ablesewert"></label>
    <label class="pr-check"><input type="checkbox" name="without_co2"> Ablesewert ist bereits ohne CO2-Anteil</label>
    <label class="bh-field"><span class="bh-label">Warmwasser laut Zwischenablesung</span><input class="bh-input" name="hot" inputmode="decimal" autocomplete="off" placeholder="kein Ablesewert"></label>
    <label class="bh-field"><span class="bh-label">Kaltwasser laut Zwischenablesung</span><input class="bh-input" name="cold_water" inputmode="decimal" autocomplete="off" placeholder="kein Ablesewert"></label>
    <div class="pr-actions"><button type="submit" class="bh-btn">Neu rechnen</button></div></form></details>`;

  const AMOUNTS = [['paid', 'paid_override_cents'], ['heating', 'heating_override_cents'], ['hot', 'hot_water_override_cents'], ['cold_water', 'cold_water_override_cents']];
  /** The two choices of the inputs; onChange gets (name, value). → show(p, fill) writes what the computation says into the inputs. */
  function inputs(root, onChange) {
    const form = root.querySelector('[data-override]');
    const pick = (slot, name, label, options) => {
      const select = BHSelectCore.create(form.querySelector(slot), { value: '', label, options, onChange: (v) => { select.update({ value: v }); onChange(name, v); } });
      return select;
    };
    const method = pick('[data-method-pick]', 'heating_method', 'Heizkosten im Teiljahr', METHODS);
    const source = pick('[data-source-pick]', 'heating_source', 'Heizkosten aus', []);
    return function show(p, fill) {
      form.querySelector('[data-method]').hidden = !(p.part_year || p.heating_method);
      form.elements.paid.placeholder = `laut Vertrag ${amount(p.prepayments_calculated_cents)}`;
      method.update({ value: p.heating_method || '' });
      // two sources bill the heating: the server says what each comes to and whether one has to be chosen
      const found = p.heating_sources || [];
      const box = form.querySelector('[data-source]');
      box.hidden = !found.length;
      source.update({ value: p.heating_source || '', options: [{ value: '', label: 'Nicht gewählt' }, ...found.map((s) => ({ value: s.source, label: s.label }))] });
      box.querySelector('.bh-label').classList.toggle('bh-label-required', !!p.heating_choice_needed);
      box.querySelector('[data-source-amounts]').innerHTML = found.map((s) => `<div>${esc(`${s.label}: Heizkosten ${euro(s.amount_cents)}, ${outcome(s.result_cents)}`)}</div>`).join('');
      if (fill) { form.elements.paid.value = amount(p.paid_override_cents); form.elements.heating.value = amount(p.heating_override_cents); form.elements.without_co2.checked = !!p.heating_override_co2_deducted; form.elements.hot.value = amount(p.hot_water_override_cents); form.elements.cold_water.value = amount(p.cold_water_override_cents); }
      if ((p.part_year && !p.heating_method) || p.heating_choice_needed) root.querySelector('[data-inputs]').open = true;
      return { heating_method: p.heating_method || '', heating_source: p.heating_source || '' };
    };
  }

  /** What is typed in the inputs; choices: { heating_method, heating_source }. */
  function read(root, choices) {
    const form = root.querySelector('[data-override]');
    const values = { ...choices, heating_override_co2_deducted: form.elements.without_co2.checked };
    for (const [name, key] of AMOUNTS) {
      const v = PropUI.parseAmount(form.elements[name].value);
      if (v === null) throw new Error('Bitte als Betrag, z. B. 1.234,50');
      values[key] = v;
    }
    return values;
  }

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

  return { INPUTS, result, inputs, read, blocked, confirmDiscard, confirmCancel, confirmRelease };
})();
