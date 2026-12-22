'use strict';
/**
 * The postage credit: a line above every page and the page „Guthaben aufladen“. An amount is shown only from the latest query.
 * Link and instructions as on letterxpress.de (FAQ and „Zahlungsarten“, read on 22.12.2026). No login and no customer data here.
 */
window.DispatchCredit = (() => {
  const TOP_UP = 'https://www.letterxpress.de/anmelden';
  const SOURCES = [['FAQ', 'https://www.letterxpress.de/faq'], ['Zahlungsarten', 'https://www.letterxpress.de/informationen/zahlungsarten']];
  const stamp = (iso) => DispatchUI.dayTime(iso).replace(' Uhr', '');

  function line(c) {
    const { euro, esc } = DispatchUI;
    if (c === undefined) return 'Guthaben wird abgefragt …';
    if (!c || c.balance_cents === null) return '<span class="vs-bad">Guthaben nicht abrufbar</span>';
    return `<span>LetterXpress-Guthaben ${esc(euro(c.balance_cents))} · Stand ${esc(stamp(c.at))}</span>${c.missing_cents ? `<span class="vs-bad">es fehlen ${esc(euro(c.missing_cents))} für alle geplanten Briefe</span>` : ''}`;
  }

  function figures(c) {
    const { euro } = DispatchUI;
    const known = (v) => (c === undefined ? '…' : v === null || v === undefined ? 'nicht abrufbar' : euro(v));
    return `<dt>Aktueller Stand${c?.at ? ` (${stamp(c.at)})` : ''}</dt><dd>${known(c ? c.balance_cents : null)}</dd>
      <dt>Bedarf ${c ? (c.letters === 1 ? 'für 1 geplanten Brief' : `für ${c.letters} geplante Briefe`) : 'der geplanten Briefe'}</dt><dd>${known(c?.need_cents)}</dd>
      <dt>Fehlender Betrag</dt><dd class="${c?.missing_cents ? 'vs-bad' : ''}">${known(c?.missing_cents)}</dd>`;
  }

  const PAGE = `<header class="app-topbar"><div><h1>Guthaben aufladen</h1></div></header><div class="app-content vs-credit-page">
    <div class="vs-block"><dl class="vs-dl" data-figures></dl><button type="button" class="bh-btn" data-reload>Aktualisieren</button></div>
    <p><a class="bh-btn bh-btn-primary" data-top-up href="${TOP_UP}" target="_blank" rel="noopener">Beim Anbieter aufladen</a></p>
    <div class="vs-block"><h2>So geht es</h2><ol><li>„Beim Anbieter aufladen“ öffnet die Anmeldung von LetterXpress in einem neuen Tab. Dort anmelden.</li>
      <li>Im Kundenbereich „Buchhaltung“ und dann „Guthaben aufladen“ öffnen.</li><li>Zahlungsart wählen und bezahlen.</li><li>Nach dem Aufladen hier aktualisieren.</li></ol></div>
    <div class="vs-block"><h2>Zahlungsarten und Dauer bis zur Gutschrift</h2><ul>
      <li>PayPal: in der Regel wenige Minuten. Wer ohne Anmeldung bei LetterXpress direkt über PayPal zahlt: 2 bis 3 Banktage.</li>
      <li>Visa oder Mastercard: sofort, sobald die Angaben geprüft sind.</li>
      <li>Banküberweisung: in der Regel 1 bis 2 Banktage. Die Bankverbindung steht im Kundenbereich.</li>
      <li>SEPA-Lastschrift und Rechnung: nur für bestimmte inländische Kunden (zum Beispiel Geschäftskunden, Vereine, Freiberufler), nach Freigabe eines Mandats.</li></ul>
      <p class="vs-muted">Angaben von LetterXpress, gelesen am 22.12.2026: ${SOURCES.map(([l, u]) => `<a href="${u}" target="_blank" rel="noopener">${l}</a>`).join(', ')}.</p></div></div>`;

  function mount(strip) {
    let value; let ticket = 0; let pageHost = null;
    strip.innerHTML = '<a href="/dispatch/credit" title="Guthaben aufladen" aria-live="polite"></a><button type="button" class="bh-btn bh-btn-sm" data-reload>Aktualisieren</button>';
    function draw() {
      strip.querySelector('a').innerHTML = line(value);
      strip.classList.toggle('is-short', !!value?.missing_cents);
      const slot = pageHost?.querySelector('[data-figures]'); if (slot) slot.innerHTML = figures(value);
    }
    async function refresh() {
      const mine = ++ticket; value = undefined; draw();
      const next = await DispatchApi.credit().catch(() => null);
      if (mine === ticket) { value = next; draw(); }
    }
    strip.addEventListener('click', (e) => { if (e.target.closest('[data-reload]')) refresh(); });
    draw();
    return {
      refresh,
      page(host) { pageHost = host; host.innerHTML = PAGE; host.querySelector('[data-reload]').addEventListener('click', refresh); draw(); },
    };
  }

  return { mount };
})();
