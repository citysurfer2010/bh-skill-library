'use strict';
/**
 * BHModal — a small dialog on the native <dialog>: the browser traps the focus and closes on Esc; focus returns to the opener.
 *   BHModal.open({ title, body, submitLabel, busyLabel?, danger, onSubmit(form), onOpen?(dialog), onEscape?() })  onOpen e.g. mounts BHSelect fields;
 * onEscape returns true when the dialog is to stay open; without it Esc keeps a dialog something was typed into (escape: 'close' = never)
 * BHModal.back() is Esc for the browser's own way back: true when a dialog was open
 * onSubmit may throw (the message shows in the dialog) or return { next: { title, body, submitLabel, danger, onSubmit } }
 * to ask a follow-up question in the same dialog (e.g. "merge with the existing account?"). title and body are HTML, escaped by the caller.
 */
window.BHModal = (() => {
  const CSS = `
.bh-modal { width: min(480px, calc(100vw - 32px)); max-height: calc(100vh - 32px); padding: 0; border: 1px solid var(--bh-border); border-radius: var(--bh-radius-lg); background: var(--bh-surface); color: var(--bh-text); box-shadow: var(--bh-shadow-md); }
.bh-modal::backdrop { background: var(--bh-overlay); }
.bh-modal-form { display: grid; gap: 12px; padding: 20px; }
.bh-modal-title { margin: 0; font-size: 18px; line-height: 1.3; }
.bh-modal-body { display: grid; gap: 8px; font-size: 14px; }
.bh-modal-body .bh-input { width: 100%; box-sizing: border-box; }
.bh-modal-error { flex: 1 0 100%; box-sizing: border-box; margin: 0; padding: 8px 10px; border-radius: var(--bh-radius-sm); background: var(--bh-danger-bg); color: var(--bh-danger); font-size: 13px; }
.bh-modal-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
@media (max-width: 560px) { .bh-modal-actions .bh-btn { flex: 1 1 0; min-height: 40px; } }`;
  let styled = false; const stack = [];

  function open(first) {
    if (!styled) { const s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s); styled = true; }
    const opener = document.activeElement; const d = document.createElement('dialog');
    d.className = 'bh-modal'; d.setAttribute('aria-labelledby', 'bh-modal-title');
    const close = () => { d.close(); };
    d.addEventListener('close', () => { stack.splice(stack.indexOf(back), 1); d.remove(); if (opener && opener.isConnected) opener.focus(); });

    function draw(o) {
      d.innerHTML = `<form class="bh-modal-form" novalidate><h2 id="bh-modal-title" class="bh-modal-title">${o.title}</h2><div class="bh-modal-body" id="bh-modal-body">${o.body || ''}</div>
        <div class="bh-modal-actions"><p class="bh-modal-error" id="bh-modal-error" role="alert" hidden></p><button type="button" class="bh-btn" data-cancel>${o.cancelLabel || 'Abbrechen'}</button>
        <button type="submit" class="bh-btn ${o.danger ? 'bh-btn-danger' : 'bh-btn-primary'}">${o.submitLabel || 'Speichern'}</button></div></form>`;
      // A dangerous follow-up is an alert dialog, so screen readers read the warning, not just the focused button.
      d.setAttribute('role', o.danger ? 'alertdialog' : 'dialog'); d.setAttribute('aria-describedby', 'bh-modal-body');
      const form = d.querySelector('form'); const err = d.querySelector('.bh-modal-error'); const submit = form.querySelector('[type=submit]'); const label = submit.textContent;
      const cancel = d.querySelector('[data-cancel]'); cancel.addEventListener('click', close);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!form.checkValidity()) { form.reportValidity(); return; }
        submit.disabled = true; submit.textContent = o.busyLabel || 'Speichert …'; form.setAttribute('aria-busy', 'true'); err.hidden = true; cancel.disabled = true;
        try {
          const r = await o.onSubmit(form);
          if (r && r.next) { draw(r.next); return; }
          close();
        } catch (x) {
          err.textContent = x.message || 'Das hat nicht geklappt'; err.hidden = false; submit.disabled = false; cancel.disabled = false; submit.textContent = label; form.removeAttribute('aria-busy');
          // with several fields only the caller knows which one was meant (aria-invalid); else the message is enough
          const fields = form.querySelectorAll('input, select, textarea'); const field = form.querySelector('[aria-invalid="true"]') || (fields.length === 1 && fields[0]);
          if (field) { field.setAttribute('aria-invalid', 'true'); field.setAttribute('aria-describedby', 'bh-modal-error'); field.focus(); } else submit.focus();
        }
      });
      if (o.onOpen) o.onOpen(d);
      (d.querySelector('[autofocus]') || (o.danger ? d.querySelector('[data-cancel]') : d.querySelector('input, select, textarea')) || submit).focus();
    }

    // while it is working the dialog stays: its answer belongs to the person
    // keydown as well: Chromium closes on a repeated Esc although "cancel" was prevented
    let typed = false;
    d.addEventListener('input', () => { typed = true; });
    d.addEventListener('click', (e) => { if (e.target.closest('.bhs__opt')) typed = true; });
    /** Esc never throws away what was entered; leaving on purpose is "Abbrechen". */
    const keep = () => {
      if (!typed || first.escape === 'close') return false;
      const err = d.querySelector('.bh-modal-error'); err.hidden = false; err.textContent = 'Noch nicht gespeichert. Zum Verwerfen auf „Abbrechen“ klicken.';
      return true;
    };
    const held = () => !!d.querySelector('form[aria-busy]') || (first.onEscape ? !!first.onEscape() : keep());
    const onKey = (e) => { if (e.key === 'Escape' && [...document.querySelectorAll('dialog[open]')].pop() === d && !d.querySelector('[aria-expanded="true"]:not([data-info])') && held()) { e.preventDefault(); e.stopPropagation(); } };
    document.addEventListener('keydown', onKey, true);
    d.addEventListener('close', () => document.removeEventListener('keydown', onKey, true));
    d.addEventListener('cancel', (e) => { if (held()) e.preventDefault(); });
    const back = () => { if (!held()) close(); };
    stack.push(back);
    document.body.appendChild(d); draw(first); d.showModal();
    const f = d.querySelector('[autofocus]'); if (f && f.select) f.select();
    return { close };
  }

  /** The way back of the browser means the topmost dialog, like Esc; false when none is open. */
  const back = () => { const top = stack.at(-1); if (top) top(); return !!top; };
  return { open, back };
})();
