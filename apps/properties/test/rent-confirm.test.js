'use strict';
/** The confirmation holds for exactly the mailed content: any change in it asks again. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./rent-fixture');
const { fx, tenancy, switchOn, clock, me, CONTACTS } = x;

const runner = require('../lib/rent-run');
const overview = require('../lib/rent-overview');
const r = require('../lib/records');

before(x.setup);
after(x.teardown);
beforeEach(x.reset);

const change = (object, number, body) => r.update(object, number, { ...body, version: r.get(object, number).version }, me);
const termOf = (agreement) => r.list('term', { agreement }).items.find((t) => t.reason === 'step' && t.kind === 'cold_rent');
const item = async (agreement) => (await overview.list(me)).items.find((i) => i.agreement === agreement);
const result = async (number) => { clock.set('2026-12-05T10:00:00Z'); return (await runner.tick()).results[`${number}:2027-01-01`]; };

const CHANGES = {
  amount: (a) => change('term', termOf(a).number, { amount_cents: 76000 }),
  split: (a) => {
    const of = (kind) => r.list('term', { agreement: a }).items.find((t) => t.kind === kind);
    change('term', of('service_advance').number, { amount_cents: 16000 });
    change('term', of('heating_advance').number, { amount_cents: 4000 });
  },
  name: () => { CONTACTS.C000001.last_name = 'Neumann'; },
  iban: (a) => {
    const bank = x.make('bank_account', { label: `Anderes ${a}`, holder: 'Vera Vermieterin', iban: 'DE02120300000000202051', kind: 'current', valid_from: '2024-01-01' });
    change('account_assignment', r.list('account_assignment', { agreement: a }).items[0].number, { bank_account: bank });
  },
  recipient: () => { CONTACTS.C000001.email = 'fremd@beispiel.de'; },
  owner: (a) => x.make('property_role', { unit: unitOf(a), role: 'owner', contact_ref: 'C000002', contact_label: 'Otto Eigentümer' }),
  address: () => change('building', r.list('building', {}).items[0].number, { house_no: '5' }),
};
const unitOf = (a) => r.list('agreement_unit', { agreement: a }).items[0].unit;

for (const [what, apply] of Object.entries(CHANGES)) {
  test(`${what} changed after the confirmation: not sent, asked again`, async () => {
    const a = tenancy();
    switchOn();
    await x.confirmAll();
    const before_ = (await item(a)).confirm;
    assert.equal(before_, null);
    const contact = { ...CONTACTS.C000001 };
    try {
      await apply(a);
      assert.equal(await result(a), 'confirm');
      assert.equal(fx.sent.length, 0);
      assert.ok((await item(a)).confirm);
    } finally {
      Object.assign(CONTACTS.C000001, contact);
      if (what === 'address') change('building', r.list('building', {}).items[0].number, { house_no: '3a' });
    }
  });
}

test('text and fingerprint come in the same answer, in the list and in the preview; tools get no text', async () => {
  const a = tenancy();
  const { fingerprintOf } = require('../lib/rent-confirm');
  const markup = require('../lib/mail-markup');
  const preview = await overview.preview({ key: `${a}:2027-01-01` }, me);
  const listed = await item(a);
  const expected = fingerprintOf({ subject: preview.subject, body: preview.body, recipients: [{ email: 'erika.m@beispiel.de' }] });
  assert.deepEqual([preview.confirm, listed.confirm], [expected, expected]);
  assert.deepEqual([listed.mail.subject, listed.mail.html, listed.mail.to], [preview.subject, markup.toHtml(preview.body), preview.to]);
  assert.match(listed.mail.html, /DE89 3704 0044 0532 0130 00/);
  assert.equal((await overview.list({ ...me, via: 'api' })).items[0].mail, null);
  await overview.confirm({ items: [{ key: listed.key, fingerprint: listed.confirm }] }, me);
  assert.deepEqual([(await item(a)).mail, (await overview.preview({ key: listed.key }, me)).confirm], [null, null]);
});
