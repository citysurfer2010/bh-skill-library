'use strict';
/** Under a company field: create a new one, its phone and e-mail, and how many cases it has already. */
window.CaseCompany = (() => {
  const esc = (s) => CaseUI.esc(s);
  const input = (name, label, extra = '') => `<div class="bh-field"><label class="bh-label" for="cs-c-${name}">${label}</label><input id="cs-c-${name}" name="${name}" class="bh-input" autocomplete="off" ${extra}></div>`;

  function mount(field, save) {
    const box = document.createElement('div'); box.className = 'cs-company';
    box.innerHTML = '<span class="cs-muted" data-info></span><button type="button" class="bh-btn">Neue Firma anlegen</button>';
    field.appendChild(box);
    const info = box.querySelector('[data-info]'); let shown = null; let ticket = 0;
    box.querySelector('button').addEventListener('click', () => BHModal.open({ title: 'Neue Firma', submitLabel: 'Anlegen',
      body: `${input('name', 'Name', 'required maxlength="160"')}${input('phone', 'Telefon', 'type="tel"')}${input('email', 'E-Mail', 'type="email"')}`,
      onSubmit: async (form) => {
        const f = form.elements;
        const made = await CasesApi.createContact({ name: f.name.value, phone: f.phone.value, email: f.email.value });
        save({ ref: made.ref, label: made.name });
      } }));
    async function show(ref) {
      if (ref === shown) return;
      shown = ref; const mine = ++ticket; info.innerHTML = '';
      if (!ref) return;
      try {
        const c = await CasesApi.contact(ref);
        if (mine !== ticket) return;
        info.innerHTML = [c.phone && `<a href="tel:${esc(c.phone.replace(/[^+\d]/g, ''))}">${esc(c.phone)}</a>`, c.email && `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`,
          c.cases > 1 && esc(`Firma hat schon ${c.cases} Vorgänge`)].filter(Boolean).join(' · ');
      } catch (e) { if (mine === ticket) info.textContent = e.message; }
    }
    return { show };
  }

  return { mount };
})();
