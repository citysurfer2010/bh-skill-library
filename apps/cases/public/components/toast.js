'use strict';
/** One message at a time, read out by screen readers. action: { label, onClick } adds a button, e.g. "Rückgängig". */
window.Toast = {
  show(msg, kind = 'info', action = null) {
    document.querySelectorAll('.toast').forEach((x) => x.remove());
    const el = document.createElement('div');
    el.className = `toast ${kind === 'error' ? 'error' : kind === 'success' ? 'success' : ''}`;
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    document.body.appendChild(el);
    el.append(msg);
    const hide = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); };
    if (action) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'toast-action'; b.textContent = action.label;
      b.addEventListener('click', () => { hide(); action.onClick(); });
      el.append(b);
    }
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(hide, action ? 8000 : 3500);
  },
  error(msg) { this.show(msg, 'error'); },
  success(msg) { this.show(msg, 'success'); },
};
