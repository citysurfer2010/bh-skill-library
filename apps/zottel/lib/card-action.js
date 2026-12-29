'use strict';
/** What a confirmed card really does: the person's edits, the gateway call, and what the model learns about it. */
const mailCard = require('./mail-card');
const eventCard = require('./event-card');
const store = require('./store');
const gateway = require('./gateway');
const photoTool = require('./photo-tool');
const letterPost = require('./letter-post');
const browserForm = require('./browser-form');
const attachmentFile = require('./attachment-file');
const dochubCard = require('./dochub-card');

/** Only texts that were on the card can be changed, nothing can be added. */
function editable(card, edits) {
  if (dochubCard.isGated(card.tool)) return null;
  if (mailCard.isComposer(card.tool)) return mailCard.compose(card.args, edits && typeof edits === 'object' ? edits : {}, store.cardFiles(card.id));
  if (mailCard.isDraft(card.tool)) return edits && typeof edits === 'object' ? { ...card.args, compose: mailCard.composeDraft(edits, store.cardFiles(card.id)) } : null;
  // Mail and event cards may have been saved while typing: the model always learns the final version.
  if (letterPost.isPostLetter(card.tool) || browserForm.isSubmitForm(card.tool)) return null;
  if (attachmentFile.isFileAttachment(card.tool)) return attachmentFile.editable(card, edits);
  if (photoTool.isPhotoPdf(card.tool)) return typeof edits?.name === 'string' && edits.name.trim() && photoTool.pdfName(edits.name) !== card.args.name ? { name: photoTool.pdfName(edits.name) } : null;
  if (eventCard.isEvent(card.tool)) return eventCard.compose(card.tool, card.args, edits && typeof edits === 'object' ? edits : {});
  const out = Object.entries(edits && typeof edits === 'object' ? edits : {}).filter(([k, v]) => Object.hasOwn(card.args, k) && typeof card.args[k] === 'string' && typeof v === 'string' && v !== card.args[k] && v.length <= 20_000);
  return out.length ? Object.fromEntries(out) : null;
}

/** A changed draft is written into Gmail first, then sent. */
async function run(email, card, data) {
  if (photoTool.isPhotoPdf(card.tool)) return photoTool.save(email, card, data);
  if (letterPost.isPostLetter(card.tool)) return letterPost.send(email, card, data);
  if (browserForm.isSubmitForm(card.tool)) return browserForm.submit(email, card);
  if (attachmentFile.isFileAttachment(card.tool)) return attachmentFile.save(email, card);
  if (dochubCard.isGated(card.tool)) return gateway.callTool(email, card.tool, dochubCard.callArgs(card.args));
  const { compose, ...args } = card.args;
  if (mailCard.isDraft(card.tool) && compose) {
    const { keep, ...mail } = mailCard.materialize(compose, data);
    await gateway.callTool(email, card.tool.replace(/sendDraft$/, 'updateDraft'), { draftId: args.draftId, ...mail, keepAttachments: keep });
  }
  return gateway.callTool(email, card.tool, mailCard.isComposer(card.tool) ? mailCard.materialize(args, data) : args);
}

/** Mail and event cards hold the full new arguments, other cards only the changed texts. */
const replaces = (tool) => mailCard.isMail(tool) || eventCard.isEvent(tool);

/** The version that counts, appended to the tool result for the model. */
function finalVersion(card, changed) {
  if (card.args.compose && mailCard.isDraft(card.tool)) return `\n\nDer User hat den Entwurf vor dem Senden geändert, gesendet wurde:\n${mailCard.summary(card.args.compose)}`;
  if (changed && mailCard.isComposer(card.tool)) return `\n\nSo hat der User die E-Mail bestätigt, das gilt:\n${mailCard.summary(card.args)}`;
  if (changed && eventCard.isEvent(card.tool)) return `\n\nSo hat der User den Termin bestätigt, das gilt:\n${eventCard.summary(card.tool, card.args)}`;
  if (changed) return `\n\nVom User vor dem Ausführen geändert, das gilt: ${JSON.stringify(changed).slice(0, 4000)}`;
  return '';
}

module.exports = { editable, run, finalVersion, replaces };
