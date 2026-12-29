'use strict';
/** Lines and words of a PDF with their positions, per page, from pdftotext (poppler-utils, part of the gateway image). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const plain = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const box = (tag) => Object.fromEntries([['x0', 'xMin'], ['y0', 'yMin'], ['x1', 'xMax'], ['y1', 'yMax']].map(([k, n]) => [k, Number(tag.match(new RegExp(`${n}="([\\d.-]+)"`))?.[1])]));

/** → [{ width, height, lines: [{ x0, y0, x1, y1, words: [{ x0, y0, x1, y1, t }] }] }]; y counts from the top. */
function parseBbox(html) {
  return [...html.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)].map(([, width, height, inner]) => ({
    width: Number(width), height: Number(height),
    lines: [...inner.matchAll(/<line ([^>]*)>([\s\S]*?)<\/line>/g)].map(([, tag, words]) => ({
      ...box(tag), words: [...words.matchAll(/<word ([^>]*)>([^<]*)<\/word>/g)].map(([, w, t]) => ({ ...box(w), t: plain(t) })),
    })).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0),
  }));
}

async function pdfText(bytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dochub-'));
  try {
    const file = path.join(dir, 'in.pdf');
    fs.writeFileSync(file, bytes, { mode: 0o600 });
    const out = await new Promise((resolve, reject) => execFile('pdftotext', ['-bbox-layout', '-enc', 'UTF-8', file, '-'],
      { maxBuffer: 32 * 1024 * 1024, timeout: 60_000 }, (e, stdout) => (e ? reject(new Error('Der PDF-Text ließ sich nicht lesen')) : resolve(stdout))));
    return parseBbox(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const textOf = (pages) => pages.map((p) => p.lines.map((l) => l.words.map((w) => w.t).join(' ')).join('\n')).join('\n');

module.exports = { pdfText, parseBbox, textOf };
