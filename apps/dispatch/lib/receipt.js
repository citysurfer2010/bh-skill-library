'use strict';
/**
 * Pure rule: the day our letter reached the recipient (Zugang), from the deliveries of a shipment. The one place for it.
 * The earliest day over all ways that went out counts; a day in the future never does.
 */
const { SENT } = require('./rules');
const { berlinDay } = require('./format');

const LETTER_DAYS = 3; // an ordinary letter counts as received this many calendar days after it was sent

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function dayOfWay(d) {
  if (d.channel === 'email') return d.sent_at ? berlinDay(d.sent_at) : '';
  // registered mail: only the reported delivery proves it
  if (d.registered !== 'none') return d.state === 'zugestellt' && d.delivered_at ? berlinDay(d.delivered_at) : '';
  if (d.delivered_at) return berlinDay(d.delivered_at);
  return d.sent_at ? addDays(berlinDay(d.sent_at), LETTER_DAYS) : '';
}

/** → 'YYYY-MM-DD', '' while nothing proves or presumes the receipt. */
const receivedOn = (deliveries, today) => deliveries.filter((d) => SENT.has(d.state)).map(dayOfWay).filter((day) => day && day <= today).sort()[0] || '';

module.exports = { receivedOn, addDays };
