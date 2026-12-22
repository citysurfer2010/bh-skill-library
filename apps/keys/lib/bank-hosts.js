'use strict';
/**
 * Which host names belong to a bank. Deliberately broad and general: a hit only makes the sign-in stricter ("view
 * only" with a release by the owner), so a host that is wrongly taken for a bank loses comfort, never safety.
 */
// Words in the name of German banks and in the address of their online banking.
const NAME = /bank|sparkasse|raiffeisen|sparda|(^|\.)(ksk|spk|sskm)[a-z0-9-]*\./;
// Banks and payment accounts whose domain does not say so.
const DOMAINS = ['dkb.de', 'ing.de', 'ing-diba.de', 'comdirect.de', 'n26.com', 'c24.de', '1822direkt.com', 'gls.de', 'haspa.de', 'naspa.de', 'lbbw.de', 'hypovereinsbank.de',
  'santander.de', 'barclays.de', 'revolut.com', 'bunq.com', 'wise.com', 'qonto.com', 'kontist.com', 'holvi.com', 'vivid.money', 'traderepublic.com', 'scalable.capital', 'flatex.de', 'paypal.com', 'vr.de'];

const isBankHost = (host) => {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  return NAME.test(h) || DOMAINS.some((d) => h === d || h.endsWith(`.${d}`));
};

module.exports = { isBankHost };
