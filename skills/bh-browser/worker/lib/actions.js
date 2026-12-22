'use strict';
/** What can be done on one open page: read it, fill it, click, upload, screenshot and the one step that submits. */
const guard = require('./guard');
const { Fail } = require('./errors');
const { collect, describe, radios } = require('./page-model');
const { classify } = require('./classify');
const { detect } = require('./blockers');
const signedIn = require('./signed-in');
const bankRules = require('./bank');

const MAX_UPLOAD = 10 * 1024 * 1024;
const MIME = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', txt: 'text/plain', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
const sel = (ref) => `[data-zref="${String(ref).replace(/[^a-z0-9]/gi, '')}"]`;
const norm = (s) => String(s ?? '').trim().toLowerCase();

async function settle(page) {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
}

/** The page as the caller needs it: text, fields with refs, buttons with what they do, and a blocker if any. */
const textLimit = (h) => (h.bank ? 15_000 : 3000);
async function snapshot(h, maxText = textLimit(h), offset = 0) {
  let raw;
  for (let i = 0; i < 3 && !raw; i++) {
    try { raw = await h.page.evaluate(collect, { maxText, offset, links: !!h.signedIn, hidden: h.secrets ? h.secrets.flatMap(signedIn.forms) : [] }); } catch (e) { if (i === 2) throw new Fail('state', `Die Seite ließ sich nicht lesen: ${String(e.message).split('\n')[0]}`); await settle(h.page); }
  }
  const { signals, buttons, ...page } = raw;
  const blocker = detect(signals);
  return { ...page, buttons: buttons.map((b) => ({ ref: b.ref, text: b.text, kind: classify(b) })), ...(blocker ? { blocker } : {}) };
}
async function refuseIfBlocked(h) {
  const { blocker } = await snapshot(h, 0);
  if (blocker) throw new Fail('handoff', blocker.message);
}

async function open(h, url) {
  if (h.bank && bankRules.lockedAddress(url)) throw new Fail('input', 'Diese Adresse ist in der Bank-Sitzung (nur ansehen) gesperrt.');
  const ok = await guard.check(url);
  if (!ok.ok) throw new Fail('input', ok.error);
  // A failed earlier navigation may still be settling into an error page: start from a blank page, and once more
  // if the browser reports that such a late error page interrupted this navigation.
  if (h.page.url() !== 'about:blank') await h.page.goto('about:blank').catch(() => {});
  for (let attempt = 1; ; attempt++) {
    try { await h.page.goto(ok.url, { waitUntil: 'domcontentloaded' }); break; } catch (e) {
      const m = String(e.message);
      if (attempt === 1 && /interrupted by another navigation/.test(m)) { await new Promise((r) => setTimeout(r, 300)); continue; }
      await h.page.goto('about:blank').catch(() => {});
      if (/BLOCKED_BY_CLIENT|UNSAFE_PORT/.test(m)) throw new Fail('input', 'Diese Seite leitet auf eine nicht erlaubte Adresse weiter.');
      if (/ERR_ABORTED|Download is starting/.test(m)) throw new Fail('input', 'Die Adresse liefert eine Datei zum Herunterladen. Downloads sind aus.');
      throw new Fail('state', `Die Seite ließ sich nicht öffnen: ${m.split('\n')[0].replace(/^page\.goto: /, '').slice(0, 200)}`);
    }
  }
  await settle(h.page);
  const now = await guard.check(h.page.url());
  if (!now.ok && h.page.url() !== 'about:blank') { await h.page.goto('about:blank').catch(() => {}); throw new Fail('input', now.error); }
  return snapshot(h);
}

/** offset: where in the page text to go on reading (textLength says how long it is). */
function read(h, { offset = 0 } = {}) {
  if (!Number.isInteger(offset) || offset < 0) throw new Fail('input', 'offset: eine ganze Zahl ab 0.');
  return snapshot(h, textLimit(h), offset);
}

async function screenshot(h) {
  await signedIn.refuseSecretScreen(h);
  const height = await h.page.evaluate(() => Math.min(Math.max(document.documentElement.scrollHeight, 400), 2400)).catch(() => 900);
  const buf = await h.page.screenshot({ type: 'png', fullPage: true, animations: 'disabled', clip: { x: 0, y: 0, width: 1280, height } });
  return { mime: 'image/png', base64: buf.toString('base64'), url: h.page.url(), title: await h.page.title().catch(() => '') };
}

async function press(loc) { try { await loc.click({ timeout: 3000 }); } catch { await loc.evaluate((el) => el.click()); } }

function isoDate(value, type) {
  const v = String(value).trim();
  const m = v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ T](\d{1,2}):(\d{2}))?$/);
  if (type === 'date') { if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v; if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; throw new Fail('input', `Datum „${v}“ bitte als TT.MM.JJJJ angeben.`); }
  if (type === 'datetime-local') { if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return v; if (m && m[4]) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4].padStart(2, '0')}:${m[5]}`; throw new Fail('input', `Datum mit Uhrzeit „${v}“ bitte als TT.MM.JJJJ HH:MM angeben.`); }
  if (type === 'month') { const mm = v.match(/^(\d{1,2})\.(\d{4})$/); if (/^\d{4}-\d{2}$/.test(v)) return v; if (mm) return `${mm[2]}-${mm[1].padStart(2, '0')}`; throw new Fail('input', `Monat „${v}“ bitte als MM.JJJJ angeben.`); }
  return v;
}
const truthy = (v) => v === true || /^(true|ja|an|x|1|yes|on|ein|angehakt)$/i.test(String(v).trim());

/** Fills one field. Returns what the page shows afterwards. */
async function fillOne(h, ref, value) {
  const page = h.page; const d = await page.evaluate(describe, ref);
  if (!d) throw new Fail('ref', 'Das Feld gibt es auf dieser Seite nicht mehr. Seite neu lesen.');
  if (d.disabled) throw new Fail('input', 'Das Feld ist gesperrt.');
  if (d.type === 'password') throw new Fail('input', 'Passwörter gibt der Browser nie ein.');
  if (d.type === 'file') throw new Fail('input', 'Dateien gehen nur mit browser_upload.');
  if (['submit', 'button', 'image', 'reset'].includes(d.type) || d.tag === 'button') throw new Fail('input', 'Das ist ein Knopf, kein Feld.');
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : value;
  if (typeof text === 'string' && text.length > 5000) throw new Fail('input', 'Der Wert ist zu lang.');
  const loc = page.locator(sel(ref));
  if (d.tag === 'select') {
    const want = [].concat(Array.isArray(value) ? value : String(value).split(/\s*;\s*/)).map(norm);
    const options = await loc.evaluate((el) => [...el.options].map((o) => ({ value: o.value, label: o.textContent.replace(/\s+/g, ' ').trim() })));
    const picked = want.map((w) => options.find((o) => norm(o.value) === w) || options.find((o) => norm(o.label) === w) || options.find((o) => w && norm(o.label).includes(w)));
    if (!picked.length || picked.some((p) => !p)) throw new Fail('input', `Diese Auswahl gibt es nicht. Möglich: ${options.slice(0, 12).map((o) => o.label || o.value).join(' | ')}`);
    await loc.selectOption((d.multiple ? picked : picked.slice(0, 1)).map((p) => ({ value: p.value })));
    return loc.evaluate((el) => [...el.selectedOptions].map((o) => o.textContent.replace(/\s+/g, ' ').trim()).join('; '));
  }
  if (d.type === 'checkbox') {
    if ((await loc.isChecked()) !== truthy(value)) await press(loc);
    return String(await loc.isChecked());
  }
  if (d.type === 'radio') {
    const all = await page.evaluate(radios, ref); const w = norm(value);
    const hit = all.find((r) => norm(r.label) === w || norm(r.value) === w) || all.find((r) => w && norm(r.label).includes(w));
    if (!hit) throw new Fail('input', `Diese Auswahl gibt es nicht. Möglich: ${all.map((r) => r.label || r.value).join(' | ')}`);
    await press(page.locator(sel(hit.ref)));
    return hit.label || hit.value;
  }
  await loc.fill(isoDate(text, d.type), { timeout: 5000 });
  await loc.evaluate((el) => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  return loc.inputValue();
}

/** Each field is {ref|label, value}; the label is a part of the label text and must match one field. */
async function fill(h, fields) {
  if (!Array.isArray(fields) || !fields.length) throw new Fail('input', 'fields fehlt: eine Liste aus {ref, value}.');
  await refuseIfBlocked(h);
  const model = fields.some((f) => !f?.ref) ? await snapshot(h, 0) : null;
  const results = [];
  for (const f of fields.slice(0, 60)) {
    let ref = f?.ref ? String(f.ref) : null; const name = f?.label ? String(f.label) : null;
    try {
      if (!ref) {
        const hits = (model?.fields || []).filter((x) => name && norm(x.label).includes(norm(name)));
        const exact = hits.filter((x) => norm(x.label) === norm(name));
        const one = exact.length === 1 ? exact : hits;
        if (one.length !== 1) throw new Fail('input', one.length ? `„${name}“ passt auf mehrere Felder.` : `Kein Feld mit „${name}“ gefunden.`);
        ref = one[0].ref;
      }
      if (f.value === undefined || f.value === null) throw new Fail('input', 'value fehlt.');
      const shown = await fillOne(h, ref, f.value);
      results.push({ ref, ...(name ? { label: name } : {}), ok: true, value: shown });
    } catch (e) { results.push({ ref: ref || undefined, ...(name ? { label: name } : {}), ok: false, error: e.message.split('\n')[0] }); }
  }
  return { results, ok: results.every((r) => r.ok) };
}

async function pressable(h, { ref, text }, allowSubmit) {
  let r = ref ? String(ref) : null;
  if (!r) {
    const { buttons } = await snapshot(h, 0);
    const hits = buttons.filter((b) => text && norm(b.text).includes(norm(text)));
    const exact = hits.filter((b) => norm(b.text) === norm(text));
    const one = exact.length === 1 ? exact : hits;
    if (one.length !== 1) throw new Fail('input', one.length ? `„${text}“ passt auf mehrere Knöpfe.` : `Kein Knopf mit „${text}“ gefunden.`);
    r = one[0].ref;
  }
  const d = await h.page.evaluate(describe, r);
  if (!d) throw new Fail('ref', 'Das Element gibt es auf dieser Seite nicht mehr. Seite neu lesen.');
  // The words that change something in any portal are locked at a bank as well.
  if (h.bank && (!bankRules.mayPress(d) || signedIn.changes(d))) throw new Fail('submit', 'Bank (nur ansehen): nur Ansehen, Aufklappen und Navigieren, dieser Knopf bleibt gesperrt.');
  if (h.signedIn && !h.bank && !signedIn.mayPress(d)) throw new Fail('submit', 'Im angemeldeten Portal nur Links und Knöpfe zum Ansehen und Weitergehen, dieser bleibt gesperrt.');
  if (!allowSubmit && classify(d) === 'submit') throw new Fail('submit', `Der Knopf „${[d.text, d.value].find((s) => s && s.length <= 200) || r}“ schickt etwas ab, bestellt oder bindet. Das geht nur mit browser_submit nach ausdrücklicher Freigabe des Nutzers.`);
  return r;
}

/** Navigation such as "Weiter". Anything that sends, orders or pays is refused here. */
async function click(h, target) {
  await refuseIfBlocked(h);
  const r = await pressable(h, target || {}, false);
  // In a signed-in session exactly this element gets the click, never a control that lies in its middle.
  if (h.signedIn) await h.page.locator(sel(r)).evaluate((el) => el.click()); else await press(h.page.locator(sel(r)));
  await settle(h.page);
  return snapshot(h);
}

const sameUrl = (a, b) => String(a).split('#')[0] === String(b).split('#')[0];
/** The one step that sends. Only for callers that have the explicit approval of the person. */
async function submit(h, { ref, expectUrl }) {
  if (!ref) throw new Fail('input', 'ref fehlt.');
  await refuseIfBlocked(h);
  if (expectUrl && !sameUrl(expectUrl, h.page.url())) throw new Fail('state', 'Die Seite hat sich seit der Freigabe geändert. Nichts wurde abgeschickt.');
  const r = await pressable(h, { ref }, true);
  await press(h.page.locator(sel(r)));
  await settle(h.page);
  return { submitted: true, ...(await snapshot(h)) };
}

async function upload(h, { ref, filename, base64 }) {
  await refuseIfBlocked(h);
  const buffer = Buffer.from(String(base64 || ''), 'base64');
  if (!buffer.length) throw new Fail('input', 'Die Datei ist leer.');
  if (buffer.length > MAX_UPLOAD) throw new Fail('input', 'Die Datei ist größer als 10 MB.');
  const d = await h.page.evaluate(describe, String(ref || ''));
  if (!d) throw new Fail('ref', 'Das Feld gibt es auf dieser Seite nicht mehr. Seite neu lesen.');
  if (d.type !== 'file') throw new Fail('input', 'Das ist kein Feld für Dateien.');
  const name = String(filename || 'datei').replace(/[\\/\x00-\x1f]/g, '_').slice(0, 120);
  await h.page.locator(sel(ref)).setInputFiles({ name, mimeType: MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream', buffer });
  return { ok: true, ref: String(ref), filename: name, bytes: buffer.length };
}

module.exports = { open, read, snapshot, screenshot, fill, click, submit, upload, MAX_UPLOAD };
