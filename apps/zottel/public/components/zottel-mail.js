'use strict';
/** A mail card is a composer: fully visible, formatted and editable in place. */
window.ZottelMail = (() => {
  const esc = (s) => AppShell.esc(s);
  const TOOLS = [['bold', '<b>F</b>', 'Fett'], ['italic', '<i>K</i>', 'Kursiv'], ['underline', '<u>U</u>', 'Unterstrichen'], ['insertUnorderedList', '•', 'Aufzählung'], ['insertOrderedList', '1.', 'Nummerierte Liste'], ['link', 'Link', 'Link einfügen'], ['undo', '↶', 'Rückgängig'], ['removeFormat', 'T×', 'Formatierung entfernen']];
  const FIELDS = [['to', 'An'], ['cc', 'Kopie'], ['bcc', 'Blindkopie'], ['subject', 'Betreff']];
  const KEEP = new Set('P DIV BR STRONG B EM I U S UL OL LI A BLOCKQUOTE H1 H2 H3 H4 HR PRE CODE TABLE THEAD TBODY TR TH TD'.split(' '));
  const quotes = new Map(); const timers = new Map(); const saving = new Map();
  const is = (card) => !!card.mail || /_sendDraft$/.test(card.tool);

  const row = (card, open) => ([k, label]) => {
    const v = card.args[k] || '';
    if (!open) return v ? `<div class="zt-mail-row"><span>${label}</span><div>${esc(v)}</div></div>` : '';
    return `<label class="zt-mail-row"${!v && (k === 'cc' || k === 'bcc') ? ' hidden' : ''}><span>${label}</span><input data-mail="${k}" value="${esc(v)}" maxlength="2000" autocomplete="off"${k === 'subject' ? '' : ' inputmode="email" spellcheck="false"'}></label>`;
  };
  const more = (card) => [['cc', 'Kopie'], ['bcc', 'Blindkopie']].filter(([k]) => !card.args[k]).map(([k, l]) => `<button type="button" class="zt-mail-more" data-more="${k}">${l} hinzufügen</button>`).join('');
  const bar = () => `<div class="zt-mail-bar" role="toolbar" aria-label="Formatierung">${TOOLS.map(([c, l, t]) => `<button type="button" data-cmd="${c}" title="${t}" aria-label="${t}">${l}</button>`).join('')}</div><div class="zt-mail-link" hidden><input type="url" aria-label="Adresse des Links" placeholder="https://"><button type="button" class="bh-btn" data-link-ok>Einfügen</button></div>`;

  /** Fields, toolbar, text, attachments and the quoted mail; editable or read-only. */
  function inner(card, html, files, edit) {
    return `<div class="zt-mail-fields">${FIELDS.map(row(card, edit)).join('')}${edit ? `<div class="zt-mail-mores">${more(card)}</div>` : ''}</div>${edit ? bar() : ''}<div class="zt-mail-body"${edit ? ' contenteditable="true" role="textbox" aria-multiline="true" aria-label="Text der E-Mail" data-mail="body"' : ''}>${html}</div>${edit ? '<p class="zt-card-hint zt-mail-sig">Darunter kommt deine Gmail-Signatur.</p>' : ''}${ZottelMailFiles.html(files, edit, card.id)}${card.args.replyToMessageId ? `<details class="zt-mail-quote" data-quote="${esc(card.id)}"><summary>Bisherige E-Mail (steht unter deiner Antwort)</summary><div>Wird geladen …</div></details>` : ''}`;
  }

  /** foot: the buttons or the state line, built by the card component. */
  function html(card, { title, foot, warn }) {
    const open = card.status === 'pending';
    const draft = !card.mail;
    const edit = open && !draft;
    const body = draft ? (open ? `<div data-draft="${esc(card.id)}"><p class="zt-card-hint">Entwurf wird geladen …</p></div>` : '<p class="zt-card-hint">Gespeicherter Gmail-Entwurf</p>') : inner(card, card.mail.html, card.mail.files, edit);
    return `<section class="zt-card zt-mail${open ? ' zt-card--open' : ''}${edit ? ' zt-mail--edit' : ''}" data-card-id="${esc(card.id)}" aria-label="E-Mail" tabindex="-1"><div class="zt-card-title">${title}</div>${body}${warn}${open ? '<button type="button" class="zt-mail-note" data-hole role="status"></button>' : ''}${foot}</section>`;
  }

  /** Loads the quoted mail or the stored draft once the card is in the page. A draft becomes a composer. */
  async function hydrate(log) {
    for (const box of log.querySelectorAll('[data-quote], [data-draft]')) {
      if (box.dataset.loaded) continue;
      box.dataset.loaded = '1';
      const id = box.dataset.quote || box.dataset.draft;
      const q = await (quotes.get(id) || quotes.set(id, ZottelChat.api('GET', `/cards/${id}/mail`).catch((e) => { quotes.delete(id); return { error: e.message }; })).get(id));
      const target = box.dataset.quote ? box.lastElementChild : box;
      if (q.error) target.textContent = box.dataset.quote ? 'Die bisherige E-Mail ließ sich nicht laden.' : 'Der Entwurf ließ sich nicht laden. Sieh ihn vor dem Senden in Gmail an.';
      else if (box.dataset.quote) target.innerHTML = `<p>${esc(q.intro)}</p><blockquote>${esc(q.quoted).replace(/\n/g, '<br>')}</blockquote>`;
      else {
        const s = box.closest('.zt-card'); s.querySelector('[data-wait]')?.removeAttribute('disabled');
        s.classList.add('zt-mail--edit'); s.dataset.draft = '1';
        box.innerHTML = inner({ id, args: q }, q.html, q.files, true);
      }
    }
    log.querySelectorAll('.zt-mail--edit').forEach((s) => note(s));
  }

  const section = (el) => el?.closest?.('.zt-mail--edit');
  const field = (s, k) => s.querySelector(`[data-mail="${k}"]`);
  const holes = (s) => (field(s, 'body')?.innerText.match(/\[[^\]\n]{2,}\]/g) || []).length;
  function note(s, text) {
    const n = holes(s); const box = s.querySelector('.zt-mail-note');
    box.textContent = text || (n ? `Noch ${n} Platzhalter in eckigen Klammern ausfüllen. Zum ersten springen` : '');
    box.classList.toggle('zt-mail-note--open', !!n && !text);
  }

  /** What the person sees, or null for any other card. */
  function values(s) {
    if (!s?.matches('.zt-mail--edit') || !field(s, 'body')) return null;
    clearTimeout(timers.get(s.dataset.cardId));
    // An untouched draft is sent as it is in Gmail.
    if (s.dataset.draft && !s.dataset.dirty) return null;
    const out = Object.fromEntries(['to', 'cc', 'bcc', 'subject'].map((k) => [k, field(s, k).value]));
    return { ...out, body: clean(field(s, 'body')).innerHTML, attachments: ZottelMailFiles.keys(s) };
  }
  /** Asks a second time when placeholders are still open and the mail would really go out. */
  function ready(button) {
    const s = section(button);
    if (!s || button.dataset.decision === 'reject' || !field(s, 'body')) return true;
    if (ZottelMailFiles.busy(s)) { note(s, 'Ein Anhang wird noch hochgeladen.'); return false; }
    if (!field(s, 'to').value.trim()) { note(s, 'Es fehlt eine Adresse im Feld „An“.'); field(s, 'to').focus(); return false; }
    if (!holes(s) || !button.dataset.sends || button.dataset.sure) return true;
    button.dataset.sure = '1'; button.textContent = 'Trotzdem senden';
    return false;
  }

  function clean(root) {
    const copy = document.createElement('div');
    const walk = (from, to) => from.childNodes.forEach((n) => {
      if (n.nodeType === 3) { to.append(n.data); return; }
      if (n.nodeType !== 1 || /^(SCRIPT|STYLE|HEAD|TITLE|META|LINK|SVG)$/i.test(n.tagName)) return;
      if (!KEEP.has(n.tagName)) { walk(n, to); return; }
      const el = document.createElement(n.tagName); const href = n.tagName === 'A' ? n.getAttribute('href') || '' : '';
      if (/^(https?:\/\/|mailto:|tel:)/i.test(href)) el.setAttribute('href', href);
      to.append(el); walk(n, el);
    });
    walk(root, copy); return copy;
  }

  /** Selects the first placeholder in the text. */
  function jump(s) {
    const body = field(s, 'body'); const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const m = /\[[^\]\n]{2,}\]/.exec(n.data); if (!m) continue;
      body.focus(); getSelection().setBaseAndExtent(n, m.index, n, m.index + m[0].length); n.parentElement.scrollIntoView({ block: 'center' }); return;
    }
  }
  function save(s) {
    s.dataset.dirty = '1';
    const id = s.dataset.cardId; clearTimeout(timers.get(id));
    // One save after the other: an older text must never land after a newer one.
    timers.set(id, setTimeout(() => {
      if (!s.isConnected || s.dataset.sent) return;
      const run = (saving.get(id) || Promise.resolve()).then(() => (s.dataset.sent ? null : ZottelChat.api('PATCH', `/cards/${id}`, { args: values(s) }))).then(() => note(s, holes(s) ? '' : 'Änderung vorgemerkt. Gesendet wird erst mit dem Knopf unten.'), (e) => note(s, e.message));
      saving.set(id, run);
    }, 900));
  }

  function command(button) {
    const s = section(button); const body = field(s, 'body'); const cmd = button.dataset.cmd; const link = s.querySelector('.zt-mail-link');
    if (cmd === 'link') { s.range = getSelection().rangeCount && body.contains(getSelection().anchorNode) ? getSelection().getRangeAt(0).cloneRange() : null; link.hidden = !link.hidden; if (!link.hidden) link.firstElementChild.focus(); return; }
    body.focus(); document.execCommand(cmd); save(s);
  }
  function addLink(s) {
    const link = s.querySelector('.zt-mail-link'); const input = link.firstElementChild; let url = input.value.trim();
    if (!url) return;
    if (!/^(https?:\/\/|mailto:|tel:)/i.test(url)) url = `https://${url}`;
    const body = field(s, 'body'); body.focus();
    if (s.range) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(s.range); } else { const sel = getSelection(); sel.selectAllChildren(body); sel.collapseToEnd(); }
    if (getSelection().isCollapsed) document.execCommand('insertHTML', false, `<a href="${esc(url)}">${esc(url)}</a>`); else document.execCommand('createLink', false, url);
    input.value = ''; link.hidden = true; save(s);
  }

  document.addEventListener('mousedown', (e) => { if (e.target.closest?.('[data-cmd]')) e.preventDefault(); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('button'); const s = section(b); if (!s) return;
    if (b.dataset.cmd) command(b);
    if (b.dataset.linkOk !== undefined) addLink(s);
    if (b.dataset.hole !== undefined) jump(s);
    if (b.dataset.more) { const f = field(s, b.dataset.more); f.closest('label').hidden = false; b.remove(); f.focus(); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest?.('.zt-mail-link')) { e.preventDefault(); addLink(section(e.target)); } });
  document.addEventListener('input', (e) => { const s = e.target.closest?.('[data-mail]') && section(e.target); if (s) { const sure = s.querySelector('[data-sure]'); if (sure) { delete sure.dataset.sure; sure.textContent = 'Senden'; } note(s); save(s); } });
  document.addEventListener('paste', (e) => {
    const body = e.target.closest?.('[data-mail="body"]'); if (!body) return;
    const rich = e.clipboardData.getData('text/html'); if (!rich) return;
    e.preventDefault(); document.execCommand('insertHTML', false, clean(new DOMParser().parseFromString(rich, 'text/html').body).innerHTML);
  });
  document.addEventListener('selectionchange', () => {
    const s = section(getSelection().anchorNode?.parentElement); if (!s) return;
    s.querySelectorAll('[data-cmd=bold], [data-cmd=italic], [data-cmd=underline]').forEach((b) => b.setAttribute('aria-pressed', String(document.queryCommandState(b.dataset.cmd))));
  });
  document.addEventListener('focusin', (e) => { if (e.target.matches?.('[data-mail="body"]')) document.execCommand('defaultParagraphSeparator', false, 'p'); });

  ZottelMailFiles.onChange = (s, problem) => { if (problem) note(s, problem); else { note(s); save(s); } };

  /** A redraw of the conversation keeps composers as they are, with the cursor. */
  function keep(log) {
    const inCard = (el) => el?.closest?.('.zt-mail--edit, .zt-event--edit');
    const sel = getSelection(); const at = sel.rangeCount && inCard(sel.anchorNode?.parentElement) ? [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset] : null;
    const focus = inCard(document.activeElement) ? document.activeElement : null; const pos = focus?.selectionStart; const end = focus?.selectionEnd;
    const list = [...log.querySelectorAll('.zt-mail--edit, .zt-event--edit')];
    return () => {
      for (const s of list) {
        const now = log.querySelector(`:is(.zt-mail--edit, .zt-event--edit)[data-card-id="${CSS.escape(s.dataset.cardId)}"]`); if (!now) continue;
        s.querySelectorAll('button:disabled').forEach((b) => { b.disabled = false; }); delete s.dataset.sent; now.replaceWith(s);
      }
      if (!focus?.isConnected) return;
      focus.focus({ preventScroll: true });
      if (at && focus.isContentEditable) sel.setBaseAndExtent(...at); else if (pos != null) focus.setSelectionRange?.(pos, end);
    };
  }

  return { is, html, hydrate, values, ready, keep };
})();
