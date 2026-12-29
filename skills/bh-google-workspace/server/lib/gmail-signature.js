'use strict';
/**
 * The account's own Gmail signature under every mail sent through the API (Gmail adds it only in its own web app).
 * A signature the model typed itself is cut off first, so there is never a second one (Matti 08.12.2026).
 */
const { gapiJSON } = require('./gapi.js');

const SEND_AS = 'https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs';

/** HTML of the default sender's signature, '' if none or not readable. */
async function fetchSignature() {
  try {
    const r = await gapiJSON('GET', SEND_AS);
    if (r.status !== 200) return '';
    const list = r.data?.sendAs || [];
    return String((list.find((s) => s.isDefault) || list.find((s) => s.isPrimary) || {}).signature || '').trim();
  } catch { return ''; }
}

const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
function htmlToText(html) {
  return decode(String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(p|div|li|tr|h\d)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim();
}
const flat = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Cuts a signature block ("-- " line and everything below) the writer added by hand. */
function stripOwn(body, html) {
  const b = String(body || '');
  if (!html) return b.replace(/\n-- ?\n[\s\S]*$/, '').replace(/\s+$/, '');
  return b.replace(/<p>\s*--\s?<br\s*\/?>[\s\S]*$/i, '').replace(/(<br\s*\/?>\s*)+--\s?<br\s*\/?>[\s\S]*$/i, '').replace(/\s+$/, '');
}

/** Body with the signature below it; unchanged if it already carries this signature. */
function withSignature(body, html, sig) {
  if (!sig) return body;
  const text = htmlToText(sig);
  if (text && flat(htmlToText(html ? body : String(body).replace(/\n/g, '<br>'))).includes(flat(text))) return body;
  const own = stripOwn(body, html);
  // many signatures bring their own "--" line: then no second one above it
  const dashed = /^--\s*(\n|$)/.test(text);
  return html ? `${own}<br><br>${dashed ? '' : '<span class="gmail_signature_prefix">-- </span><br>'}<div dir="ltr" class="gmail_signature" data-smartmail="gmail_signature">${sig}</div>` : `${own}\n\n${dashed ? '' : '-- \n'}${text}`;
}

async function sign(body, html, on = true) {
  if (on === false) return body;
  return withSignature(body, html, await fetchSignature());
}

const SIGNATURE_PARAM = { type: 'boolean', description: 'Append the Gmail signature of the account (default true). Never write a signature or contact block into body yourself.' };

module.exports = { fetchSignature, htmlToText, stripOwn, withSignature, sign, SIGNATURE_PARAM };
