'use strict';
/**
 * What a field holds, said once in the HTML: <input data-kind="date|time|euro|iban"> (a placeholder TT.MM.JJJJ means date).
 * date and time get an icon that opens the picker of the browser, euro shows its sign; when the field is left, what was typed is
 * put into the usual form (05.01.2027, 09:30, 1.234,50, IBAN in groups of four). What does not fit stays as typed: the app says so.
 */
(() => {
  const FIELD = 'input[data-kind]:not([data-kind-ready]), input[placeholder="TT.MM.JJJJ"]:not([data-kind-ready])';
  const icon = (path) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const two = (v) => String(v).padStart(2, '0');

  function date(text) {
    const m = /^(\d{1,2})[.,/-](\d{1,2})[.,/-](\d{4})$/.exec(text) || /^(\d{2})(\d{2})(\d{4})$/.exec(text);
    return m && m[2] >= 1 && m[2] <= 12 && m[1] >= 1 && m[1] <= 31 ? `${two(m[1])}.${two(m[2])}.${m[3]}` : text;
  }
  function time(text) {
    const m = /^(\d{1,2})(?:[:.](\d{2}))?(?: ?Uhr)?$/i.exec(text) || /^(\d{1,2})(\d{2})$/.exec(text);
    return m && m[1] < 24 && (m[2] || 0) < 60 ? `${two(m[1])}:${m[2] || '00'}` : text;
  }
  function euro(text) {
    const s = text.replace(/[\s€]/g, '');
    if (!/^-?(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(s)) return text;
    const [whole, cents = ''] = s.replace(/\./g, '').split(',');
    return `${whole.replace(/^(-?)0+(?=\d)/, '$1').replace(/\B(?=(\d{3})+$)/g, '.')},${cents.padEnd(2, '0')}`;
  }
  function iban(text) {
    const s = text.replace(/\s/g, '').toUpperCase();
    return /^[A-Z]{2}\d{2}[A-Z0-9]{6,30}$/.test(s) ? s.replace(/(.{4})(?=.)/g, '$1 ') : text;
  }

  /** format: typed → usual form; picker: the type of the browser's own field with the way there and back. */
  const KINDS = {
    date: { format: date, hint: 'TT.MM.JJJJ', mode: 'decimal', picker: 'date', title: 'Datum wählen', sign: icon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>'),
      to: (text) => { const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(date(text.trim())); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; }, from: (v) => v.split('-').reverse().join('.') },
    time: { format: time, hint: 'HH:MM', mode: 'numeric', picker: 'time', title: 'Uhrzeit wählen', sign: icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
      to: (text) => { const t = time(text.trim()); return /^\d{2}:\d{2}$/.test(t) ? t : ''; }, from: (v) => v.slice(0, 5) },
    euro: { format: euro, hint: '0,00', mode: 'decimal', sign: '€' },
    iban: { format: iban },
  };
  const kindOf = (input) => KINDS[input.dataset.kind || (input.placeholder === 'TT.MM.JJJJ' ? 'date' : '')];

  function picker(input, kind, box) {
    // lies unseen over the icon: a tap on a phone opens it by itself. Keyboards and screen readers use the text field.
    const native = Object.assign(document.createElement('input'), { type: kind.picker, tabIndex: -1, title: kind.title });
    native.setAttribute('aria-hidden', 'true');
    box.lastElementChild.append(native);
    native.addEventListener('click', () => {
      native.value = kind.to(input.value);
      try { native.showPicker(); } catch { /* this browser opens it by itself */ }
    });
    native.addEventListener('input', (e) => e.stopPropagation());
    native.addEventListener('change', (e) => {
      e.stopPropagation();
      input.value = native.value ? kind.from(native.value) : '';
      for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
    });
  }

  function equip(input) {
    const kind = kindOf(input);
    if (!kind) return;
    input.dataset.kindReady = '';
    if (input.dataset.kind) {
      if (kind.hint && !input.placeholder) input.placeholder = kind.hint;
      if (kind.mode && !input.hasAttribute('inputmode')) input.inputMode = kind.mode;
      if (input.value) input.value = kind.format(input.value.trim());
    }
    if (!kind.sign) return;
    const focused = document.activeElement === input;
    const box = document.createElement('span');
    box.className = `bh-kind${kind.picker ? ' is-picker' : ''}`;
    input.replaceWith(box);
    box.innerHTML = `<span class="bh-kind-sign"${kind.picker ? '' : ' aria-hidden="true"'}>${kind.sign}</span>`;
    box.prepend(input);
    if (focused) input.focus();
    if (kind.picker) picker(input, kind, box);
  }

  const scan = (root) => { if (root.matches?.(FIELD)) equip(root); else root.querySelectorAll?.(FIELD).forEach(equip); };
  // before the listeners of the app: they read the usual form
  document.addEventListener('change', (e) => {
    const kind = e.target.matches?.('input[data-kind-ready]') && kindOf(e.target);
    if (kind) { const next = kind.format(e.target.value.trim()); if (next !== e.target.value) e.target.value = next; }
  }, true);
  const start = () => {
    scan(document);
    new MutationObserver((changes) => changes.forEach((c) => c.addedNodes.forEach((n) => { if (n.isConnected) scan(n); }))).observe(document.documentElement, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
