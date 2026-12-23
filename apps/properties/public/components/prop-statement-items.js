'use strict';
/**
 * The cost lines of step „Berechnung prüfen“. In a draft every line of the papers stands there with a switch „In der Abrechnung“,
 * can be changed where it stands, and lines can be added. Everything takes effect at once (lib/statement-items.js).
 */
window.PropStatementItems = (() => {
  const { esc, euro, amount, parseAmount } = PropUI;
  const EXCLUDED = 'Laut Mietvertrag nicht umlagefähig';
  const ORDINANCE = 'Nach der Betriebskostenverordnung nicht umlagefähig';
  const svg = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const PENCIL = svg('M4 20h4L19 9l-4-4L4 16zM13 7l4 4');
  const FIND = svg('M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5');
  const BIN = svg('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13');
  const number = (n) => (Number.isFinite(n) ? n.toLocaleString('de-DE', { maximumFractionDigits: 4, useGrouping: false }) : '');

  const editable = (p, m) => !p.released && !p.repairs_only && !m.viewing && p.statement?.status === 'draft';
  /** Every cost line of the papers (the property tax is a notice, not a line). */
  const all = (m) => (m.receipts?.receipts || []).filter((r) => r.kind !== 'tax').flatMap((r) => r.items.filter((i) => i.number).map((i) => ({ ...i, document_ref: r.document_ref, paper: r.title })));

  /** Total × share / key total, when all three are there. */
  const expected = (total, share, keyTotal) => (Number.isFinite(total) && Number.isFinite(share) && keyTotal > 0 ? Math.round((total * share) / keyTotal) : null);
  const differs = (sum, cents) => (sum !== null && Number.isFinite(cents) && Math.abs(sum - cents) > 2 ? `Gesamtkosten × Anteil ergeben ${euro(sum)}, eingetragen sind ${euro(cents)}.` : '');

  function toggle(i, m) {
    return `<label class="pr-switch"><input type="checkbox" role="switch" data-item-on="${esc(i.number)}"${i.allocatable ? ' checked' : ''}${m.itemBusy ? ' disabled' : ''} aria-label="${esc(`${i.label} in der Abrechnung`)}"><span aria-hidden="true"></span></label>`;
  }

  /** One line of the papers. lines: what the calculation made of it; h: { way(line), can, m } */
  function row(i, lines, h) {
    const { m, can } = h;
    if (can && m.form && m.form.number === i.number) return `<li class="pr-line" data-item="${esc(i.number)}">${form(m, i)}</li>`;
    const sum = lines.reduce((s, l) => s + l.amount_cents, 0);
    const calc = lines.map((l) => `${lines.length > 1 ? `<span class="pr-muted">${esc(l.label.replace(/^[^:]+: /, ''))}: ${esc(euro(l.amount_cents))}</span>` : ''}${h.way(l)}`).join('');
    const found = m.found?.[i.number];
    const mismatch = differs(expected(i.total_cents, i.key_share, i.key_total), i.amount_cents);
    const hints = `${i.allocatable && !i.type_allocatable ? PropUI.hint(ORDINANCE, 'warning') : ''}${mismatch ? PropUI.hint(mismatch, 'warning') : ''}`;
    const icon = (svg, label, attrs) => `<button type="button" class="pr-icon" ${attrs} aria-label="${esc(`${label}: ${i.label}`)}" title="${label}">${svg}</button>`;
    const show = i.document_ref ? icon(FIND, 'Im Beleg zeigen', `data-show="${esc(i.document_ref)}" data-cents="${Math.abs(i.paper_cents ?? i.amount_cents)}" data-line="${esc(i.number)}"`) : '';
    const edit = can ? icon(PENCIL, 'Ändern', `data-item-edit="${esc(i.number)}"`) : '';
    const remove = can && i.removable ? icon(BIN, 'Entfernen', `data-item-remove="${esc(i.number)}"`) : '';
    const shown = i.allocatable ? sum : i.amount_cents;
    const changed = Number.isInteger(i.paper_cents) && i.paper_cents !== i.amount_cents;
    const more = [i.excluded ? EXCLUDED : '', i.removable ? 'Von dir hinzugefügt' : '', changed ? `Von dir geändert, laut Beleg ${amount(i.paper_cents)} €` : i.amount_cents !== shown ? `Laut Beleg ${amount(i.amount_cents)} €` : '', i.document_ref ? '' : 'Kein Beleg hinterlegt.', i.allocatable && !lines.length && !m.itemBusy ? 'Zählt in dieser Abrechnung nicht mit.' : ''];
    return `<li class="pr-line${i.allocatable ? '' : ' is-off'}${m.itemBusy === i.number ? ' is-busy' : ''}" data-item="${esc(i.number)}"><div class="pr-row${can ? ' is-switchable' : ''}">${can ? (i.excluded ? '<span></span>' : toggle(i, m)) : ''}
      <div class="pr-row-text"><span class="pr-line-name">${esc(i.label)}</span>${more.filter(Boolean).map((t) => `<span class="pr-muted">${esc(t)}</span>`).join('')}${i.allocatable ? calc : ''}</div><span class="pr-num">${esc(euro(shown))}</span><div class="pr-icons">${show}${edit}${remove}</div></div>${hints}${found ? `<p class="pr-line-found${found.none ? ' is-none' : ''}" role="status">${esc(found.text)}</p>` : ''}</li>`;
  }

  const field = (label, name, extra = '') => `<label class="bh-field"><span class="bh-label">${label}</span><input class="bh-input" name="${name}" autocomplete="off" ${extra}></label>`;

  /** The same fields for a line that is changed and a new one; hydrate() writes what was typed into them. */
  function form(m, item) {
    const figures = `${field('Gesamtkosten', 'total', 'inputmode="decimal"')}<div class="bh-field"><span class="bh-label">Schlüssel</span><div data-key-pick></div></div>
      <div class="pr-nk-pair">${field('Anteil', 'share', 'inputmode="decimal"')}${field('von', 'key_total', 'inputmode="decimal"')}</div>`;
    const head = item ? `${field('Bezeichnung', 'title', 'maxlength="200"')}${field('Betrag', 'amount', 'inputmode="decimal"')}${figures}`
      : `${field('Bezeichnung', 'title', 'maxlength="200"')}<div class="bh-field"><span class="bh-label">Kostenart</span><div data-type-pick></div></div>${field('Betrag', 'amount', 'inputmode="decimal"')}
        <details class="pr-more" data-item-more${m.form.more ? ' open' : ''}><summary>Weitere Angaben</summary><div class="pr-nk-fields">${figures}${field('Notiz', 'note')}</div></details>`;
    return `<form class="pr-nk-fields" data-item-form novalidate>${head}<p class="pr-hint is-warning" data-item-differs hidden></p><p class="pr-hint is-blocking" data-item-error role="alert" hidden></p>
      <div class="pr-actions"><button type="submit" class="bh-btn bh-btn-primary">Speichern</button><button type="button" class="bh-btn" data-item-cancel>Abbrechen</button></div></form>`;
  }

  function adding(m) {
    return m.form && m.form.number === null ? `<section class="pr-nk-box"><h4>Neue Zeile</h4>${form(m, null)}</section>` : '<button type="button" class="bh-btn pr-nk-add" data-item-add>Zeile hinzufügen</button>';
  }

  /** Per paper: what counts, what is hidden, and what the paper itself names as its sum; own lines stand apart. */
  function sums(m) {
    return (m.receipts?.receipts || []).filter((r) => r.kind !== 'tax' && r.items.length).map((r) => {
      const part = (name, cents) => `<span>${esc(name)} <strong>${esc(euro(cents))}</strong></span>`;
      const own = r.added_cents || 0; const lines = r.allocatable_cents + r.other_cents - own; const printed = Number.isInteger(r.paper_sum_cents) ? r.paper_sum_cents : null;
      const off = printed !== null && Math.abs(printed - lines) > 2 ? PropUI.hint(`Die Zeilen ergeben ${euro(lines)}, auf dem Beleg stehen ${euro(printed)}. Bitte vergleichen.`, 'warning') : '';
      return `<div data-sums="${esc(r.document_ref || '')}"><p class="pr-nk-sums">${part('In der Abrechnung', r.allocatable_cents)}${part('Ausgeblendet', r.other_cents)}${own ? part('Davon von dir hinzugefügt', own) : ''}${printed === null ? part(`${r.title} gesamt`, lines) : part('Summe laut Beleg', printed)}</p>${off}</div>`;
    }).join('');
  }

  const blank = (types) => ({ number: null, picked: false, auto: true, values: { title: '', amount: '', total: '', key: '', share: '', key_total: '', note: '', cost_type: types.some((t) => t.value === 'other_operating') ? 'other_operating' : types[0]?.value } });
  const of = (i) => ({ number: i.number, auto: false, values: { title: i.label, amount: amount(i.amount_cents), total: amount(i.total_cents), key: i.allocation_key || '', share: number(i.key_share), key_total: number(i.key_total) } });

  /** The form as it is sent; → { body } or { error } */
  function read(values, isNew) {
    const out = {};
    const money = (name, label) => { const v = parseAmount(values[name]); if (v === null) throw new Error(`${label}: bitte als Betrag, z. B. 1.234,50`); return v; };
    const real = (name, label) => { const t = String(values[name] || '').trim(); if (!t) return ''; const v = Number(/^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(t) || t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); if (!Number.isFinite(v)) throw new Error(`${label}: bitte als Zahl`); return v; };
    try {
      if (!values.title.trim()) throw new Error('Bitte eine Bezeichnung angeben');
      Object.assign(out, { title: values.title.trim(), amount_cents: money('amount', 'Betrag'), total_cents: money('total', 'Gesamtkosten'), allocation_key: values.key, key_share: real('share', 'Anteil'), key_total: real('key_total', 'Schlüssel gesamt') });
      if (out.amount_cents === '') throw new Error('Bitte den Betrag angeben');
      if (isNew) Object.assign(out, { cost_type: values.cost_type, note: values.note.trim() });
    } catch (e) { return { error: e.message }; }
    return { body: out };
  }

  return { FIND, editable, all, row, adding, sums, expected, differs, blank, of, read };
})();
