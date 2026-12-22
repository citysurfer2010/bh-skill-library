'use strict';
/** Who of the recipients stands in the address book (BH Kontakte): by the stored number, else by name, confirmed by e-mail or postcode. */
const apps = require('./apps');

const low = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
const street = (v) => low(v).replace(/str(\.|aße|asse)/g, 'str').replace(/[\s.]/g, '');
const named = (c, name) => [c.name, ...String(c.aliases || '').split(/[;\n]/)].some((n) => low(n) === low(name));

async function contactOf(r, user) {
  if (r.contact) {
    const c = await apps.get('contacts', `/contacts/${encodeURIComponent(r.contact)}`, user).catch(() => null);
    if (c && named(c, r.name)) return c;
  }
  const { contact: c } = await apps.get('contacts', `/contacts/match?name=${encodeURIComponent(r.name)}`, user);
  const sure = c && ((r.email && low(r.email) === low(c.email)) || (r.zip && r.zip === c.zip)); // the same name alone may be somebody else
  return sure ? c : null;
}

/** → { items: [null | { number, name, phone, email, address, moved }], error } in the order of the recipients. moved: the address book has another address. */
async function of(recipients, user) {
  try {
    const items = await Promise.all(recipients.map(async (r) => {
      const c = await contactOf(r, user);
      if (!c) return null;
      const moved = !!(r.street && c.street) && (street(r.street) !== street(c.street) || r.zip !== c.zip);
      return { number: c.number, name: c.name, phone: c.phone || c.mobile || '', email: c.email || '', address: [c.street, `${c.zip || ''} ${c.city || ''}`.trim()].filter(Boolean).join(', '), moved };
    }));
    return { items, error: '' };
  } catch (e) { return { items: [], error: e.message }; }
}

module.exports = { of };
