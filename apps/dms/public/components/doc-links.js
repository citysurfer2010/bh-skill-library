'use strict';
/**
 * References of a document in the side panel (21.12.2026): the list (flat, building, contract, contact, payment, tax year) with
 * „Entfernen“ and a row to add one (flat, contract or contact from the lookups of the other apps). Only fixed ids, no free text.
 * DocLinks.html(d) · DocLinks.bind(root, d, onChange)
 */
window.DocLinks = (() => {
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const BASE = window.APP_BASE || '';
  const KINDS = { unit: 'Wohnung', building: 'Gebäude', contract: 'Vertrag', contact: 'Kontakt', payment: 'Zahlung', tax_year: 'Steuerjahr' };
  const ADDABLE = ['unit', 'contract', 'contact'];
  const hrefOf = (l) => ({ contact: `/contacts/c/${l.ref}`, contract: `/finance/contracts/${l.ref}`, payment: `/finance/payments/${l.ref}`, unit: `${BASE}/p/${encodeURIComponent(`unit:${l.ref}`)}`, building: `${BASE}/p/${encodeURIComponent(`building:${l.ref}`)}` }[l.kind] || '');

  const name = (l) => { const t = l.label || l.ref; return t.startsWith(KINDS[l.kind]) ? t.slice(KINDS[l.kind].length).trim() || t : t; }; // „Steuerjahr“ stands in front of the line already
  function html(d) {
    const rows = d.links.map((l) => `<li class="dm-link"><span class="dm-link-text"><span class="dm-sub">${esc(KINDS[l.kind])}</span> ${hrefOf(l) ? `<a href="${esc(hrefOf(l))}">${esc(name(l))}</a>` : esc(name(l))}</span>
      <button type="button" class="bh-btn" data-unlink="${esc(l.kind)}" data-ref="${esc(l.ref)}" aria-label="${esc(`${KINDS[l.kind]} ${l.label || l.ref} entfernen`)}">Entfernen</button></li>`).join('');
    const unsure = ['unit', 'contact'].filter((k) => d.uncertain.includes(k)).map((k) => KINDS[k]);
    return `<section class="dm-group"><h3 class="dm-group-title">Bezüge${unsure.length ? ` <span class="dm-unsure">bitte prüfen: ${esc(unsure.join(', '))}</span>` : ''}</h3>
      ${rows ? `<ul class="dm-linklist">${rows}</ul>` : '<p class="dm-hint">Noch kein Bezug.</p>'}
      <div class="dm-addlink"><div id="dm-link-kind"></div><div id="dm-link-ref"></div><button type="button" class="bh-btn" data-addlink disabled>Hinzufügen</button></div></section>`;
  }

  const cache = {};
  const options = async (kind) => {
    if (cache[kind]) return cache[kind];
    const r = await (kind === 'unit' ? DmsApi.units() : kind === 'contract' ? DmsApi.contracts() : DmsApi.contacts()).catch(() => ({ items: [] }));
    cache[kind] = r.items.map((x) => (kind === 'unit' ? { value: x.unit_key, label: x.label || x.unit_key } : kind === 'contract' ? { value: x.number, label: x.title, hint: `${x.number} · ${x.partner_name || ''}` } : { value: x.number, label: x.name, hint: x.number }));
    return cache[kind];
  };

  function bind(root, d, onChange) {
    const run = async (fn) => { try { onChange(await fn(), true); } catch (e) { Toast.error(e.message); } };
    root.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', () => run(() => DmsApi.removeLink(d.number, b.dataset.unlink, b.dataset.ref))));
    const add = root.querySelector('[data-addlink]'); let kind = 'unit'; let chosen = null;
    const refHost = root.querySelector('#dm-link-ref');
    const drawRef = async () => {
      const opts = await options(kind); chosen = null; add.disabled = true;
      BHSelectCore.create(refHost, { value: '', label: 'Bezug wählen', placeholder: opts.length ? `${KINDS[kind]} wählen` : `${KINDS[kind]}: keine Auswahl erreichbar`, options: opts, onChange: (v) => { chosen = opts.find((o) => o.value === v) || null; add.disabled = !chosen; } });
    };
    BHSelectCore.create(root.querySelector('#dm-link-kind'), { value: kind, label: 'Art des Bezugs', options: ADDABLE.map((k) => ({ value: k, label: KINDS[k] })), onChange: (v) => { kind = v; drawRef(); } });
    drawRef();
    add.addEventListener('click', () => chosen && run(() => DmsApi.addLink(d.number, { kind, ref: chosen.value, label: chosen.label })));
  }

  return { html, bind, KINDS };
})();
