'use strict';
/** The page of a rental agreement. */
window.PropRecords = window.PropRecords || {};
(() => {
  const { esc, euro, date, number, badge, facts, link, href, hints, today } = PropUI;
  const linked = (html) => (html ? { html } : '');
  const lists = () => PropRecords.lists;
  const box = (id, title, inner, button = '') => `<section class="pr-box" data-block="${id}"><header class="pr-box-head"><h3>${title}</h3>${button}</header>${inner}</section>`;
  const span = (r) => [r.valid_from && `ab ${date(r.valid_from)}`, r.valid_to && `bis ${date(r.valid_to)}`].filter(Boolean).join(' ');
  const tenantsOf = (d) => d.parties;
  const unitLinks = (d) => d.agreement_units.map((u) => link('unit', u.unit, u.labels.unit)).join(', ');
  const tone = { Aktiv: 'ok', Gekündigt: 'warn' };

  /** Today's terms with the total on top, earlier and later ones folded away. */
  function rent(d, r, rel) {
    const a = d.record;
    const on = a.start_on > today() ? a.start_on : a.end_on && a.end_on < today() ? a.end_on : today();
    const counts = (t) => t.valid_from <= on && (!t.valid_to || t.valid_to >= on);
    const row = (t) => `<li>${r.button(t.labels.kind, () => rel.edit('term', t), 'pr-plain')}<span class="pr-muted">${esc([span(t), t.labels.reason].filter(Boolean).join(' · '))}</span><span class="pr-num">${esc(euro(t.amount_cents))}</span></li>`;
    const now = d.terms.filter(counts); const other = d.terms.filter((t) => !counts(t));
    const table = now.length ? `<ul class="pr-money"><li class="pr-total"><strong>Gesamtmiete ${a.start_on > today() ? `ab ${esc(date(a.start_on))}` : 'monatlich'}</strong><span class="pr-num">${esc(euro(a.total_rent_cents))}</span></li>${now.map(row).join('')}</ul>`
      : '<p class="pr-muted">Noch keine Miete erfasst. „Neu“ legt die Kaltmiete an.</p>';
    const older = other.length ? `<details class="pr-more"><summary>Frühere und künftige Stände (${other.length})</summary><ul class="pr-money">${other.map(row).join('')}</ul></details>` : '';
    return box('rent', 'Mietzahlungen', `${table}${older}`, r.button('Neu', () => rel.add('term', { agreement: a.number })));
  }

  function deposit(d, r) {
    const a = d.record; const acc = a.deposit_account;
    const account = facts([['Kautionskonto', linked(acc && link('bank_account', acc.number, acc.label))], ['IBAN', acc?.iban]]);
    if (a.no_deposit) return box('deposit', 'Kaution', '<p>Keine Kaution vereinbart.</p>');
    return `${r.block(lists().deposits(d.deposits, { id: 'deposit', title: 'Kaution', preset: { agreement: a.number }, empty: 'Noch nicht erfasst. „Neu“ legt die Kaution mit Soll an, oder unter „Ändern“ „Keine Kaution vereinbart“ setzen.' }))}
      ${account ? `<div data-block="deposit-account">${account}</div>` : ''}`;
  }

  /** „Mieterkonto“ in the head: the balance with the way to the account. */
  const ledger = (a) => (!a ? 'Gerade nicht lesbar' : { html: `<a class="pr-link" href="/properties/ledger/${esc(a.agreement)}">${esc(a.setup ? PropLedgerUI.balance(a.summary.balance_cents) : 'Noch nicht eingerichtet')}</a>` });

  PropRecords.agreement = {
    load: async (d) => {
      const n = d.record.number;
      const [ledgerData, rentData, notice] = await Promise.all([PropLedgerApi.account(n).catch(() => null), PropAdjustApi.development(n).catch(() => null),
        d.record.terminated_on ? PropApi.request('GET', `/api/agreements/${n}/notice?state=1`).catch(() => null) : null]);
      return { ledger: ledgerData, development: rentData, notice };
    },
    head(d, r, rel) {
      const a = d.record; const k = d.deposits[0];
      const status = a.status_label === 'Gekündigt' && a.end_on ? `Gekündigt zum ${date(a.end_on)}` : a.status_label;
      return { title: tenantsOf(d).map((p) => p.title).join(', ') || a.number, status: badge(status, tone[a.status_label]), trail: `${esc(a.number)} · ${unitLinks(d)}`,
        facts: [['Gesamtmiete', euro(a.total_rent_cents) || 'Nicht erfasst'], ['Beginn', date(a.start_on)], ['Ende', a.end_on ? date(a.end_on) : 'Unbefristet'],
          ['Kaution', a.no_deposit ? 'Keine' : k ? { html: link('deposit', k.number, k.status_label) } : 'Nicht erfasst'], ['Mieterkonto', ledger(d.more?.ledger)]],
        actions: `${PropNotice.actions(a, d.more?.notice)}${r.button('Dokument erstellen', () => PropDocuments.open(a.number))}${r.button('Ändern', () => rel.edit('agreement', a))}` };
    },
    details(d, r, rel) {
      const a = d.record; const acc = a.rent_account;
      const landlords = a.landlords.map((l) => l.name).join(', ');
      return `${hints(a.notices)}${PropNotice.box(a, d.more?.notice)}${box('parties', 'Vertragspartner und Objekt', facts([['Mieter', tenantsOf(d).map((p) => p.title).join(', ')], ['Vermieter', landlords || 'Nicht erfasst (Eigentümer an der Einheit anlegen)'], ['Einheiten', linked(unitLinks(d))],
        ['Gebäude', linked(d.buildings.map((b) => link('building', b.number, b.title)).join(', '))], ['Personen im Haushalt', a.household_size]]))}
        ${box('terms', 'Details und Vereinbarungen', facts([['Unterschrieben am', date(a.signed_on)], ['Beginn', date(a.start_on)], ['Ende', a.end_on ? date(a.end_on) : 'Unbefristet'], ['Kündigung eingegangen am', date(a.terminated_on)], ['Gekündigt von', a.labels.terminated_by], ['Kündigungsausschluss bis', date(a.notice_excluded_until)],
    ['Übergeben am', date(a.handed_over_on)], ['Zurückgegeben am', date(a.returned_on)], ['Schlüssel', a.keys_count], ['Schlüssel zurück', a.keys_returned], ['Mietanpassung', a.labels.rent_adjustment], ['Erhöhung frühestens', date(a.next_increase_on)],
    ['Besondere Vereinbarungen', a.special_terms], ['Vertrag (DMS)', a.document_ref], ['Versand der Abrechnung', a.labels.delivery], ['Nachsendeanschrift', a.forwarding_address], ['Notiz', a.note]]))}
        ${box('costs-agreed', 'Abrechnung der Nebenkosten', facts([['Betriebskosten', a.labels.utility_arrangement], ['Heizkosten', a.labels.heating_arrangement || 'Nicht erfasst'], ['Umlageklausel', a.labels.operating_costs_clause], ['Wortlaut der Umlageklausel', a.operating_costs_clause_text],
    ['Kleinreparaturklausel', a.labels.minor_repair_clause || 'Nicht erfasst'], ['Grenze je Reparatur', euro(a.minor_repair_cents)], ['Im Jahr', [a.minor_repair_year_pct !== null && `${number(a.minor_repair_year_pct)} % der Jahreskaltmiete`, a.minor_repair_year_cents !== null && `höchstens ${euro(a.minor_repair_year_cents)}`].filter(Boolean).join(', ')],
    ['Bezugsjahr', a.labels.minor_repair_year_basis], ['Wortlaut der Klausel', a.minor_repair_wording], ['Fundstelle (DMS)', [a.minor_repair_document_ref, a.minor_repair_page && `Seite ${a.minor_repair_page}`].filter(Boolean).join(', ')]]))}
        ${rent(d, r, rel)}
        ${PropAdjustDev.box(d.more?.development)}
        ${deposit(d, r)}
        ${box('rent-account', 'Mietkonto', acc ? facts([['Konto', { html: link('bank_account', acc.number, acc.label) }], ['Inhaber', acc.holder], ['IBAN', acc.iban], ['BIC', acc.bic], ['Institut', acc.bank_name]])
    : '<p class="pr-muted">Kein Konto zugeordnet. Unter „Verwandt“ eine Kontozuordnung anlegen.</p>')}`;
    },
    related(d, r, rel) {
      const a = d.record; const preset = { agreement: a.number };
      return `${r.block({ title: 'Einheiten', object: 'agreement_unit', rows: d.agreement_units, preset, change: true, main: (x) => `${x.labels.role} ${x.labels.unit}`, sub: (x) => [x.unit, span(x)].filter(Boolean).join(' · '), href: (x) => href('unit', x.unit) })}
        ${r.block({ title: 'Gebäude', rows: d.buildings, add: false, main: (b) => b.title, sub: (b) => b.number, href: (b) => href('building', b.number) })}
        ${r.block({ title: 'Mieter', object: 'agreement_party', rows: d.parties, preset, main: (x) => x.title, sub: (x) => [x.labels.role, x.contact_ref, span(x)].filter(Boolean).join(' · ') })}
        ${r.block(lists().deposits(d.deposits, { preset, add: !a.no_deposit }))}
        ${r.block({ title: 'Nebenkostenabrechnungen', rows: d.statements, add: false, empty: 'Noch keine. Der Reiter „Nebenkosten“ öffnet die erste.', main: (s) => `${date(s.period_from)} bis ${date(s.period_to)}`, sub: (s) => [s.number, s.cancel_reason ? 'Storno' : s.labels.status].join(' · '),
    amount: (s) => (s.cancel_reason ? '' : PropUI.outcome(s.result_cents)), href: (s) => PropPaths.statement(s.number) })}
        ${r.block(lists().accounts(d.accounts, { add: false, empty: 'Noch keine. Eine Kontozuordnung verbindet ein Konto.' }))}
        ${r.block({ title: 'Kontozuordnungen', object: 'account_assignment', rows: d.assignments, preset, main: (x) => `${x.labels.purpose}: ${x.labels.bank_account}`, sub: (x) => (x.agreement ? 'Für dieses Mietverhältnis' : x.unit ? `Einheit ${x.labels.unit}` : x.building ? 'Gebäude' : 'Liegenschaft') })}
        ${r.block(lists().contracts(d.contracts, { title: 'Verträge am Objekt', add: false }))}
        ${d.repairs.length ? r.block({ title: 'Reparaturentscheidungen', rows: d.repairs, add: false, main: (x) => x.description || x.cost_ref, amount: (x) => euro(x.amount_cents),
    sub: (x) => [x.labels.decision, date(x.done_on), x.reason && `Grund: ${x.reason}`, x.clause_note && `Intern: ${x.clause_note}`].filter(Boolean).join(' · ') }) : ''}
        ${r.block({ title: 'Ausschlüsse von Kostenarten', object: 'cost_exclusion', rows: d.exclusions, preset, main: (x) => x.labels.cost_type, sub: (x) => x.reason })}
        ${r.block(lists().links(d.links, preset))}`;
    },
    costs: (d) => PropCosts.agreement(d),
  };
})();
