'use strict';
/** Why a sent adjustment must not take effect as it stands: the tenancy ends before, or the tenant gave notice (§ 561 BGB). Reads only. */
const { date } = require('./format');
const { consentEnd } = require('./adjust-calendar');

/** § 561 BGB: only increases to the comparable rent and after modernisation open a special notice. */
const SPECIAL = ['comparable', 'modernization'];

/** → { code: 'ended' | 'termination', message } | null */
function holdOf(row, agreement, effective) {
  if (agreement.end_on && effective > agreement.end_on) {
    return { code: 'ended', message: `Die Änderung würde erst nach dem Mietende am ${date(agreement.end_on)} wirken: sie tritt nicht ein. Bitte verwerfen.` };
  }
  if (row.termination_answer === 'special') return { code: 'termination', message: 'Sonderkündigung (§ 561 BGB): die Erhöhung tritt nicht ein. Das Soll ist gebucht: bitte im Mieterkonto und an den Vertragspositionen berichtigen.' };
  if (!SPECIAL.includes(row.type) || !agreement.terminated_on || agreement.terminated_by === 'landlord' || row.termination_answer === 'other') return null;
  return { code: 'termination', message: `Der Mieter hat am ${date(agreement.terminated_on)} gekündigt. War es die Sonderkündigung wegen dieser Erhöhung (§ 561 Abs. 1 BGB)? Dann tritt sie nicht ein. Bitte beantworten.` };
}

/** A notice of the tenant within the period of § 561 BGB that was recorded only after the increase took effect → message | null */
function lateOf(row, agreement) {
  const on = agreement.terminated_on;
  if (row.status !== 'effective' || !SPECIAL.includes(row.type) || !on || agreement.terminated_by === 'landlord' || !row.received_on) return null;
  if (row.termination_answer === 'other' || on < row.received_on || on > consentEnd(row.received_on)) return null;
  return `Kündigung vor Fristende: Sonderkündigung prüfen, Soll berichtigen. Gekündigt am ${date(on)}, Frist bis ${date(consentEnd(row.received_on))} (§ 561 BGB).`;
}

module.exports = { holdOf, lateOf, SPECIAL };
