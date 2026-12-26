'use strict';
/** Calls and shared words of the rent adjustments. Loaded before the other adjustment files; PropUI is used only inside functions. */
window.PropAdjustApi = (() => {
  const enc = encodeURIComponent;
  const get = (url, filter) => PropApi.request('GET', `/api${url}${filter ? `?${PropApi.query(filter)}` : ''}`);
  const post = (url, body = {}) => PropApi.request('POST', `/api${url}`, body);
  const at = (ref, what) => `/rent-adjustments/${enc(ref)}${what ? `/${what}` : ''}`;
  return {
    list: (filter) => get('/rent-adjustments', filter),
    detail: (ref) => get(at(ref)),
    development: (ra) => get(`/agreements/${enc(ra)}/rent-development`),
    calculate: (ra, body) => post(`/agreements/${enc(ra)}/rent-adjustments/calculate`, body),
    propose: (ra, body) => post(`/agreements/${enc(ra)}/rent-adjustments`, body),
    setting: (ra, body) => post(`/agreements/${enc(ra)}/rent-adjustments/settings`, body),
    preview: (ref) => get(at(ref, 'preview')),
    outlook: (ref, day) => get(at(ref, 'outlook'), { received_on: day }),
    sentBack: (ref) => get(at(ref, 'sent-back')),
    act: (ref, what, body) => post(at(ref, what), body),
    values: () => get('/rent-values'),
    saveValue: (body) => post('/rent-values', body),
  };
})();

window.PropAdjustUI = (() => {
  const BASE = '/properties/rent-adjustments';
  const TONE = { proposed: '', checked: 'warn', sent: '', delivered: '', consented: 'ok', partly_consented: 'warn', rejected: 'bad', expired: 'bad', effective: 'ok', discarded: '' };
  /** The address of a row: the adjustment, or the calculation of one kind for a tenancy. */
  const href = (r, modal) => `${BASE}/${r.number || `${r.agreement}/${r.type}`}${modal ? `?${new URLSearchParams({ modal })}` : ''}`;
  const rowHref = (r) => (r.type === 'step' && !r.number ? `/properties/rent-steps?step=${encodeURIComponent(`${r.agreement}:${r.effective_on}`)}` : href(r));

  function status(r) {
    const { badge, today, date } = PropUI;
    if (r.hold) return badge('Rückfrage', 'bad');
    if (r.number) return badge(r.status_label, TONE[r.status]);
    if (r.type === 'step') return badge('Laut Vertrag', '');
    if (!r.possible) return badge('Gesperrt', 'warn');
    return r.send_from <= today() ? badge('Möglich', 'ok') : badge(`Ab ${date(r.send_from)}`, '');
  }

  /** "700,00 € → 750,00 €"; without a new amount only the old one. */
  function change(r) {
    const { euro } = PropUI;
    const next = ['rejected', 'expired'].includes(r.status) ? null : r.consented_cents ?? r.new_cents;
    return Number.isInteger(next) && next !== r.old_cents ? `${euro(r.old_cents)} → ${euro(next)}` : euro(r.old_cents);
  }

  /** What happens next, in one sentence. */
  function nextStep(x) {
    const { date, today } = PropUI;
    const when = date(x.effective_on);
    if (x.hold === 'ended') return 'Tritt wegen des Mietendes nicht ein: verwerfen.';
    if (x.hold) return 'Die Frage zur Kündigung beantworten.';
    if (x.stuck) return 'Ein Teil ist schon raus: Zugang eintragen, wenn alle Mieter die E-Mail haben, sonst verwerfen und neu beginnen.';
    // only a request for the comparable rent has a period to answer in and a suit behind it
    if (x.status === 'rejected' && !x.sue_until) return 'Verwerfen, dann ist ein neuer Vorschlag möglich.';
    if (['rejected', 'expired'].includes(x.status)) {
      if (x.rest_closed_at) return 'Auf den Anspruch wurde verzichtet. Verwerfen, dann ist ein neuer Vorschlag möglich.';
      return x.sue_until < today() ? 'Die Klagefrist ist vorbei. Verwerfen, dann ist ein neuer Vorschlag möglich.' : `Bis ${date(x.sue_until)} entscheiden: auf Zustimmung klagen (mit Anwalt) oder verwerfen.`;
    }
    const step = {
      proposed: x.send_from > today() ? `Ab ${date(x.send_from)} prüfen und verschicken.` : 'Rechnung und Schreiben prüfen, dann verschicken.',
      checked: x.shipment ? 'Der Brief ist freigegeben: in BH Versand verbindlich versenden.' : 'Der Brief ist freigegeben: an BH Versand übergeben.',
      sent: 'Eintragen, wann das Schreiben beim Mieter angekommen ist.',
      delivered: x.needs_consent ? `Auf die Zustimmung warten${x.consent_until ? ` (Frist bis ${date(x.consent_until)})` : ''}.` : `Nichts zu tun: gilt ab ${when}.`,
      consented: `Nichts zu tun: gilt ab ${when}.`, partly_consented: x.rest_open_cents && x.sue_until >= today() ? `Für den Rest ist eine Klage bis ${date(x.sue_until)} möglich.` : `Nichts zu tun: gilt ab ${when}.`,
      effective: `Fertig: gilt seit ${when}.`, discarded: 'Verworfen. Ein neuer Vorschlag ist möglich.',
    };
    return step[x.status];
  }

  /** The way to change what was entered: only the pencil, never a word. */
  const pencil = (to, label) => `<a class="pr-pencil" href="${PropUI.esc(to)}" aria-label="${PropUI.esc(label)}" title="Bearbeiten"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg></a>`;
  /** Short reason of a blocked calculation, for the list. */
  const BLOCKED = { rent_table_missing: 'Mietspiegelwert fehlt', area_missing: 'Wohnfläche fehlt', base_month_missing: 'Basismonat fehlt', vpi_missing: 'Indexwert fehlt', agreement_needed: 'Vereinbarung fehlt' };
  const reason = (r) => (r.number || r.possible || r.type === 'step' ? '' : (r.codes || []).map((c) => (c === 'rule_missing' ? `Regeln für ${r.place} fehlen` : BLOCKED[c])).filter(Boolean)[0] || (r.send_from > PropUI.today() ? 'Wartezeit läuft noch' : ''));
  /** The day a row names: none once the increase has failed. */
  const from = (r) => (['rejected', 'expired'].includes(r.status) ? '' : r.effective_on);

  /** The two parts of the module, the same on the list and on the values. */
  const tabs = (at) => `<nav class="ld-views" aria-label="Unterbereich">${[['list', BASE, 'Anpassungen'], ['values', `${BASE}/values`, 'Werte und Regeln']].map(([key, to, label]) => `<a href="${to}"${key === at ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;

  return { BASE, TONE, href, rowHref, status, change, nextStep, pencil, reason, from, tabs };
})();
