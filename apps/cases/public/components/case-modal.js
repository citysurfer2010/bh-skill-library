'use strict';
/**
 * The case as a large dialog over the page (its address stays /c/V000001, "Zurück" closes it). Head, arrows, Esc and the phone view come
 * from BHSideDrawer; here it is put into the middle, the page behind is dimmed and cannot be used meanwhile.
 *   CaseModal.open(options) · update(options) · close({ silent }) · isOpen()
 */
window.CaseModal = (() => {
  let behind = []; let shade = null; let opener = null;

  function leave() {
    behind.forEach((x) => { x.inert = false; }); behind = [];
    shade?.remove(); shade = null;
    document.body.classList.remove('cs-modal-open');
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }

  function open(options) {
    opener = document.activeElement;
    BHSideDrawer.open({ ...options, onClose: () => { leave(); options.onClose?.(); } });
    const panel = document.querySelector('.bh-sd-panel');
    panel.setAttribute('aria-modal', 'true');
    shade = document.createElement('div'); shade.className = 'cs-shade';
    shade.addEventListener('click', () => BHSideDrawer.close());
    panel.before(shade);
    behind = [...document.body.children].filter((x) => x.contains(document.getElementById('page-host')));
    behind.forEach((x) => { x.inert = true; });
    document.body.classList.add('cs-modal-open');
  }
  const update = (options) => BHSideDrawer.update({ ...options, onClose: () => { leave(); options.onClose?.(); } });
  function close(options) { if (!BHSideDrawer.isOpen()) return; BHSideDrawer.close(options); if (options?.silent) leave(); }

  return { open, update, close, isOpen: () => BHSideDrawer.isOpen() };
})();
