'use strict';
/** Shared pieces: escaping, dates as TT.MM.JJJJ, amounts, badges and a placeholder that only shows after 100 ms. */
window.PropUI = (() => {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const date = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(iso || '') ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');
  /** "1.2.2026" → "2026-02-01"; '' stays ''; null = not a date */
  function parseDate(text) {
    const s = String(text || '').trim();
    if (!s) return '';
    const m = /^(\d{1,2})[.,/-](\d{1,2})[.,/-](\d{4})$/.exec(s) || /^(\d{2})(\d{2})(\d{4})$/.exec(s);
    if (!m) return null;
    const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const d = new Date(`${iso}T12:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
  }
  const amount = (cents) => (Number.isInteger(cents) ? (cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
  const euro = (cents) => (Number.isInteger(cents) ? `${amount(cents)}\u00a0€` : '');
  /** "1.234,5" → 123450; '' stays ''; null = not an amount */
  function parseAmount(text) {
    const s = String(text || '').replace(/[\s€]/g, '');
    if (!s) return '';
    return /^-?(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(s) ? Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100) : null;
  }
  /** The result of a statement in words, never a minus amount; '' without a result. */
  const outcome = (cents) => (!Number.isInteger(cents) ? '' : cents > 0 ? `Nachzahlung ${euro(cents)}` : cents < 0 ? `Guthaben des Mieters ${euro(-cents)}` : 'Ausgeglichen');
  const number = (v) => (v === null || v === undefined || v === '' ? '' : Number(v).toLocaleString('de-DE', { maximumFractionDigits: 3 }));
  const badge = (text, tone = '') => (text ? `<span class="pr-badge${tone ? ` is-${tone}` : ''}">${esc(text)}</span>` : '');

  /** Placeholder only when loading takes longer than 100 ms. */
  async function slow(show, work) {
    const t = setTimeout(show, 100);
    try { return await work; } finally { clearTimeout(t); }
  }

  const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(new Date());

  /** Every record with a page of its own: the short path segment of its address. */
  const SEGMENTS = { meter: 'z', unit: 'u', building: 'p', property: 'p', agreement: 'ra', deposit: 'kt', contract: 'sc', bank_account: 'ba' };
  const href = (object, no) => `/properties/${SEGMENTS[object]}/${no}`;
  const link = (object, no, text) => `<a class="pr-link" href="${esc(href(object, no))}">${esc(text || no)}</a>`;

  /** pairs: [label, text] or [label, { html }]; empty values are left out. */
  const facts = (pairs, cls = '') => `<dl class="pr-facts ${cls}">${pairs.filter(([, v]) => v !== '' && v !== null && v !== undefined)
    .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${typeof v === 'object' ? v.html : esc(v)}</dd></div>`).join('')}</dl>`;

  /** A hint by its severity: blocking (red), warning (amber), info (neutral). */
  const hint = (text, severity = 'warning') => `<p class="pr-hint is-${severity}">${esc(String(text).replace(/ €/g, '\u00a0€'))}</p>`;
  const hints = (list) => (list.length ? `<div class="pr-hints" data-block="hints">${list.map((n) => hint(n.text, n.severity)).join('')}</div>` : '');

  const iban = (v) => String(v || '').replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
  /** Copies a value for the bank; without the clipboard API (plain http) through a hidden field. */
  async function copy(text, done = 'Kopiert') {
    try { await navigator.clipboard.writeText(text); } catch {
      const area = Object.assign(document.createElement('textarea'), { value: text, className: 'pr-offscreen' });
      (document.querySelector('dialog[open]') || document.body).appendChild(area); area.select();
      const ok = document.execCommand('copy'); area.remove();
      if (!ok) { Toast.show('Kopieren ging nicht: bitte die IBAN markieren und kopieren.', 'error'); return; }
    }
    Toast.show(done, 'success');
  }

  return { esc, iban, copy, date, parseDate, amount, euro, outcome, parseAmount, number, badge, slow, today, href, link, facts, hint, hints };
})();
