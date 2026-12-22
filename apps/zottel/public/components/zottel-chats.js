'use strict';
/** The conversations on the left (and in the menu of the phone): search, rename, pin, delete. */
window.ZottelChats = (() => {
  const esc = (s) => AppShell.esc(s); const BASE = window.APP_BASE;
  const DOTS = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  const PIN = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4h6l-1 6 4 3v2H6v-2l4-3z"/><path d="M12 15v6"/></svg>';
  let chats = []; let active = null; let query = ''; let menu = null; let editing = false; let bound = false;

  const areas = () => [...document.querySelectorAll('.bhs-sidebar .bhs-sb-nav, .bhs-drawer .bhs-drawer-nav')].filter((n) => n.querySelector(`a[href="${BASE}/"]`) && n.querySelector('[data-chat-row], a[href*="/c/"]'));
  const idOf = (a) => /\/c\/([a-f0-9]+)$/.exec(a.getAttribute('href'))?.[1];

  function filter() {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    for (const area of areas()) {
      let hits = 0;
      area.querySelectorAll('[data-chat-row]').forEach((row) => { const on = words.every((w) => row.dataset.title.includes(w)); row.hidden = !on; hits += on ? 1 : 0; });
      area.querySelector('[data-chat-none]').hidden = hits > 0;
      const field = area.querySelector('[data-chat-search]'); if (field !== document.activeElement) field.value = query;
    }
  }

  function decorate() {
    for (const area of areas()) {
      area.querySelectorAll('a[href*="/c/"]').forEach((a) => {
        const chat = chats.find((c) => c.id === idOf(a)); if (!chat) return;
        const row = document.createElement('div'); row.className = 'zt-chat-row'; row.dataset.chatRow = chat.id; row.dataset.title = chat.title.toLowerCase();
        a.replaceWith(row); row.append(a);
        if (chat.pinned) a.querySelector('.bhs-sb-icon').innerHTML = PIN;
        row.insertAdjacentHTML('beforeend', `<button type="button" class="zt-chat-more" data-chat-menu="${esc(chat.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="Aktionen für ${esc(chat.title)}">${DOTS}</button>`);
      });
      area.querySelector(`a[href="${BASE}/"]`).insertAdjacentHTML('afterend', '<input type="search" class="bh-input zt-chat-search" data-chat-search placeholder="Gespräche suchen" aria-label="Gespräche suchen">');
      area.insertAdjacentHTML('beforeend', '<p class="zt-chat-none" data-chat-none hidden>Kein Gespräch gefunden</p>');
    }
    filter();
  }

  function closeMenu(focus) { if (!menu) return; const { el, button } = menu; menu = null; el.remove(); button.setAttribute('aria-expanded', 'false'); if (focus) button.focus(); }

  function openMenu(button) {
    const chat = chats.find((c) => c.id === button.dataset.chatMenu); closeMenu();
    const el = document.createElement('div'); el.className = 'zt-chat-pop'; el.setAttribute('role', 'menu');
    el.innerHTML = `<button type="button" role="menuitem" data-do="rename">Umbenennen</button><button type="button" role="menuitem" data-do="pin">${chat.pinned ? 'Nicht mehr anpinnen' : 'Oben anpinnen'}</button><button type="button" role="menuitem" class="is-danger" data-do="delete">Löschen</button>`;
    document.body.append(el);
    const at = button.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${at.bottom + el.offsetHeight + 8 > window.innerHeight ? Math.max(8, at.top - el.offsetHeight - 4) : at.bottom + 4}px`;
    button.setAttribute('aria-expanded', 'true'); menu = { el, button }; el.querySelector('button').focus();
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-do]'); if (!b) return;
      if (b.dataset.do === 'delete' && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Wirklich löschen?'; return; }
      const row = button.closest('[data-chat-row]'); closeMenu();
      if (b.dataset.do === 'rename') rename(chat, row);
      else if (b.dataset.do === 'pin') change(() => ZottelChat.api('PATCH', `/chats/${chat.id}`, { pinned: !chat.pinned }));
      else change(async () => { await ZottelChat.api('DELETE', `/chats/${chat.id}`); if (chat.id === active) location.assign(`${BASE}/`); });
    });
    el.addEventListener('keydown', (e) => {
      const list = [...el.querySelectorAll('button')]; const i = list.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length].focus(); } else if (e.key === 'Tab') closeMenu();
    });
  }

  /** The name turns into a field; Enter or leaving it saves, Esc keeps the old one. */
  function rename(chat, row) {
    editing = true;
    const input = document.createElement('input'); input.className = 'bh-input zt-chat-name'; input.maxLength = 80; input.value = chat.title; input.setAttribute('aria-label', 'Name des Gesprächs');
    row.classList.add('is-editing'); row.append(input); input.focus(); input.select();
    let over = false;
    const end = (save) => {
      if (over) return; over = true; editing = false;
      const title = input.value.trim(); input.remove(); row.classList.remove('is-editing');
      if (save && title && title !== chat.title) change(() => { if (chat.id === active) document.querySelector('.zt-title').textContent = title; return ZottelChat.api('PATCH', `/chats/${chat.id}`, { title }); });
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); end(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } });
    input.addEventListener('blur', () => end(true));
  }

  async function change(fn) {
    try { await fn(); } catch (e) { Toast.show(e.message, 'error'); }
    await show(active).catch(() => {});
  }

  function bind() {
    if (bound) return; bound = true;
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-chat-menu]');
      if (b) { e.preventDefault(); const same = menu?.button === b; closeMenu(); if (!same) openMenu(b); } else if (menu && !menu.el.contains(e.target)) closeMenu();
    });
    document.addEventListener('input', (e) => { if (e.target.matches('[data-chat-search]')) { query = e.target.value; filter(); } });
    document.addEventListener('scroll', (e) => { if (menu && !menu.el.contains(e.target)) closeMenu(); }, true);
    window.addEventListener('resize', () => closeMenu());
  }

  /** Loads and draws the list; id: the open chat, null for a new one, 'none' for a page without a chat. */
  async function show(id) {
    active = id; bind();
    const got = (await ZottelChat.api('GET', '/chats')).chats;
    // nothing is drawn under somebody who is typing a name, searching or choosing
    if (editing || menu || document.activeElement?.matches('[data-chat-search]')) return;
    chats = got;
    Navbar.shell().setSidebar({ title: 'Gespräche', active: id || 'new', key: 'zottel', items: [{ id: 'new', label: '+ Neues Gespräch', href: `${BASE}/` }, ...chats.map((c) => ({ id: c.id, label: c.title, href: `${BASE}/c/${c.id}`, count: c.unread ? 'neu' : '' }))] });
    decorate();
  }
  return { show };
})();
