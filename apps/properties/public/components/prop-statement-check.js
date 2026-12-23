'use strict';
/** Step „Berechnung prüfen“: the result, what each receipt brought in, and every position with its amount on the paper. */
window.PropStatementCheck = (() => {
  const { esc, euro, amount } = PropUI;
  const sumOf = (lines) => lines.reduce((s, l) => s + l.amount_cents, 0);
  const DOC_KINDS = ['cost', 'co2', 'tax', 'repair'];

  /** The paper a line was computed from: stored at the line, else found by label and amount. */
  const sourceOf = (line, receipts) => receipts?.sources.find((s) => s.label === line.label && s.base_cents === line.base_cents) || null;

  function tiles(p) {
    const costs = p.costs_cents + p.tax_cents - p.co2_cents + (p.repairs_cents || 0);
    const tile = (name, value) => `<div><span>${name}</span><strong>${esc(value)}</strong></div>`;
    return `<div class="pr-nk-sum">${tile(p.repairs_cents ? 'Kosten mit Reparaturen' : 'Kosten', euro(costs))}${tile('Vorauszahlungen', euro(p.prepayments_cents || 0))}
      ${tile(p.total_cents < 0 ? 'Guthaben' : p.total_cents > 0 ? 'Nachzahlung' : 'Ergebnis', p.total_cents === null ? 'Keine Abrechnung' : euro(Math.abs(p.total_cents)))}</div>`;
  }

  function box(r) {
    return `<li data-receipt="${esc(r.document_ref || '')}">${r.document_ref ? `<button type="button" class="bh-btn" data-open-receipt="${esc(r.document_ref)}">${esc(r.title)} öffnen</button>` : `<span class="pr-muted">${esc(r.title)}: kein Beleg hinterlegt.</span>`}</li>`;
  }

  /** How the amount came about, from what the line carries. */
  function way(l, keys) {
    // a whole year needs no counting of days
    const own = String(l.way || '').split('; ').pop();
    const calc = Number.isInteger(l.numerator) && l.numerator === l.denominator && / Tage$/.test(own) ? '' : own;
    const number = (n) => n.toLocaleString('de-DE', { maximumFractionDigits: 4 });
    const parts = [Number.isInteger(l.total_cents) && `${euro(l.total_cents)} gesamt`, [keys?.[l.allocation_key] || l.allocation_key, Number.isFinite(l.key_share) && Number.isFinite(l.key_total) && `${number(l.key_share)} von ${number(l.key_total)}`].filter(Boolean).join(' ')].filter(Boolean);
    return [parts.join(' · '), calc].filter(Boolean).map((t) => `<span class="pr-muted">${esc(t)}</span>`).join('');
  }

  function line(l, m) {
    const source = sourceOf(l, m.receipts);
    const document = l.document_ref || source?.document_ref;
    const paper = DOC_KINDS.includes(l.kind);
    const cents = Math.abs(l.base_cents);
    const found = m.found?.[l.position];
    let act = '';
    if (paper && document) act = `<button type="button" class="bh-btn pr-find" data-show="${esc(document)}" data-cents="${cents}" data-line="${l.position}">${PropStatementItems.FIND}Im Beleg zeigen</button>`;
    else if (paper && m.receipts) act = '<span class="pr-muted">Kein Beleg hinterlegt.</span>';
    return `<li class="pr-line"><span class="pr-line-name">${esc(l.label)}</span><span class="pr-num">${esc(euro(l.amount_cents))}</span>
      ${paper ? `<span class="pr-muted">Laut Beleg ${esc(amount(cents))} €</span>` : ''}${way(l, m.receipts?.keys)}${act}${found ? `<p class="pr-line-found${found.none ? ' is-none' : ''}" role="status">${esc(found.text)}</p>` : ''}</li>`;
  }

  const total = (label, cents, cls = '') => `<li class="${cls}"><strong>${esc(label)}</strong><span class="pr-num">${esc(euro(cents))}</span></li>`;

  /** The cost lines: as they stand on the papers (a draft, switchable), or as released. */
  function costs(p, m) {
    const items = PropStatementItems;
    const heated = (l) => l.kind === 'heating' || (['cost', 'co2'].includes(l.kind) && sourceOf(l, m.receipts)?.heating);
    const charged = p.lines.filter((l) => ['cost', 'co2', 'heating'].includes(l.kind));
    const rows = items.all(m);
    const can = items.editable(p, m);
    const h = { m, can, way: (l) => way(l, m.receipts?.keys) };
    // a released statement shows exactly its lines; only what is hidden stands beside them
    const lines = new Map(p.released ? [] : rows.map((i) => [i.number, charged.filter((l) => sourceOf(l, m.receipts)?.item === i.number)]));
    const taken = new Set([...lines.values()].flat());
    const group = (name, heating) => {
      const own = rows.filter((i) => !p.released && i.allocatable && i.heating === heating).map((i) => items.row(i, lines.get(i.number), h));
      const rest = charged.filter((l) => !taken.has(l) && !!heated(l) === heating);
      if (!own.length && !rest.length) return '';
      return `<section><h4>${name}</h4><ul>${own.join('')}${rest.map((l) => line(l, m)).join('')}${total(`Zwischensumme ${name}`, sumOf(charged.filter((l) => !!heated(l) === heating)), 'pr-sum')}</ul></section>`;
    };
    const off = rows.filter((i) => !i.allocatable);
    const hidden = off.length ? `<section class="pr-nk-off" data-off><h4>Nicht in der Abrechnung</h4><ul>${off.map((i) => items.row(i, [], h)).join('')}</ul></section>` : '';
    const note = !p.released && !m.viewing && !p.statement && rows.length ? '<p class="pr-muted">Zum Ein- und Ausblenden oder Ändern erst als Entwurf speichern.</p>' : '';
    const intro = can ? '<p class="pr-muted">Ausgeschaltete Zeilen stehen nicht im Brief und zählen nicht mit.</p>' + (m.receipts?.others?.length ? PropUI.hint(`Die Zeilen gehören zur Wohnung: Änderungen gelten auch für die Abrechnung von ${m.receipts.others.join(', ')}.`, 'info') : '') : '';
    return `${note}${intro}${can ? PropItemImport.view(m, 'top') : ''}${group('Betriebskosten', false)}${group('Heizung und Warmwasser', true)}${hidden}${can && m.receipts ? `<div class="pr-actions">${items.adding(m)}${PropItemImport.view(m, 'end')}</div>` : ''}${items.sums(m)}`;
  }

  function charges(p, m) {
    const rest = [['Grundsteuer', p.lines.filter((l) => l.kind === 'tax')], ['Vorauszahlungen', p.lines.filter((l) => l.kind === 'prepayment')]];
    const html = costs(p, m) + rest.filter(([, lines]) => lines.length).map(([name, lines]) => `<section><h4>${name}</h4><ul>${lines.map((l) => line(l, m)).join('')}${total(`Zwischensumme ${name}`, sumOf(lines), 'pr-sum')}</ul></section>`).join('');
    const overall = p.repairs_only ? '' : `<section><h4>Ergebnis</h4><ul>${total('Umlagefähige Kosten', p.costs_cents)}${total('Grundsteuer', p.tax_cents)}
      ${total('abzüglich CO2-Anteil Vermieter', -p.co2_cents || 0)}${total('abzüglich Vorauszahlungen', -p.prepayments_cents || 0)}
      ${p.result_cents === null ? '' : total(p.result_cents > 0 ? 'Nachzahlung' : p.result_cents < 0 ? 'Guthaben des Mieters' : 'Ausgeglichen', Math.abs(p.result_cents), 'pr-result')}</ul></section>`;
    // repair costs are no operating costs: a part of their own after the result
    const own = p.lines.filter((l) => l.kind === 'repair');
    const repairs = own.length ? `<section><h4>Reparaturkosten (keine Betriebskosten, gesonderte Position)</h4><ul>${own.map((l) => line(l, m)).join('')}${total('Summe Reparaturkosten', p.repairs_cents, 'pr-sum')}
      ${total(p.total_cents < 0 ? 'Gesamtbetrag Guthaben des Mieters' : 'Gesamtbetrag Nachzahlung', Math.abs(p.total_cents), 'pr-result')}</ul></section>` : '';
    return `<div class="pr-calc">${p.repairs_only ? '' : html}${overall}${repairs}</div>`;
  }

  /** The computed part only; the inputs below it are never redrawn. m: the state of the dialog */
  function result(p, m) {
    const shown = p.statement?.number;
    if (p.cancelled) return `${PropUI.hint(`Storniert: ${p.cancel_reason}`, 'blocking')}<p class="pr-muted">${esc(`${p.statement.number} hebt ${p.corrects} auf. Der alte Stand bleibt lesbar.`)}</p>${PropPreview.history(p, shown)}`;
    const last = p.versions.find((v) => v.number === p.corrects);
    const state = p.released ? `Freigegeben: ${p.statement.number}, Fassung ${p.statement.revision}. Fester Stand, spätere Änderungen wirken nicht mehr darauf.`
      : last?.cancelled ? `Neue Abrechnung nach Storno ${last.number}.` : p.corrects ? `Korrektur zu ${p.corrects} (bisher ${PropPreview.outcome(p.corrected_result_cents)}).` : '';
    const why = p.released && p.statement?.missing_costs_reason ? `<p class="pr-muted">${esc(`Ohne fehlende Posten freigegeben, weil: ${p.statement.missing_costs_reason}`)}</p>` : '';
    const from = p.released && p.heating_source_label ? `<p class="pr-muted">${esc(`Heizkosten aus: ${p.heating_source_label}`)}</p>` : '';
    const boxes = m.receipts?.receipts.length && !p.repairs_only ? `<ul class="pr-nk-papers" aria-label="Übernommene Belege">${m.receipts.receipts.map(box).join('')}</ul>` : '';
    return `${PropPreview.notices(p, m.hintsOpen)}${tiles(p)}${boxes}${charges(p, m)}
      ${state ? `<p class="pr-muted">${esc(state)}</p>` : ''}${from}${why}${PropRepairs.section(p.repairs, m.chosen, !p.released)}${PropPreview.history(p, shown)}`;
  }

  return { result };
})();
