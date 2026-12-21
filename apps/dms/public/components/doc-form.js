'use strict';
/**
 * A document in the side panel (21.12.2026): the file from Drive as preview on top, below the metadata. Every field saves
 * on leaving it; fields the reader was unsure about are marked. „Ablegen“ moves the file to where the metadata say.
 * DocForm.html(d, meta) · DocForm.bind(root, d, meta, onChange)
 */
window.DocForm = (() => {
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const money = (c) => (c == null ? '' : (c / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const toCents = (v) => { const s = String(v).trim(); if (!s) return null; const n = Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100); return Number.isFinite(n) ? n : NaN; };
  const size = (b) => (b == null ? '' : b > 1e6 ? `${(b / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
  const date = (s) => (s ? new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  const BASE = window.APP_BASE || '';
  const CONTACTS = '/contacts/c/'; const CONTRACTS = '/finance/contracts/'; const PAYMENTS = '/finance/payments/';

  function field(d, key, label, { type = 'text', wide = false, money: isMoney = false } = {}) {
    const unsure = d.uncertain.includes(key);
    const value = isMoney ? money(d[key]) : d[key];
    return `<div class="dm-field${wide ? ' dm-wide' : ''}${unsure ? ' is-unsure' : ''}"><label class="bh-label" for="dm-${key}">${esc(label)}${unsure ? ' <span class="dm-unsure">bitte prüfen</span>' : ''}</label>
      ${type === 'area' ? `<textarea id="dm-${key}" class="bh-input" data-key="${key}" rows="2">${esc(value)}</textarea>`
    : `<input id="dm-${key}" class="bh-input" data-key="${key}"${isMoney ? ' data-money inputmode="decimal"' : ''} type="${type}" value="${esc(value)}" autocomplete="off">`}</div>`;
  }
  const pick = (id, label, unsure) => `<div class="dm-field${unsure ? ' is-unsure' : ''}"><span class="bh-label">${esc(label)}${unsure ? ' <span class="dm-unsure">bitte prüfen</span>' : ''}</span><div id="${id}"></div></div>`;
  const group = (title, inner) => `<section class="dm-group"><h3 class="dm-group-title">${esc(title)}</h3><div class="dm-grid">${inner}</div></section>`;

  function html(d) {
    const state = { filed: `Abgelegt in ${esc(d.folder_path)}`, review: `Zu prüfen: ${esc(d.problem)}`, error: `Fehler: ${esc(d.problem)}`, new: 'Neu' }[d.status];
    const links = [d.creditor && `<a href="${CONTACTS}${esc(d.creditor)}">Kreditor ${esc(d.creditor)}</a>`, d.contract && `<a href="${CONTRACTS}${esc(d.contract)}">Vertrag ${esc(d.contract)}</a>`,
      d.payment_id && `<a href="${PAYMENTS}${esc(d.payment_id)}">Zahlung ${esc(d.payment_id)}</a>`, d.drive_url && `<a href="${esc(d.drive_url)}" target="_blank" rel="noopener">In Drive öffnen</a>`].filter(Boolean).join('');
    return `<div class="dm-form">
      <p class="dm-state is-${esc(d.status)}">${esc(d.number)} · ${state}</p>
      ${d.preview_url ? `<iframe class="dm-preview" src="${esc(d.preview_url)}" title="Vorschau ${esc(d.file_name)}" loading="lazy" allow="autoplay"></iframe>` : ''}
      <div class="dm-links">${links}</div>
      ${d.property_label ? `<p class="dm-related">Immobilie: <a href="${BASE}/p/${esc(d.property_key)}">${esc(d.property_label)}</a></p>` : ''}
      ${d.parent ? `<p class="dm-related">Auszug aus <a href="${BASE}/d/${esc(d.parent.number)}">${esc(d.parent.number)} ${esc(d.parent.title || d.parent.file_name)}</a>${d.pages ? `, Seite ${esc(d.pages)}` : ''}</p>` : ''}
      ${d.children.length ? `<section class="dm-group"><h3 class="dm-group-title">Enthaltene Dokumente</h3><ul class="dm-children">${d.children.map((c) => `<li><a href="${BASE}/d/${esc(c.number)}">${esc(c.title || c.file_name)}</a><span class="dm-sub">${esc([c.number, c.sub_label, c.pages && `Seite ${c.pages}`].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul></section>` : ''}
      ${d.summary ? `<p class="dm-summary">${esc(d.summary)}</p>` : ''}
      ${group('Einordnung', `${pick('dm-main', 'Hauptkategorie', d.uncertain.includes('main_cat'))}${pick('dm-sub', 'Unterkategorie', d.uncertain.includes('sub_cat'))}${pick('dm-type', 'Dokumentart', d.uncertain.includes('doc_type'))}${field(d, 'doc_date', 'Datum', { type: 'date' })}${field(d, 'title', 'Titel', { wide: true })}`)}
      ${group('Absender und Bezug', `${field(d, 'sender_name', 'Absender')}${pick('dm-creditor', 'Kreditor (Kontakt)')}${field(d, 'property', 'Immobilie', { wide: true })}${field(d, 'person', 'Person')}${pick('dm-contract', 'Vertrag')}${field(d, 'contract_no', 'Vertrags- / Kundennummer')}${field(d, 'invoice_no', 'Rechnungsnummer')}`)}
      ${group('Beträge', `${field(d, 'gross_cents', 'Brutto in €', { money: true })}${field(d, 'net_cents', 'Netto in €', { money: true })}${field(d, 'tax_cents', 'Steuer in €', { money: true })}${field(d, 'tax_rate', 'Steuersatz in %', { type: 'number' })}${field(d, 'labor_cents', 'Lohnanteil in € (§ 35a)', { money: true })}${field(d, 'due_on', 'Fällig am', { type: 'date' })}`)}
      <section class="dm-group"><h3 class="dm-group-title">Datei</h3><dl class="dm-facts"><dt>Eingang</dt><dd>${esc(d.channel_label)}, ${esc(date(d.received_at))}</dd><dt>Datei</dt><dd>${esc(d.file_name)}</dd><dt>Größe</dt><dd>${esc(size(d.size_bytes))}</dd></dl></section>
      <div class="dm-actions">${d.sender_name && !d.creditor ? '<button type="button" class="bh-btn" data-creditor>Als Kreditor anlegen</button>' : ''}<button type="button" class="bh-btn bh-btn-primary" data-file>${d.status === 'filed' ? 'Neu ablegen' : 'Ablegen'}</button></div>
    </div>`;
  }

  async function bind(root, d, meta, onChange) {
    const save = async (body) => { try { onChange(await DmsApi.update(d.number, body), 'main_cat' in body); Toast.success('Gespeichert'); } catch (e) { Toast.error(e.message); } };
    root.querySelectorAll('[data-key]').forEach((el) => el.addEventListener('change', () => {
      if (!('money' in el.dataset)) { save({ [el.dataset.key]: el.type === 'number' ? (el.value === '' ? null : Number(el.value)) : el.value }); return; }
      const c = toCents(el.value); if (Number.isNaN(c)) { Toast.error('Betrag nicht lesbar'); return; } save({ [el.dataset.key]: c });
    }));
    const subs = (main) => (meta.tree.find((m) => m.code === main)?.subs || []).map((s) => ({ value: s.code, label: s.label }));
    BHSelectCore.create(root.querySelector('#dm-main'), { value: d.main_cat || '', label: 'Hauptkategorie', placeholder: 'Wählen', options: meta.tree.map((m) => ({ value: m.code, label: m.label })), onChange: (v) => save({ main_cat: v, sub_cat: null }) });
    BHSelectCore.create(root.querySelector('#dm-sub'), { value: d.sub_cat || '', label: 'Unterkategorie', placeholder: d.main_cat ? 'Wählen' : 'Erst Hauptkategorie', options: subs(d.main_cat), onChange: (v) => save({ sub_cat: v }) });
    BHSelectCore.create(root.querySelector('#dm-type'), { value: d.doc_type || '', label: 'Dokumentart', placeholder: 'Wählen', options: meta.types.map((t) => ({ value: t, label: t })), onChange: (v) => save({ doc_type: v }) });
    const none = { value: '', label: 'Keiner' };
    const [contacts, contracts] = await Promise.all([DmsApi.contacts().then((r) => r.items).catch(() => []), DmsApi.contracts().then((r) => r.items).catch(() => [])]);
    BHSelectCore.create(root.querySelector('#dm-creditor'), { value: d.creditor, label: 'Kreditor', placeholder: contacts.length ? 'Kontakt wählen' : 'Kontakte nicht erreichbar', options: [none, ...contacts.map((c) => ({ value: c.number, label: c.name, hint: c.number }))], onChange: (v) => save({ creditor: v }) });
    BHSelectCore.create(root.querySelector('#dm-contract'), { value: d.contract, label: 'Vertrag', placeholder: 'Vertrag wählen', options: [none, ...contracts.map((c) => ({ value: c.number, label: c.title, hint: `${c.number} · ${c.partner_name || ''}` }))], onChange: (v) => save({ contract: v }) });
    const busy = (b, fn) => async () => { b.disabled = true; try { await fn(); } catch (e) { Toast.error(e.message); } finally { b.disabled = false; } };
    const fileBtn = root.querySelector('[data-file]');
    fileBtn.addEventListener('click', busy(fileBtn, async () => { const next = await DmsApi.file(d.number); onChange(next, true); if (next.status === 'filed') Toast.success(`Abgelegt in ${next.folder_path}`); else Toast.error(next.problem); }));
    const cr = root.querySelector('[data-creditor]');
    if (cr) cr.addEventListener('click', busy(cr, async () => { const next = await DmsApi.newCreditor(d.number); Toast.success(`${next.creditor} angelegt`); onChange(next, true); }));
  }

  return { html, bind, money, date };
})();
