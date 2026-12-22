'use strict';
/**
 * A document in the side panel (21.12.2026): the file on top (BHDocumentViewer), below the metadata (docs/METADATA.md). Every field
 * saves on leaving it; fields the reader was unsure about are marked. „Ablegen“ moves the file to where the metadata say.
 * DocForm.html(d, meta) · DocForm.bind(root, d, meta, onChange, user)
 */
window.DocForm = (() => {
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const money = (c) => (c == null ? '' : (c / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const toCents = (v) => { const s = String(v).trim(); if (!s) return null; const n = Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100); return Number.isFinite(n) ? n : NaN; };
  const size = (b) => (b == null ? '' : b > 1e6 ? `${(b / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
  const date = (s) => (s ? new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  const BASE = window.APP_BASE || '';

  function field(d, key, label, { type = 'text', wide = false, money: isMoney = false } = {}) {
    const unsure = d.uncertain.includes(key);
    const value = isMoney ? money(d[key]) : d[key];
    return `<div class="dm-field${wide ? ' dm-wide' : ''}${unsure ? ' is-unsure' : ''}"><label class="bh-label" for="dm-${key}">${esc(label)}${unsure ? ' <span class="dm-unsure">bitte prüfen</span>' : ''}</label>
      <input id="dm-${key}" class="bh-input" data-key="${key}"${isMoney ? ' data-money inputmode="decimal"' : ''} type="${type}" value="${esc(value)}" autocomplete="off"></div>`;
  }
  const pick = (id, label, unsure) => `<div class="dm-field${unsure ? ' is-unsure' : ''}"><span class="bh-label">${esc(label)}${unsure ? ' <span class="dm-unsure">bitte prüfen</span>' : ''}</span><div id="${id}"></div></div>`;
  const group = (title, inner) => `<section class="dm-group"><h3 class="dm-group-title">${esc(title)}</h3><div class="dm-grid">${inner}</div></section>`;

  // PDF, JPEG and PNG in our own viewer, other kinds in the Drive frame as before
  const preview = (d) => (d.view_type ? '<div class="dm-viewer" data-viewer></div>'
    : d.preview_url ? `<iframe class="dm-preview" src="${esc(d.preview_url)}" title="Vorschau ${esc(d.file_name)}" loading="lazy" allow="autoplay"></iframe>` : '');
  let shown = null; // { key, viewer }: a redraw of the panel keeps the loaded file, its page and zoom
  function mountViewer(root, d, user) {
    const host = root.querySelector('[data-viewer]');
    const key = host ? `${d.number}|${d.drive_id}|${d.content_hash || ''}` : '';
    if (shown && shown.key === key && shown.viewer.attach(host)) return;
    shown?.viewer.destroy(); shown = null;
    if (!host) return;
    const url = `${BASE}/api/documents/${encodeURIComponent(d.number)}/content`;
    shown = { key, viewer: BHDocumentViewer.mount(host, { user, documents: [{ title: d.title || d.file_name, fileName: d.file_name, url, mime: d.view_type }] }) };
  }

  function html(d) {
    const state = d.retrying ? 'In Arbeit: wird erneut geprüft' : { filed: `Abgelegt in ${esc(d.folder_path)}`, review: `Zu prüfen: ${esc(d.problem)}`, error: d.in_progress ? 'In Arbeit: wird gelesen und abgelegt' : `Fehler: ${esc(d.problem)}`, new: 'Neu' }[d.status];
    const ext = [d.drive_url && `<a href="${esc(d.drive_url)}" target="_blank" rel="noopener">In Drive öffnen</a>`, d.mail_url && `<a href="${esc(d.mail_url)}" target="_blank" rel="noopener">In Gmail öffnen</a>`, d.sender_contact && `<span><a href="/contacts/c/${esc(d.sender_contact)}">Absender: ${esc(d.sender_name || d.sender_contact)}</a> <span class="dm-sub">${esc(d.sender_contact)}</span></span>`].filter(Boolean).join('');
    return `<div class="dm-form">
      <p class="dm-state is-${esc(d.status)}">${esc(d.number)} · ${state}${d.confidential ? ' · Vertraulich' : ''}</p>
      ${d.hints.length ? `<ul class="dm-hints">${d.hints.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
      ${preview(d)}
      <div class="dm-links">${ext}</div>
      ${d.parent ? `<p class="dm-related">Auszug aus <a href="${BASE}/d/${esc(d.parent.number)}">${esc(d.parent.number)} ${esc(d.parent.title || d.parent.file_name)}</a>${d.pages ? `, Seite ${esc(d.pages)}` : ''}</p>` : ''}
      ${d.children.length ? `<section class="dm-group"><h3 class="dm-group-title">Enthaltene Dokumente</h3><ul class="dm-children">${d.children.map((c) => `<li><a href="${BASE}/d/${esc(c.number)}">${esc(c.title || c.file_name)}</a><span class="dm-sub">${esc([c.number, c.type_label, c.pages && `Seite ${c.pages}`].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul></section>` : ''}
      ${d.summary ? `<p class="dm-summary">${esc(d.summary)}</p>` : ''}
      ${group('Einordnung', `${pick('dm-main', 'Hauptkategorie', d.uncertain.includes('main_cat'))}${pick('dm-type', 'Dokumentart', d.uncertain.includes('doc_type'))}${pick('dm-direction', 'Richtung', d.uncertain.includes('direction'))}${field(d, 'doc_date', 'Datum', { type: 'date' })}${field(d, 'title', 'Bezeichnung', { wide: true })}${field(d, 'subject', 'Leistung / Thema', { wide: true })}`)}
      ${group('Zeitraum, Steuer, Aufbewahrung', `${field(d, 'period_from', 'Zeitraum von', { type: 'date' })}${field(d, 'period_to', 'Zeitraum bis', { type: 'date' })}${field(d, 'tax_year', 'Steuerjahr', { type: 'number' })}${pick('dm-taxuse', 'Steuerverwendung', d.uncertain.includes('tax_use'))}${pick('dm-conf', 'Vertraulich')}<div class="dm-field"><span class="bh-label">Aufbewahren bis</span><span>${esc(d.keep_until ? date(d.keep_until) : 'unbegrenzt oder noch offen')}</span></div>`)}
      ${group('Absender', `${field(d, 'sender_name', 'Absender')}${pick('dm-sender', 'Absender als Kontakt')}${field(d, 'invoice_no', 'Rechnungsnummer')}${field(d, 'contract_no', 'Vertrags- / Kundennummer')}`)}
      ${DocLinks.html(d)}
      ${group('Beträge', `${field(d, 'gross_cents', 'Brutto in €', { money: true })}${field(d, 'net_cents', 'Netto in €', { money: true })}${field(d, 'tax_cents', 'Steuer in €', { money: true })}${field(d, 'tax_rate', 'Steuersatz in %', { type: 'number' })}${field(d, 'labor_cents', 'Lohnanteil in € (§ 35a)', { money: true })}${field(d, 'due_on', 'Fällig am', { type: 'date' })}`)}
      <section class="dm-group"><h3 class="dm-group-title">Datei</h3><dl class="dm-facts"><dt>Eingang</dt><dd>${esc(d.channel_label)}, ${esc(date(d.received_at))}</dd>${d.mail_subject || d.mail_from ? `<dt>E-Mail</dt><dd>${esc([d.mail_subject, d.mail_from && `von ${d.mail_from}`].filter(Boolean).join(' '))}</dd>` : ''}<dt>Größe</dt><dd>${esc(size(d.size_bytes))}</dd></dl>${field(d, 'file_name', 'Dateiname', { wide: true })}<p class="dm-hint">${d.file_name_manual ? 'Von Hand gesetzt, wird nicht mehr nach Vorlage umbenannt. Leeren gibt ihn an die Vorlage zurück.' : 'Kommt aus der Vorlage (Einstellungen, Bezeichnungen). Ändern setzt ihn fest.'}</p></section>
      <div class="dm-actions">${d.sender_name && !d.sender_contact ? '<button type="button" class="bh-btn" data-sender>Absender als Kontakt anlegen</button>' : ''}${['review', 'error'].includes(d.status) && d.channel !== 'import' && !d.in_progress ? `<button type="button" class="bh-btn" data-retry${d.retrying ? ' disabled' : ''}>Erneut prüfen</button>` : ''}<button type="button" class="bh-btn bh-btn-primary" data-file${d.retrying ? ' disabled' : ''}>${d.status === 'filed' ? 'Neu ablegen' : 'Ablegen'}</button></div>
    </div>`;
  }

  async function bind(root, d, meta, onChange, user) {
    mountViewer(root, d, user);
    const save = async (body) => { try { onChange(await DmsApi.update(d.number, body), 'main_cat' in body || 'doc_type' in body || 'subject' in body || 'invoice_no' in body || 'period_to' in body || 'tax_year' in body || 'confidential' in body); Toast.success('Gespeichert'); } catch (e) { Toast.error(e.message); } };
    root.querySelectorAll('[data-key]').forEach((el) => el.addEventListener('change', () => {
      if (!('money' in el.dataset)) { save({ [el.dataset.key]: el.type === 'number' ? (el.value === '' ? null : Number(el.value)) : el.value }); return; }
      const c = toCents(el.value); if (Number.isNaN(c)) { Toast.error('Betrag nicht lesbar'); return; } save({ [el.dataset.key]: c });
    }));
    const one = (id, label, value, options, onPick, placeholder = 'Wählen') => BHSelectCore.create(root.querySelector(id), { value, label, placeholder, options, onChange: onPick });
    const types = (main) => (meta.tree.find((m) => m.code === main)?.types || []).map((t) => ({ value: t.code, label: t.label }));
    const none = { value: '', label: 'Keine' };
    one('#dm-main', 'Hauptkategorie', d.main_cat || '', meta.tree.map((m) => ({ value: m.code, label: m.label })), (v) => save({ main_cat: v, doc_type: '' }));
    one('#dm-type', 'Dokumentart', d.doc_type || '', types(d.main_cat), (v) => save({ doc_type: v }), d.main_cat ? 'Wählen' : 'Erst Hauptkategorie');
    one('#dm-direction', 'Richtung', d.direction, Object.entries(meta.directions).map(([value, label]) => ({ value, label })), (v) => save({ direction: v }));
    one('#dm-taxuse', 'Steuerverwendung', d.tax_use || '', [none, ...Object.entries(meta.taxUses).map(([value, label]) => ({ value, label }))], (v) => save({ tax_use: v }), 'Keine');
    one('#dm-conf', 'Vertraulich', d.confidential ? '1' : '0', [{ value: '0', label: 'Nein' }, { value: '1', label: 'Ja, nur Admins und Eigentümer' }], (v) => save({ confidential: v === '1' }));
    const contacts = await DmsApi.contacts().then((r) => r.items).catch(() => []);
    one('#dm-sender', 'Absender als Kontakt', d.sender_contact, [none, ...contacts.map((c) => ({ value: c.number, label: c.name, hint: c.number }))], (v) => save({ sender_contact: v }), contacts.length ? 'Kontakt wählen' : 'Kontakte nicht erreichbar');
    DocLinks.bind(root, d, onChange);
    const busy = (b, fn) => async () => { b.disabled = true; try { await fn(); } catch (e) { Toast.error(e.message); } finally { b.disabled = false; } };
    const fileBtn = root.querySelector('[data-file]');
    fileBtn.addEventListener('click', busy(fileBtn, async () => { const next = await DmsApi.file(d.number); onChange(next, true); if (next.status === 'filed') Toast.success(`Abgelegt in ${next.folder_path}`); else Toast.error(next.problem); }));
    const again = root.querySelector('[data-retry]');
    if (again) again.addEventListener('click', busy(again, async () => { onChange(await DmsApi.retry(d.number), true); }));
    if (d.retrying) watch(root, d.number, onChange);
    const cr = root.querySelector('[data-sender]');
    if (cr) cr.addEventListener('click', busy(cr, async () => { const next = await DmsApi.newSenderContact(d.number); Toast.success(`${next.sender_contact} angelegt`); onChange(next, true); }));
  }

  /** While a document is read again the panel looks after it, as long as it shows this document */
  function watch(root, number, onChange) {
    const marker = root.querySelector('.dm-form');
    const look = async () => {
      if (!marker.isConnected) return;
      try {
        const next = await DmsApi.get(number);
        if (next.retrying) { setTimeout(look, 4000); return; }
        onChange(next, true);
        if (next.status === 'filed') Toast.success(`Abgelegt in ${next.folder_path}`); else Toast.error(next.problem);
      } catch (e) {
        if (e.status === 404) { Toast.success('Die Datei wurde in mehrere Dokumente aufgeteilt'); window.location.assign(`${BASE}/`); } else setTimeout(look, 8000);
      }
    };
    setTimeout(look, 4000);
  }

  return { html, bind, money, date };
})();
