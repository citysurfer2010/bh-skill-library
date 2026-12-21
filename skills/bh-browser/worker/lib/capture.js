'use strict';
/**
 * Catches what a click loads before the browser gets it. Only content that really is a PDF or picture counts, as bytes
 * or as base64 inside JSON or text; everything else goes to the page unchanged. Requests are streamed by us with a
 * size limit, redirects are followed here. What came in is noted without contents, for the error message.
 */
const guard = require('./guard');
const testmode = require('./testmode');
const { send, cookieHeader, TIMEOUT_MS } = require('./fetch-file');
const { sniff } = require('./file-type');
const { Fail } = require('./errors');

const MAX_HOPS = 6;
const MAX_NOTES = 6;
const mime = (head) => { const t = String(head['content-type'] || '').split(';')[0].trim().toLowerCase(); return /^[\w.+-]+\/[\w.+-]+$/.test(t) ? t : '?'; };
const attached = (head) => /^\s*attachment/i.test(head['content-disposition'] || '');
const mayBeFile = (head) => attached(head) || /^(application\/(pdf|octet-stream)|image\/)/.test(mime(head));

/** base64 or data: strings inside a JSON or text answer. */
function strings(text) {
  let json; try { json = JSON.parse(text); } catch { return [text]; }
  const out = [];
  const walk = (v, depth) => {
    if (out.length > 500 || depth > 6) return;
    if (typeof v === 'string') { if (v.length >= 16) out.push(v); } else if (v && typeof v === 'object') Object.values(v).forEach((x) => walk(x, depth + 1));
  };
  walk(json, 0);
  return out;
}
const BASE64 = /^\s*(?:data:[^,]{0,120};base64,)?([A-Za-z0-9+/_\-\s]{16,}={0,2})\s*$/;

/** Keeps the cookies a redirect hop sets: the browser never sees that answer. */
async function keepCookies(context, url, head) {
  for (const line of [].concat(head['set-cookie'] || [])) {
    const [pair, ...attrs] = line.split(';').map((s) => s.trim());
    const at = pair.indexOf('=');
    const attr = Object.fromEntries(attrs.map((a) => { const [k, ...v] = a.split('='); return [k.toLowerCase(), v.join('=')]; }));
    const domain = (attr.domain || '').replace(/^\./, '').toLowerCase();
    const own = !domain || domain === url.hostname || (domain.includes('.') && url.hostname.endsWith(`.${domain}`));
    if (at > 0 && own) await context.addCookies([{ name: pair.slice(0, at), value: pair.slice(at + 1), domain: domain ? `.${domain}` : url.hostname, path: attr.path || '/', secure: 'secure' in attr, httpOnly: 'httponly' in attr }]).catch(() => {});
  }
}

/** @param {{max:number, pageMax:number, image:boolean}} options image: the button names a picture */
function catcher({ max, pageMax, image }) {
  let done;
  const result = new Promise((resolve) => { done = resolve; });
  const notes = []; let more = 0;
  const note = (method, status, type, size, url) => {
    let host = '?'; try { host = new URL(url).hostname; } catch { /* stays unknown */ }
    if (notes.length < MAX_NOTES) notes.push(`${method} ${status} ${type} ${size} B ${host}`); else more += 1;
  };
  const wants = (req) => !['image', 'stylesheet', 'font', 'script', 'media'].includes(req.resourceType()) && /^https?:/.test(req.url());
  const limit = (status, head) => (mayBeFile(head) ? max : Math.max(pageMax, Math.ceil(max * 1.4) + 65536));

  /** → { body } | { tooLarge } | null */
  function fileIn(req, { status, headers, body }) {
    if (status !== 200 || !body?.length) return null;
    const counts = (kind) => kind && (kind.mimeType === 'application/pdf' || image || req.isNavigationRequest() || attached(headers));
    const file = (buf) => (buf.length > max ? { tooLarge: true } : { body: buf });
    if (counts(sniff(body))) return file(body);
    if (!/json|^text\/plain/.test(mime(headers))) return null;
    for (const s of strings(body.toString('utf8'))) {
      const m = BASE64.exec(s);
      const kind = m && sniff(Buffer.from(m[1].slice(0, 64), 'base64'));
      // Inside an answer a picture is usually a thumbnail: only a wanted one counts.
      if (kind && (kind.mimeType === 'application/pdf' || image)) return file(Buffer.from(m[1], 'base64'));
    }
    return null;
  }

  async function request(h, url, method, headers, data) {
    const got = await send(url, { method, headers: { ...headers, 'accept-encoding': 'identity', ...(await cookieHeader(h.context, url.href)) }, data, limit, signal: AbortSignal.timeout(TIMEOUT_MS) });
    note(method, got.status, mime(got.headers), got.body?.length || 0, url.href);
    return got;
  }

  /** The request guard of the login sees every step of a redirect chain, not only the first. */
  const passes = (h, req, url, method, data, headers) => !h.net || h.net.allow({ url: () => url.href, method: () => method, postDataBuffer: () => data, headers: () => headers, resourceType: () => req.resourceType(), isNavigationRequest: () => req.isNavigationRequest(), frame: () => req.frame() });

  async function take(route, h) {
    const req = route.request();
    try {
      let url = new URL(req.url()); let method = req.method(); let data = req.postDataBuffer();
      const headers = req.headers();
      let got = await request(h, url, method, headers, data);
      h.net?.allowStatus(req, got.status);
      let hops = 0;
      while (!got.body) { // a redirect
        if (++hops > MAX_HOPS) return route.abort('failed');
        const next = new URL(got.headers.location, url);
        if (!(await guard.check(next.href)).ok || (next.protocol !== 'https:' && !testmode.loopback(next))) return route.abort('blockedbyclient');
        await keepCookies(h.context, url, got.headers);
        if (got.status !== 307 && got.status !== 308 && method !== 'HEAD') { method = 'GET'; data = null; delete headers['content-type']; delete headers['content-length']; }
        if (next.origin !== url.origin) delete headers.authorization;
        url = next;
        if (!passes(h, req, url, method, data, headers)) return route.abort('blockedbyclient');
        got = await request(h, url, method, headers, data);
      }
      const file = fileIn(req, got);
      if (file) { done({ ...file, disposition: got.headers['content-disposition'], url: url.href }); return route.abort('aborted'); }
      // The page sees the answer under the first address: what another origin sent it may only read if that allows it.
      const moved = hops && url.origin !== new URL(req.url()).origin;
      // A page reached over redirects has to be loaded under its own address.
      if (hops && req.isNavigationRequest() && method === 'GET') {
        await keepCookies(h.context, url, got.headers);
        const to = url.href.replace(/&/g, '&amp;').replace(/"/g, '%22');
        return route.fulfill({ status: 200, contentType: 'text/html', body: `<meta http-equiv="refresh" content="0;url=${to}">` });
      }
      if (moved && !got.headers['access-control-allow-origin']) return route.abort('failed');
      const head = { ...got.headers };
      for (const k of ['content-length', 'transfer-encoding', 'connection', 'keep-alive']) delete head[k];
      if (Array.isArray(head['set-cookie'])) head['set-cookie'] = head['set-cookie'].join('\n');
      return route.fulfill({ status: got.status, headers: head, body: got.body });
    } catch (e) {
      if (e instanceof Fail) done({ error: e });
      return route.abort('failed');
    }
  }

  const capture = {
    wants, take, result, pages: [], downloads: [], seen: { blob: false, dialog: false, download: false },
    blocked: (req) => note(req.method(), 'gesperrt', '?', 0, req.url()),
    /** What came after the click, without any content. */
    summary() {
      const yes = (v) => (v ? 'ja' : 'nein');
      const list = notes.length ? `${notes.join('; ')}${more ? `; +${more} weitere` : ''}` : 'keine Antwort';
      return `${list}. Blob: ${yes(this.seen.blob)}, neuer Tab: ${yes(this.pages.length)}, Dialog: ${yes(this.seen.dialog)}, Download: ${yes(this.seen.download)}.`;
    },
  };
  return capture;
}

module.exports = { catcher };
