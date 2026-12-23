'use strict';
/**
 * The contact in the side panel (21.12.2026): every field saves on leaving it, roles as switches, links to other contacts
 * (a person works at a company …), archive instead of delete. ContactForm.html(c, meta) · ContactForm.bind(root, c, meta, onChange)
 */
window.ContactForm = (() => {
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const BASE = window.APP_BASE || '';
  const field = (c, key, label, type = 'text', wide = false) => `<div class="ct-field${wide ? ' ct-wide' : ''}"><label class="bh-label" for="ct-${key}">${esc(label)}</label>
    ${type === 'area' ? `<textarea id="ct-${key}" class="bh-input" data-key="${key}" rows="3">${esc(c[key])}</textarea>` : `<input id="ct-${key}" class="bh-input" data-key="${key}"${key === 'iban' ? ' data-kind="iban"' : ''} type="${type}" value="${esc(c[key])}" autocomplete="off">`}</div>`;
  const group = (title, inner) => `<section class="ct-group"><h3 class="ct-group-title">${esc(title)}</h3><div class="ct-grid">${inner}</div></section>`;

  function html(c, meta) {
    const name = c.type === 'person'
      ? `${field(c, 'salutation', 'Anrede')}${field(c, 'first_name', 'Vorname')}${field(c, 'last_name', 'Nachname')}`
      : field(c, 'name', 'Firmenname', 'text', true);
    const roles = Object.entries(meta.roles).map(([k, l]) => `<button type="button" class="ct-role${c.roles.includes(k) ? ' is-on' : ''}" data-role="${k}" aria-pressed="${c.roles.includes(k)}">${esc(l)}</button>`).join('');
    const links = c.links.length ? `<ul class="ct-links">${c.links.map((l) => `<li><span>${esc(l.label)} <a href="${BASE}/c/${esc(l.contact.number)}">${esc(l.contact.name)}</a> <span class="ct-muted">${esc(l.contact.number)}</span></span>
      <button type="button" class="bh-btn bh-btn-sm" data-unlink="${l.id}" aria-label="Verknüpfung mit ${esc(l.contact.name)} lösen">Lösen</button></li>`).join('')}</ul>` : '<p class="ct-muted">Noch keine Verknüpfung.</p>';
    return `<div class="ct-form">
      <p class="ct-number">${esc(c.number)} · ${c.type === 'person' ? 'Person' : 'Firma'}${c.archived ? ' · Archiviert' : ''}</p>
      <section class="ct-group" id="ct-addresses"></section>
      ${group('Name', `<div class="ct-field"><span class="bh-label">Art</span><div id="ct-type"></div></div>${name}`)}
      <section class="ct-group"><h3 class="ct-group-title">Rollen</h3><div class="ct-roles">${roles}</div></section>
      ${group('Erreichbarkeit', `${field(c, 'email', 'E-Mail', 'email')}${field(c, 'phone', 'Telefon', 'tel')}${field(c, 'mobile', 'Mobil', 'tel')}${field(c, 'website', 'Webseite', 'url')}`)}
      ${group('Bank und Steuer', `${field(c, 'iban', 'IBAN', 'text', true)}${field(c, 'bic', 'BIC')}${field(c, 'customer_no', 'Unsere Kundennummer')}${field(c, 'vat_id', 'USt-IdNr.')}${field(c, 'tax_no', 'Steuernummer')}`)}
      ${group('Sonstiges', `${field(c, 'aliases', 'Andere Schreibweisen (Komma getrennt)', 'text', true)}${field(c, 'note', 'Notiz', 'area', true)}`)}
      <section class="ct-group"><h3 class="ct-group-title">Verknüpfungen</h3>${links}
        <div class="ct-link-add"><div id="ct-link-rel"></div><div id="ct-link-other"></div><button type="button" class="bh-btn" data-link-add>Verknüpfen</button></div></section>
      <div class="ct-actions"><button type="button" class="bh-btn" data-archive>${c.archived ? 'Wieder aktivieren' : 'Archivieren'}</button></div>
    </div>`;
  }

  async function bind(root, c, meta, onChange) {
    const save = async (body) => {
      try { const next = await ContactsApi.update(c.number, body); Toast.success('Gespeichert'); onChange(next, Object.keys(body).some((k) => ['type', 'archived'].includes(k))); } catch (e) { Toast.error(e.message); }
    };
    ContactAddresses.mount(root.querySelector('#ct-addresses'), c, meta, (next) => onChange(next, true));
    BHSelectCore.create(root.querySelector('#ct-type'), { value: c.type, label: 'Art', searchable: false, options: [{ value: 'company', label: 'Firma' }, { value: 'person', label: 'Person' }], onChange: (v) => save({ type: v }) });
    root.querySelectorAll('[data-key]').forEach((el) => el.addEventListener('change', () => save({ [el.dataset.key]: el.value })));
    root.querySelectorAll('[data-role]').forEach((b) => b.addEventListener('click', () => {
      const on = new Set(c.roles); if (on.has(b.dataset.role)) on.delete(b.dataset.role); else on.add(b.dataset.role);
      save({ roles: [...on] });
    }));
    root.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', async () => { try { await ContactsApi.unlink(b.dataset.unlink); onChange(await ContactsApi.get(c.number), false); } catch (e) { Toast.error(e.message); } }));
    root.querySelector('[data-archive]').addEventListener('click', () => save({ archived: !c.archived }));
    let rel = 'works_at'; let other = '';
    BHSelectCore.create(root.querySelector('#ct-link-rel'), { value: rel, label: 'Art der Verknüpfung', searchable: false, options: Object.entries(meta.relations).map(([value, label]) => ({ value, label })), onChange: (v) => { rel = v; } });
    const others = (await ContactsApi.list()).items.filter((x) => x.id !== c.id);
    BHSelectCore.create(root.querySelector('#ct-link-other'), { value: '', label: 'Kontakt', placeholder: 'Kontakt wählen', options: others.map((x) => ({ value: x.number, label: x.name, hint: x.number })), onChange: (v) => { other = v; } });
    root.querySelector('[data-link-add]').addEventListener('click', async () => {
      if (!other) { Toast.error('Bitte einen Kontakt wählen'); return; }
      try { onChange(await ContactsApi.link(c.number, { other, relation: rel }), false); Toast.success('Verknüpft'); } catch (e) { Toast.error(e.message); }
    });
  }

  return { html, bind };
})();
