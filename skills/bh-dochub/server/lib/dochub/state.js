'use strict';
/**
 * What the status values of DocHub mean. The state of a document comes only from its current signature request; a value
 * that is not listed here is "unknown", and nothing that reaches other people runs on it.
 */
const REQUEST = { IN_PROGRESS: 'waiting', PREPARING: 'preparing', FINALIZED: 'done', REJECTED: 'rejected', VOIDED: 'voided', EXPIRED: 'expired' };
/** Signer values with which a person can still sign, so a reminder makes sense. */
const CAN_SIGN = new Set(['WAITING', 'UNOPENED', 'OPENED', 'MODIFIED', 'EMAIL_READ']);
const LABEL = {
  waiting: 'wartet', preparing: 'in Vorbereitung', done: 'fertig', rejected: 'abgelehnt', expired: 'abgelaufen',
  voided: 'zurückgezogen', unknown: 'unbekannt', draft: 'vorbereitet, nicht gesendet',
};

const stateOfRequest = (status) => REQUEST[status] || 'unknown';

module.exports = { CAN_SIGN, LABEL, stateOfRequest };
