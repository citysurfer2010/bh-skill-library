'use strict';
/**
 * The case as a large dialog over the page (its address stays /c/V000001, "Zurück" closes it). Head, arrows, Esc and the phone view come
 * from BHSideDrawer; here it is put into the middle, the page behind is dimmed and cannot be used meanwhile.
 * Before something not saved is lost (data-unsaved in the panel, or a note not saved yet) it asks.
 *   CaseModal.open(options) · update(options) · close({ silent }) · isOpen() · rename(onClick) puts a pencil next to the title
 *   leaveSafely(go) · moved(route) for popstate · at() after every own change of the address
 */
window.CaseModal = (() => {
  let behind = []; let shade = null; let opener = null;

  function leave() {
    behind.forEach((x) => { x.inert = false; }); behind = [];
    shade?.remove(); shade = null;
    document.body.classList.remove('cs-modal-open');
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }

  const TYPED = '.bh-sd-panel [data-comment] textarea, .bh-sd-panel [data-sub] input';
  const unsaved = () => document.querySelector('.bh-sd-panel [data-unsaved]') || [...document.querySelectorAll(TYPED)].find((x) => x.value.trim());
  /** Runs go at once, or after "Verwerfen". */
  function leaveSafely(go) {
    if (!unsaved()) { go(); return; }
    BHModal.open({ title: 'Änderungen verwerfen?', body: '<p>Du hast etwas geändert, aber noch nicht gespeichert.</p>', cancelLabel: 'Weiter bearbeiten', submitLabel: 'Verwerfen', danger: true, onSubmit: () => { drop(); go(); } });
  }
  function drop() {
    document.querySelectorAll('.bh-sd-panel [data-unsaved]').forEach((x) => { delete x.dataset.unsaved; });
    document.querySelectorAll(TYPED).forEach((x) => { x.value = ''; });
  }
  /** Close, arrows and links to another page of the app, before the drawer or the router sees them. */
  function onClick(e) {
    const b = e.target.closest('[data-bhsd], a[href]:not([target="_blank"])');
    if (!b || b.disabled || !unsaved()) return;
    e.preventDefault(); e.stopPropagation();
    leaveSafely(() => b.click());
  }
  const onKey = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !BHSideDrawer.isOpen() || document.querySelector('dialog[open], .cs-fields [aria-expanded="true"]') || !unsaved()) return;
    e.preventDefault(); e.stopPropagation(); leaveSafely(() => BHSideDrawer.close());
  };
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('beforeunload', (e) => { if (BHSideDrawer.isOpen() && unsaved()) e.preventDefault(); });

  /** The browser went back (or on) by itself: with something unsaved the address is put back and the question comes first. */
  let address = location.href;
  function moved(route) {
    const target = location.href; const dialog = !!document.querySelector('dialog.bh-modal[open]');
    if (!dialog && (!BHSideDrawer.isOpen() || !unsaved())) { address = target; return route(); }
    if (target === address) return undefined;
    history.pushState(null, '', address);
    if (dialog) { BHModal.back(); return undefined; }
    leaveSafely(() => { address = target; history.pushState(null, '', target); route(); });
    return undefined;
  }

  function rename(onRename) {
    const title = document.getElementById('bh-sd-title');
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'bh-sd-icon cs-rename'; b.title = 'Titel ändern'; b.setAttribute('aria-label', 'Titel ändern'); b.innerHTML = CaseExtra.PENCIL;
    b.addEventListener('click', onRename);
    title.after(b);
  }

  function open(options) {
    opener = document.activeElement;
    BHSideDrawer.open({ ...options, onClose: () => { leave(); options.onClose?.(); } });
    const panel = document.querySelector('.bh-sd-panel');
    panel.setAttribute('aria-modal', 'true');
    panel.addEventListener('click', onClick, true);
    // the heading takes the focus: a ring around the close button looks like a choice already made
    const heading = document.getElementById('bh-sd-title'); heading.tabIndex = -1; heading.focus({ preventScroll: true });
    shade = document.createElement('div'); shade.className = 'cs-shade';
    shade.addEventListener('click', () => leaveSafely(() => BHSideDrawer.close()));
    panel.before(shade);
    behind = [...document.body.children].filter((x) => x.contains(document.getElementById('page-host')));
    behind.forEach((x) => { x.inert = true; });
    document.body.classList.add('cs-modal-open');
  }
  const update = (options) => BHSideDrawer.update({ ...options, onClose: () => { leave(); options.onClose?.(); } });
  function close(options) { if (!BHSideDrawer.isOpen()) return; BHSideDrawer.close(options); if (options?.silent) leave(); }

  return { open, update, rename, moved, leaveSafely, at: () => { address = location.href; }, close, isOpen: () => BHSideDrawer.isOpen() };
})();
