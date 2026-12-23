'use strict';
/** Shared pieces: German formats, the status badge, the way switches (E-Mail / Post / Einschreiben), saving a way. */
window.DispatchUI = (() => {
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = (cents) => `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0€`;
  const amount = (cents) => (cents == null ? '' : cents < 0 ? `Guthaben ${euro(-cents)}` : cents > 0 ? `Nachzahlung ${euro(cents)}` : euro(0));
  const day = (iso) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  const dayTime = (iso) => (iso ? `${day(iso)}, ${new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr` : '');
  const TONE = { 'Zugestellt': 'ok', 'Versendet': 'ok', 'Fehler': 'bad', 'Teilweise versendet': 'warn' };
  const badge = (status) => `<span class="vs-badge ${TONE[status] ? `is-${TONE[status]}` : ''}">${esc(status)}</span>`;
  const names = (s) => s.recipients.map((r) => r.name).join(', ') || 'Ohne Empfänger';

  /** The switches of one shipment; a way that already went out is fixed. */
  function ways(s) {
    const off = s.status === 'Verworfen' || s.running;
    const one = (way, label, on, disabled, title) => `<button type="button" class="vs-way${on ? ' is-on' : ''}" data-way="${way}" data-number="${esc(s.number)}" aria-pressed="${on}"${disabled || off ? ' disabled' : ''}${title ? ` title="${esc(title)}"` : ''}>${label}</button>`;
    const hasMail = s.recipients.some((r) => r.email);
    return `<div class="vs-ways">${one('email', 'E-Mail', s.email_on && hasMail, !hasMail || s.sent_ways.email, hasMail ? '' : 'Keine E-Mail-Adresse')}${one('post', 'Post', s.post_on, s.sent_ways.post)}${
      one('registered', s.registered === 'einschreiben' ? 'Einschreiben' : 'Einwurf-Einschr.', s.post_on && s.registered !== 'none', !s.post_on || s.sent_ways.post, 'Einschreiben')}</div>`;
  }

  /** A click on a switch → the saved shipment. */
  async function toggle(s, way) {
    const patch = { version: s.version };
    if (way === 'email') patch.email_on = !s.email_on;
    if (way === 'post') { patch.post_on = !s.post_on; if (!s.post_on) patch.registered = (await DispatchApi.settings()).registered; }
    if (way === 'registered') patch.registered = s.registered === 'none' ? ((await DispatchApi.settings()).registered === 'einschreiben' ? 'einschreiben' : 'einwurf') : 'none';
    return DispatchApi.update(s.number, patch);
  }

  const trackLink = (number, url) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Sendung ${esc(number)} verfolgen (neuer Tab)">${esc(number)}</a>`;

  return { trackLink, esc, euro, amount, day, dayTime, badge, names, ways, toggle };
})();
