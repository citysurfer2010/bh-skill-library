'use strict';
/** Shared by the tests of mails handed to the DMS: the calls of Zottel and the faked model (answers by the marker „Text von <id>“). */
const crypto = require('crypto');
const fx = require('./dms-fixture');
const extract = require('../lib/extract');
const queue = require('../lib/drop-queue');
const { wholeKey } = require('../lib/mail-fields');
queue.retry.ms = 20;
const { json } = fx;

const ME = 'admin@beispiel.de';
const HEAD = { 'content-type': 'application/json', 'x-act-as-secret': 'k'.repeat(40), 'x-act-as-email': ME, 'x-act-as-role': 'admin' };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);
const link = (id) => `https://mail.google.com/mail/?authuser=erika%40beispiel.de#all/${id}`;
const mail = (id, over = {}) => ({ subject: 'Betreff', from: 'Muster Verwaltung <info@beispiel.de>', url: link(id), ...over });
const post = async (b, wait = true) => { const r = await fetch(`${fx.t.base}/api/external/documents`, { method: 'POST', headers: HEAD, body: JSON.stringify(b) }); const out = await r.json(); if (wait) await queue.settled(ME); return { http: r.status, ...out }; };
const whole = (id, bytes, over = {}) => ({ file: { name: 'mail.pdf', mime: 'application/pdf', base64: bytes.toString('base64') }, source_ref: `gmail:${id}:${wholeKey(id)}`, mail: mail(id, { whole: true, ...over }) });
const attach = (id, bytes, over = {}, mime = 'application/pdf') => ({ file: { name: 'anhang.pdf', mime, base64: bytes.toString('base64') }, source_ref: `gmail:${id}:${sha(bytes)}`, mail: mail(id, over) });
const pdf = (id) => Buffer.from(`%PDF-1.4 ${id}`);
const ofMail = async (id, headers = HEAD) => (await fetch(`${fx.t.base}/api/external/documents/mail/${id}`, { headers })).json();
const doc = (n) => json(`/api/documents/${n}`);
const prompts = [];
const answers = (id, a) => { fx.ANSWERS[id] = { category: 'sonstiges_main', doc_type: 'invoice', subject: 'Etwas', sender: 'Absender Beispiel', date: '2026-12-01', ...a }; };
extract.setChat(async ({ messages }) => { const id = /Text von (\w+)/.exec(messages[1].content)[1]; prompts.push(messages[1].content); if (fx.chatDelay) await new Promise((r) => setTimeout(r, fx.chatDelay)); if (fx.chatFail.has(id)) throw new Error('Modell nicht erreichbar'); return JSON.stringify(fx.ANSWERS[id]); });

module.exports = { ME, HEAD, sha, mail, post, whole, attach, pdf, ofMail, doc, prompts, answers };
