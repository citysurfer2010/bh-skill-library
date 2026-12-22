'use strict';
/** Below each recipient: the contact in the address book with a link, phone and e-mail, and a hint when the address there is another one. */
window.DispatchPeople = (() => {
  const { esc } = DispatchUI;

  function line(c, r) {
    if (!c) return '<p class="vs-muted">Nicht im Adressbuch gefunden.</p>';
    const phone = c.phone ? `<a href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">${esc(c.phone)}</a>` : '';
    const mail = c.email && c.email.toLowerCase() !== String(r.email || '').toLowerCase() ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '';
    return `<div class="vs-linkline"><a href="/contacts/c/${esc(c.number)}">Im Adressbuch öffnen</a>${phone}${mail}</div>
      ${c.moved ? `<p class="vs-bad">Im Adressbuch steht eine andere Anschrift: ${esc(c.address)}</p>` : ''}`;
  }

  async function mount(host, s) {
    if (!s.recipients.length) return;
    const got = await DispatchApi.contacts(s.number).catch((e) => ({ items: [], error: e.message }));
    host.querySelectorAll(`.vs-rec[data-number="${s.number}"][data-version="${s.version}"] [data-contact]`).forEach((el, i) => {
      el.innerHTML = got.error ? `<p class="vs-muted">Adressbuch nicht abrufbar: ${esc(got.error)}</p>` : line(got.items[i], s.recipients[i]);
    });
  }

  return { mount };
})();
