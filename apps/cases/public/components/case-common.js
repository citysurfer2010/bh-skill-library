'use strict';
/** Shared pieces of the board: dates as TT.MM.JJJJ, amounts, icons of the types, badges and the "wer ist dran" choice. */
window.CaseUI = (() => {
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
  /** "1.234,5" → 123450; '' stays ''; null = not an amount */
  function parseAmount(text) {
    const s = String(text || '').replace(/[\s€]/g, '');
    if (!s) return '';
    return /^-?(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(s) ? Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100) : null;
  }
  const euro = (cents) => (Number.isInteger(cents) ? `${amount(cents)} €` : '');
  const iban = (v) => String(v || '').replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
  /** Types as options of a dropdown, under their group. */
  const typeOptions = (meta, types) => meta.groups.flatMap((g) => types.filter((t) => t.group === g).map((t) => ({ value: t.key, label: t.label, group: g })));
  const svg = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    building: svg('<rect x="4" y="2" width="16" height="20" rx="1"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M8 10h.01M16 10h.01M8 14h.01M16 14h.01"/>'),
    receipt: svg('<path d="M5 2h14v20l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9 8h6M9 12h6"/>'),
    tool: svg('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-3-3z"/>'),
    key: svg('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>'),
    file: svg('<path d="M14 2H6v20h12V6z"/><path d="M14 2v4h4"/>'),
    percent: svg('<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2"/><circle cx="17" cy="17" r="2"/>'),
    euro: svg('<path d="M18 7a7 7 0 1 0 0 10M4 10h9M4 14h9"/>'),
    users: svg('<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 0 1 0 8M19 15c2 1 3 3 3 6"/>'),
    code: svg('<path d="M9 18l-6-6 6-6M15 6l6 6-6 6"/>'),
    folder: svg('<path d="M3 5h6l2 3h10v11H3z"/>'),
  };
  const icon = (name) => ICONS[name] || ICONS.folder;

  const dueBadge = (c) => (c.due_on ? `<span class="cs-due${c.due_class ? ` is-${c.due_class}` : ''}">${c.due_class === 'overdue' ? 'Überfällig seit' : 'Frist'} ${date(c.due_on)}</span>` : '');
  const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(new Date());
  const remind = (c) => !!c.remind_on && c.remind_on <= today() && c.phase !== 'done' && c.phase !== 'cancelled';
  const progress = (c) => (c.progress ? `${c.progress.done} von ${c.progress.total} erledigt` : '');

  // "wer ist dran": one value per choice, "person" and "external" ask for a name
  const whoOptions = (meta, me) => [{ value: 'me', label: 'Ich' }, { value: 'zottel', label: 'Zottel' }, { value: 'agent', label: 'Entwicklungs-Agent' },
    ...meta.people.filter((p) => p.email !== me.email).map((p) => ({ value: `p:${p.email}`, label: p.name })), { value: 'person', label: 'Andere Person' }, { value: 'external', label: 'Extern' }];
  function whoValue(c, me) {
    if ((c.assignee_kind === 'me' || c.assignee_kind === 'person') && c.assignee_ref) return c.assignee_ref === me.email ? 'me' : `p:${c.assignee_ref}`;
    return c.assignee_kind;
  }
  const needsName = (v) => v === 'person' || v === 'external';
  const whoPatch = (v, name) => (v.startsWith('p:') ? { assignee_kind: 'person', assignee_ref: v.slice(2) } : needsName(v) ? { assignee_kind: v, assignee_label: name } : { assignee_kind: v });

  /** Placeholder only when loading takes longer than 100 ms. */
  async function slow(show, work) {
    const t = setTimeout(show, 100);
    try { return await work; } finally { clearTimeout(t); }
  }

  return { esc, date, parseDate, amount, parseAmount, euro, iban, typeOptions, today, icon, dueBadge, remind, progress, whoOptions, whoValue, needsName, whoPatch, slow };
})();
