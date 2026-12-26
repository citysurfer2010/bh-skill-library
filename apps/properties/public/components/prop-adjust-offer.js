'use strict';
/** A calculation that is not an entry yet: what would be possible, how it is computed, what stands in the way. */
window.PropAdjustOffer = (() => {
  /** One way out per reason, the first as the main button. */
  function fixes(row) {
    const values = `${PropAdjustUI.BASE}/values`;
    const ways = { rent_table_missing: ['Mietspiegelwert eintragen', `${values}?${new URLSearchParams({ modal: 'table', ref: row.unit || '' })}`], base_month_missing: ['Basismonat eintragen', PropAdjustUI.href(row, 'setting')],
      vpi_missing: ['Indexwert eintragen', `${values}?modal=vpi`], agreement_needed: ['Vereinbarung eintragen', PropAdjustUI.href(row, 'setting')], area_missing: ['Wohnfläche eintragen', row.unit ? PropUI.href('unit', row.unit) : ''], rule_missing: ['Regeln eintragen', row.place ? `${values}?${new URLSearchParams({ modal: 'rule', place: row.place })}` : ''] };
    const found = (row.codes || []).map((c) => ways[c]).filter((w) => w?.[1]);
    return found.map(([label, to], i) => `<a class="bh-btn${i ? '' : ' bh-btn-primary'}" href="${PropUI.esc(to)}">${PropUI.esc(label)}</a>`).join('');
  }

  function draw(data, row, { rm, app, at }) {
    const { esc, date, euro, amount, hint } = PropUI;
    const title = data.agreement;
    if (!row) {
      rm.head.innerHTML = `<h2 id="bh-rm-title">${esc(title)}</h2>`;
      rm.body.innerHTML = `<div class="ad-body">${hint('Dazu gibt es zurzeit keine Berechnung mehr, vielleicht ist schon eine Anpassung offen.', 'info')}${data.adjustments.map((a) => `<p><a class="pr-link" href="${esc(PropAdjustUI.href(a))}">${esc(`${a.number} · ${a.type_label} · ${a.status_label}`)}</a></p>`).join('')}</div>`;
      rm.foot.innerHTML = '';
      return;
    }
    rm.head.innerHTML = `<h2 id="bh-rm-title">${esc(row.tenants || title)}</h2><p class="pr-muted">${esc(`${row.type_label}${row.unit ? ` · ${row.unit}` : ''} · `)}<a class="pr-link" href="/properties/agreements/${esc(row.agreement)}">${esc(row.agreement)}</a> ${PropAdjustUI.status(row)}</p>`;
    const ranged = ['comparable', 'index'].includes(row.type) && Number.isInteger(row.max_cents) && row.possible;
    const from = row.possible && row.send_from > PropUI.today() ? ` Verschicken geht erst ab ${date(row.send_from)}.` : '';
    const top = row.possible ? `<section class="ad-top"><p class="ad-amount">${esc(PropAdjustUI.change(row))}</p><p>${esc(`Möglich ab ${date(row.effective_on)}${row.potential_year_cents ? `, das sind ${euro(row.potential_year_cents)} im Jahr` : ''}.`)}</p></section>`
      : `<section class="ad-top"><p class="ad-amount">${esc(euro(row.old_cents) || 'Kein Betrag')}</p><p>Zurzeit nicht möglich.</p></section>`;
    const notes = [...row.blockers.map((t) => hint(t, 'blocking')), ...row.notes.map((t) => hint(t, 'info'))].join('');
    const codes = row.codes || [];
    // only where the entry changes something: the base month of an index rent, or what a fixed term allows
    const settable = (row.type === 'index' && !codes.includes('base_month_missing')) || (row.type === 'comparable' && !!data.setting.increase_agreed);
    const settings = settable ? `<p class="ad-fix">Angaben zum Mietverhältnis ${PropAdjustUI.pencil(PropAdjustUI.href(row, 'setting'), 'Angaben zum Mietverhältnis bearbeiten')}</p>` : '';
    const own = ranged ? `<section class="pr-box">${PropLedgerFields.input('cents', `Neue Miete (höchstens ${euro(row.max_cents)})`, { value: amount(row.new_cents), mode: 'decimal' })}<p class="ld-effect" data-more role="status"></p></section>` : '';
    rm.body.innerHTML = `<div class="ad-body">${top}${notes ? `<div class="pr-hints">${notes}</div>` : ''}${row.lines.length ? `<section class="pr-box"><h3>So wird gerechnet</h3><ul class="ad-lines">${row.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></section>` : ''}${own}
      ${settings}<p><a class="pr-link" href="/properties/rent-adjustments/values">Werte und Regeln ansehen</a></p></div>`;
    const field = rm.body.querySelector('[name="cents"]');
    const more = () => {
      const cents = PropUI.parseAmount(field.value);
      const diff = cents - row.old_cents;
      rm.body.querySelector('[data-more]').textContent = !cents ? '' : cents > row.max_cents ? `Höchstens ${euro(row.max_cents)} sind möglich.` : `${euro(diff)} mehr im Monat, ${euro(diff * 12)} im Jahr.`;
    };
    if (field) { field.addEventListener('input', more); more(); }
    rm.foot.innerHTML = row.possible ? `<p class="pr-muted">${esc(`Anlegen verschickt nichts.${from}`)}</p><button type="button" class="bh-btn bh-btn-primary" data-propose>Vorschlag anlegen</button>` : fixes(row);
    rm.foot.onclick = async (e) => {
      const button = e.target.closest('[data-propose]');
      if (!button) return;
      button.disabled = true;
      try {
        const body = { type: at.type };
        if (ranged) {
          const cents = PropUI.parseAmount(rm.body.querySelector('[name="cents"]').value);
          if (!cents) throw new Error('Neue Miete: Betrag wie 750,00');
          if (cents !== row.new_cents) body.new_cents = cents;
        }
        const made = await PropAdjustApi.propose(row.agreement, body);
        Toast.show(`${made.number} angelegt`, 'success');
        await app.reload();
        app.go(PropAdjustUI.href(made), true);
      } catch (err) { button.disabled = false; Toast.show(err.message, 'error'); }
    };
  }

  return { draw };
})();
