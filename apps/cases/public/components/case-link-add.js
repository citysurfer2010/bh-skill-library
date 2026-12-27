'use strict';
/**
 * "Verknüpfung hinzufügen": one field. Typing searches all apps at once and a click on a hit links it; a pasted address is recognised as
 * e-mail, Drive file or page and gets a name.   CaseLinkAdd.open({ links, number, only, onPick(link) → Promise, rejected with the reason })
 */
window.CaseLinkAdd = (() => {
  const esc = (s) => CaseUI.esc(s);
  const KINDS = [['unit', 'Wohnungen', 'home'], ['building', 'Gebäude', 'building'], ['contact', 'Kontakte', 'users'], ['document', 'Dokumente', 'page'], ['payment', 'Zahlungen', 'euro'], ['contract', 'Verträge', 'book'], ['case', 'Vorgänge', 'folder']];
  const WEB = { mail: ['E-Mail', 'mail'], drive_file: ['Drive-Datei', 'page'], url: ['Link', 'compass'] };
  const FEW = 5; // per kind while everything is searched
  /** A web address, also typed without https:// → the full address or '' */
  const addressOf = (text) => (/^https?:\/\/\S+$/i.test(text) ? text : /^(www\.|(drive|docs|mail)\.google\.com\/)\S+$/i.test(text) ? `https://${text}` : '');
  /** A pasted address of BH DMS names the document itself → its number or '' */
  const dmsNumber = (text) => /\/dms\/d\/(D\d{6})\b/.exec(text)?.[1] || '';
  const icon = (name) => BHAppShell.ICONS[name];

  /** What an address points to, by its host. */
  function kindOf(address) {
    const host = new URL(address).hostname;
    return host === 'mail.google.com' ? 'mail' : host === 'drive.google.com' || host === 'docs.google.com' ? 'drive_file' : 'url';
  }

  /** only: start with one kind ("Dokument hinzufügen"); the choice of kinds is left out then. */
  function open({ links, number, onPick, only: fixed = '' }) {
    let only = fixed; let ticket = 0; let timer = null; let hits = [];
    const taken = (kind, ref) => links.some((l) => l.kind === kind && l.ref === ref);
    const body = `<div class="cs-find"><span class="cs-find-icon">${icon('search')}</span><input id="cs-find-q" name="q" class="bh-input" placeholder="${fixed ? 'Name, Nummer, Drive-Link' : 'Name, Nummer oder Link'}" aria-label="Suchen oder Link einfügen" autocomplete="off" autofocus></div>
      <div class="cs-find-kinds" role="group" aria-label="Suchen in">${[['', 'Alles'], ...KINDS].map(([k, l]) => `<button type="button" data-only="${k}" aria-pressed="${!k}">${l}</button>`).join('')}</div>
      <div class="cs-find-hits" data-hits aria-live="polite"></div>`;
    BHModal.open({ title: fixed ? 'Dokument hinzufügen' : 'Verknüpfung hinzufügen', submitLabel: 'Verknüpfen', busyLabel: 'Verknüpft …', escape: 'close', body,
      onOpen: (d) => {
        d.classList.add('cs-find-dialog');
        const q = d.querySelector('#cs-find-q'); const box = d.querySelector('[data-hits]'); const submit = d.querySelector('[type=submit]'); const problem = d.querySelector('.bh-modal-error'); const kinds = d.querySelector('.cs-find-kinds');
        let name = '';
        const row = (x, next) => { const i = next.push(x) - 1; const used = taken(x.kind, x.ref); return `<li><button type="button" class="cs-hit" data-hit="${i}" ${used ? 'disabled' : ''}>${icon(x.icon)}<span><span>${esc(x.label)}</span>${x.hint || used ? `<span class="cs-muted">${esc(used ? 'Schon verknüpft' : x.hint)}</span>` : ''}</span></button></li>`; };
        const group = ([kind, label, symbol], r, next) => {
          const items = r.items.filter((x) => !(kind === 'case' && x.ref === number)); const shown = only ? items : items.slice(0, FEW); const total = Math.max(r.total - (r.items.length - items.length), items.length);
          if (!items.length) return '';
          const more = total <= shown.length ? '' : only ? `<p class="cs-muted">Die ersten ${shown.length} von ${total}. Bitte genauer suchen.</p>` : `<button type="button" class="cs-linkbtn" data-only="${kind}">Alle ${total} ${label} zeigen</button>`;
          return `<section><h3>${label}</h3><ul class="cs-list">${shown.map((x) => row({ ...x, kind, icon: symbol }, next)).join('')}</ul>${more}</section>`;
        };

        function address(text) {
          const kind = kindOf(text); const [label, symbol] = WEB[kind]; hits = [];
          box.innerHTML = `<div class="cs-find-web">${icon(symbol)}<span>${label} erkannt</span></div><div class="bh-field"><label class="bh-label" for="cs-find-label">Bezeichnung</label><input id="cs-find-label" name="label" class="bh-input" placeholder="Zum Beispiel: Antwort der Hausverwaltung" maxlength="200" autocomplete="off" required></div>`;
          const field = box.querySelector('input'); field.value = name; field.addEventListener('input', () => { name = field.value; });
        }
        async function look() {
          const mine = ++ticket; const text = q.value.trim(); problem.hidden = true;
          const web = fixed && dmsNumber(text) ? '' : addressOf(text); const foreign = fixed && web && (kindOf(web) !== 'drive_file' || web.includes('/folders/')); submit.hidden = !web || foreign; kinds.hidden = !!(web || fixed);
          if (foreign) { hits = []; box.innerHTML = '<p class="cs-find-hint">Das ist kein Dokument aus BH DMS oder Drive. Andere Links fügst du unter „Verknüpfungen“ hinzu.</p>'; return; }
          if (web) { address(web); return; }
          if (!only && text.length < 2) { hits = []; box.innerHTML = '<p class="cs-find-hint">Tippe mindestens zwei Zeichen, zum Beispiel einen Namen, eine Straße oder eine Dokumentnummer. Eine E-Mail oder Drive-Datei fügst du als Link ein.</p>'; return; }
          const wanted = KINDS.filter(([k]) => !only || k === only);
          const answers = await CaseUI.slow(() => { if (mine === ticket) box.innerHTML = '<p class="cs-find-hint">Sucht …</p>'; }, Promise.allSettled(wanted.map(([k]) => CasesApi.targets(k, (fixed && dmsNumber(text)) || text))));
          if (mine !== ticket) return;
          const next = [];
          const found = answers.map((a, i) => (a.status === 'fulfilled' ? group(wanted[i], a.value, next) : '')).join('');
          const lost = wanted.filter((_, i) => answers[i].status === 'rejected').map(([, l]) => l);
          hits = next;
          box.innerHTML = `${found || (lost.length < wanted.length ? '<p class="cs-find-hint">Keine Treffer.</p>' : '')}${lost.length ? `<p class="cs-notice is-warn"><span>Gerade nicht durchsuchbar: ${esc(lost.join(', '))}</span></p>` : ''}`;
        }

        d.addEventListener('click', async (e) => {
          const b = e.target.closest('button');
          if (b?.dataset.only !== undefined) { only = b.dataset.only; kinds.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.only === only))); q.focus(); look(); return; }
          if (b?.dataset.hit === undefined) return;
          const x = hits[b.dataset.hit]; box.querySelectorAll('.cs-hit').forEach((h) => { h.disabled = true; });
          try { await onPick({ kind: x.kind, ref: x.ref, label: x.label }); d.close(); } catch (err) { await look(); problem.textContent = err.message; problem.hidden = false; }
        });
        q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, addressOf(q.value.trim()) ? 0 : 250); });
        // Enter goes on to the first hit, or to the name of a pasted address
        q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); box.querySelector('input, .cs-hit:not(:disabled)')?.focus(); } });
        look();
      },
      onSubmit: async (form) => {
        const url = addressOf(form.elements.q.value.trim()); const ref = new URL(url).href;
        if (taken(kindOf(url), ref)) throw new Error('Dieser Link ist schon verknüpft.');
        await onPick({ kind: kindOf(url), url, label: form.elements.label.value });
      } });
  }

  return { open };
})();
