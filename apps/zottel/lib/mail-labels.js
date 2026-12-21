'use strict';
/**
 * The three Gmail labels, the only thing Zottel ever changes on a mail: "DMS/Ablegen" is the person's order, "DMS/Abgelegt"
 * and "DMS/Zu prüfen" are the answer. The order label goes when everything was handed over, or failed for good.
 */
const gateway = require('./gateway');
const { isGone } = require('./mail-dms');

const ORDER = 'DMS/Ablegen';
const FILED = 'DMS/Abgelegt';
const REVIEW = 'DMS/Zu prüfen';

const set = (email, args) => gateway.callTool(email, 'google_gmail_setLabels', args);
/** Once per user, so that the labels can be picked in Gmail. */
const ensure = (email) => set(email, { messageId: '', add: [ORDER, FILED, REVIEW], remove: [] });

/** Given up, or failed so often that the person should know while Zottel goes on trying. */
const troubled = (row) => (row.code === 'gmail_read' && row.tries >= 3) || (row.parts || []).some((p) => p.status === 'failed' || (p.status === 'todo' && p.tries >= 3));

function wanted(row) {
  if (troubled(row)) return REVIEW;
  return row.state === 'filed' ? FILED : row.state === 'review' ? REVIEW : null;
}

/** Brings the labels of the mail in line with the row; false when Gmail did not take it (tried again later). */
async function apply(email, row) {
  if (row.spam) { if (row.order === 'open' && row.state !== 'todo') row.order = 'removed'; return true; } // nothing is labelled in spam
  const label = wanted(row);
  const handed = row.order === 'open' && (row.parts || []).length > 0 && row.parts.every((p) => p.status !== 'todo');
  if ((!label || label === row.label) && !handed) return true;
  try {
    await set(email, { messageId: row.id, add: label && label !== row.label ? [label] : [], remove: [...(label === FILED ? [REVIEW] : label === REVIEW ? [FILED] : []), ...(handed ? [ORDER] : [])] });
  } catch (e) {
    if (isGone(e)) { row.gone = true; return true; }
    row.labelTries = (row.labelTries || 0) + 1;
    Object.assign(row, { code: 'labels', problem: `Label ließ sich nicht setzen (labels): ${e.message}`.slice(0, 200) });
    return false;
  }
  if (label) row.label = label;
  if (handed) row.order = 'removed';
  delete row.labelTries;
  if (row.code === 'labels') { delete row.code; delete row.problem; }
  return true;
}

/** The chat may only touch these three; anything else goes through google_gmail_modify and its card. → text or null */
function chatProblem(name, args) {
  if (name !== 'google_gmail_setLabels') return null;
  const other = [args?.add, args?.remove].flat().filter((l) => l !== undefined && ![ORDER, FILED, REVIEW].includes(l));
  return other.length ? `Fehler: google_gmail_setLabels ändert nur „${ORDER}“, „${FILED}“ und „${REVIEW}“. Für andere Labels google_gmail_modify nehmen.` : null;
}

module.exports = { ensure, apply, troubled, chatProblem, ORDER, FILED, REVIEW };
