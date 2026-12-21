'use strict';
/**
 * Kind and claims of one invoice in the payment panel (21.12.2026): "Art" (e.g. Krankenkasse), for whom, and per
 * target (PKV, Beihilfe) status, handed in when, file number, refund and day. Saved on change, no reload of the panel.
 */
window.FinClaimBlock = (() => {
  const { esc, euro, date } = Fin;
  const STATUS = [['open', 'Einzureichen'], ['submitted', 'Eingereicht'], ['settled', 'Erstattet'], ['rejected', 'Abgelehnt'], ['skipped', 'Nicht einreichen']];
  let kindList = null;
  async function kinds(fresh = false) { if (!kindList || fresh) kindList = (await Fin.api('GET', '/invoice-kinds')).kinds; return kindList; }
  const amountText = (c) => (c == null ? '' : (c / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

  function claimHtml(c) {
    const id = (k) => `fin-cl-${c.target}-${k}`;
    const expected = c.expected_cents != null ? `<span class="fin-hint">erwartet ${esc(euro(c.expected_cents))}</span>` : '';
    return `<fieldset class="fin-claim" data-target="${esc(c.target)}" data-status="${esc(c.status)}"><legend>${esc(c.label)} ${expected}</legend>
      <div class="fin-pay-field"><span class="bh-label" id="${id('s')}-l">Stand</span><div id="${id('s')}" data-claim-status aria-labelledby="${id('s')}-l"></div></div>
      <div class="fin-claim-grid">
        <div class="fin-pay-field fin-claim-sent"><label class="bh-label" for="${id('on')}">Eingereicht am</label><input id="${id('on')}" class="bh-input" type="date" data-claim="submitted_on" value="${esc(c.submitted_on || '')}"></div>
        <div class="fin-pay-field fin-claim-sent"><label class="bh-label" for="${id('ref')}">Aktenzeichen</label><input id="${id('ref')}" class="bh-input" data-claim="reference" value="${esc(c.reference)}"></div>
        <div class="fin-pay-field fin-claim-back"><label class="bh-label" for="${id('amt')}">Erstattet in €</label><input id="${id('amt')}" class="bh-input" inputmode="decimal" data-claim="refund_cents" value="${esc(amountText(c.refund_cents))}"></div>
        <div class="fin-pay-field fin-claim-back"><label class="bh-label" for="${id('back')}">Erstattet am</label><input id="${id('back')}" class="bh-input" type="date" data-claim="refund_on" value="${esc(c.refund_on || '')}"></div>
      </div></fieldset>`;
  }

  function claimsHtml(p) {
    if (!p.claims) return '';
    const own = p.claims.own_cents != null ? `<p class="fin-hint" data-own>Eigenanteil ${p.claims.items.every((c) => c.status === 'settled' || c.status === 'rejected' || c.status === 'skipped') ? '' : 'voraussichtlich '}${esc(euro(p.claims.own_cents))}${p.claims.person ? '' : ' · Person ohne hinterlegte Anteile'}</p>` : '';
    return `<div class="fin-claims" data-claims>${p.claims.items.map(claimHtml).join('')}${own}</div>`;
  }

  /** Top of the block: kind and person. */
  const html = (p, personLabel) => `<section class="fin-claim-head" aria-label="Art der Rechnung">
      <div class="fin-pay-field"><span class="bh-label" id="fin-kind-l">Art</span><div id="fin-kind" aria-labelledby="fin-kind-l"></div></div>
      <div class="fin-pay-field"><label class="bh-label" for="fin-person">${esc(personLabel || 'Für')}</label><input id="fin-person" class="bh-input" value="${esc(p.person || '')}" autocomplete="off"><div class="fin-person-picks" data-person-picks aria-label="Hinterlegte Personen"></div>
        ${p.claims && p.person && !p.claims.person ? '<p class="fin-hint fin-pay-warn-text" data-person-unknown>Ohne hinterlegte Anteile: Person unter „Personen und Anteile“ anlegen oder Namen wählen.</p>' : ''}</div>
    </section>${claimsHtml(p)}`;

  /** p: the payment (view with claims); onChange(next) after kind or person changed (panel redraws). */
  async function bind(panel, p, onChange) {
    const list = await kinds().catch(() => []);
    const host = panel.querySelector('#fin-kind'); if (!host) return;
    // Known people as one-tap choices (no native datalist); the field stays free text.
    Fin.api('GET', '/claim-people').then(({ people }) => {
      const box = panel.querySelector('[data-person-picks]'); if (!box) return;
      box.innerHTML = people.filter((x) => x.name !== p.person).map((x) => `<button type="button" class="bh-btn bh-btn-sm" data-pick="${esc(x.name)}">${esc(x.name)}</button>`).join('');
      box.querySelectorAll('[data-pick]').forEach((btn) => btn.addEventListener('click', () => { const input = panel.querySelector('#fin-person'); input.value = btn.dataset.pick; input.dispatchEvent(new Event('change')); }));
    }).catch(() => {});
    const mine = list.find((k) => k.code === p.kind); if (mine) panel.querySelector('label[for="fin-person"]').textContent = mine.person_label;
    BHSelectCore.create(host, { label: 'Art', value: p.kind || '', options: [{ value: '', label: 'Normale Rechnung' }, ...list.map((k) => ({ value: k.code, label: k.label }))],
      onChange: async (v) => { try { const next = await Fin.api('PATCH', `/payments/${p.id}`, { kind: v }); Toast.success(v ? 'Art gesetzt' : 'Art entfernt'); kindList = null; onChange(next); } catch (e) { Toast.error(e.message); } } });
    panel.querySelector('#fin-person').addEventListener('change', async (e) => {
      try { const next = await Fin.api('PATCH', `/payments/${p.id}`, { person: e.target.value.trim() }); Toast.success('Gespeichert'); Object.assign(p, next); panel.querySelector('[data-person-unknown]')?.remove(); if (next.claims && next.person && !next.claims.person) panel.querySelector('#fin-person').insertAdjacentHTML('afterend', '<p class="fin-hint fin-pay-warn-text" data-person-unknown>Ohne hinterlegte Anteile: Person unter „Personen und Anteile“ anlegen oder Namen wählen.</p>'); refresh(panel, p, onChange); } catch (x) { Toast.error(x.message); }
    });
    bindClaims(panel, p, onChange);
  }

  /** Redraws only the claims (expected amounts, own part) and keeps the focus where it was. */
  function refresh(panel, p, onChange) {
    const box = panel.querySelector('[data-claims]'); if (!box) return;
    const focus = document.activeElement?.id;
    box.outerHTML = claimsHtml(p);
    bindClaims(panel, p, onChange);
    if (focus) document.getElementById(focus)?.focus();
    onChange(null);
  }

  function bindClaims(panel, p, onChange) {
    panel.querySelectorAll('.fin-claim').forEach((box) => {
      const target = box.dataset.target; const c = p.claims.items.find((x) => x.target === target);
      const save = async (patch) => {
        try { p.claims = await Fin.api('PATCH', `/claims/${p.id}/${encodeURIComponent(target)}`, patch); Toast.success('Gespeichert'); refresh(panel, p, onChange); } catch (e) { Toast.error(e.message); }
      };
      BHSelectCore.create(box.querySelector('[data-claim-status]'), { label: `Stand ${c.label}`, value: c.status, options: STATUS.map(([value, label]) => ({ value, label })), onChange: (v) => save(v === 'settled' && c.refund_cents == null && c.expected_cents != null ? { status: v, refund_cents: c.expected_cents } : { status: v }) });
      box.querySelectorAll('[data-claim]').forEach((input) => input.addEventListener('change', () => {
        const k = input.dataset.claim; let v = input.value.trim();
        if (k === 'refund_cents') { v = v ? FinPaymentDetail.cents(v) : null; if (Number.isNaN(v)) { Toast.error('Betrag bitte als Zahl, z. B. 120,50'); return; } }
        save({ [k]: v || (k === 'refund_cents' ? null : '') });
      }));
    });
  }

  const label = (s) => STATUS.find(([k]) => k === s)?.[1] || s;
  const statusText = (c) => {
    if (c.status === 'submitted') return `${label('submitted')}${c.submitted_on ? ` ${date(c.submitted_on)}` : ''}`;
    if (c.status === 'settled') return `${label('settled')}${c.refund_cents != null ? ` ${euro(c.refund_cents)}` : ''}${c.refund_on ? ` am ${date(c.refund_on)}` : ''}`;
    return label(c.status);
  };

  return { html, bind, statusText, kinds, STATUS };
})();
