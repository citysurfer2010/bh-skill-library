/**
 * PDF OCR fallback. pdftoppm rasterizes one page to PPM, tesseract reads stdin
 * and returns text. Sequential per page — on timeout/error we know
 * where it got stuck.
 */
'use strict';

const { spawn } = require('child_process');
const { PDFTOPPM, TESSERACT } = require('./config.js');

/**
 * Runs one tool with `input` on stdin and returns its stdout.
 * ⚠ HARD LIMIT FROM THE OS (19.08.2026): the setTimeout below is a NODE timer — if this process dies, the timer dies
 * with it and the child keeps running (16 orphaned Tesseract processes that day, host load 79). `timeout` from
 * coreutils is a separate process and enforces the deadline without us; -k sends SIGKILL afterwards.
 * A child that ends before it read its input (missing program, bad file) makes the write fail with EPIPE; without the
 * stdin handler that error was unhandled and took the whole server down (15.11.2026), now the call just fails.
 */
function run(bin, args, input, seconds, label) {
  return new Promise((resolve, reject) => {
    const child = spawn('timeout', ['-k', '5', String(seconds), bin, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = []; const errOut = [];
    const late = () => Object.assign(new Error(`${label} timeout`), { timeout: true });
    // later than `timeout -k 5`: killing `timeout` first would leave the tool itself running
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(late()); }, (seconds + 7) * 1000);
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => errOut.push(c));
    child.stdin.on('error', () => { /* the exit code below explains the failure */ });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 124 || code === 137 || code === null) reject(late()); // ended by `timeout`
      else if (code === 127) reject(new Error(`${label}: ${bin} ist nicht installiert`));
      else if (code !== 0) reject(new Error(`${label} exit ${code}: ${Buffer.concat(errOut).toString('utf8').substring(0, 200)}`));
      else resolve(Buffer.concat(out));
    });
    child.stdin.end(input);
  });
}

/**
 * The server has one CPU: a page tesseract does not finish in time is tried once more at a lower resolution. Both attempts together
 * (12 + 40 + 8 + 25 = 85 s) stay below the time of one gateway call (apps give up after 110 s).
 */
const ATTEMPTS = [{ dpi: 200, render: 12, read: 40 }, { dpi: 120, render: 8, read: 25 }];

/** until = when the call has to be over (ms): the time limits are cut to it, a second attempt is only started when it still fits */
async function ocrPdfPage(pdfBuf, pageNum, lang = 'deu+eng', until = Infinity) {
  const left = () => Math.max(1, Math.floor((until - Date.now()) / 1000));
  for (let i = 0; ; i++) {
    const a = ATTEMPTS[i];
    try {
      // Step 1: pdftoppm → PPM image for this page (stdin → stdout). Step 2: tesseract (stdin → stdout).
      const ppm = await api.run(PDFTOPPM, ['-f', String(pageNum), '-l', String(pageNum), '-r', String(a.dpi), '-gray'], pdfBuf, Math.min(a.render, left()), `pdftoppm p${pageNum}`);
      return (await api.run(TESSERACT, ['-l', lang, '-', '-', '--psm', '6'], ppm, Math.min(a.read, left()), `tesseract p${pageNum}`)).toString('utf8');
    } catch (e) {
      const next = ATTEMPTS[i + 1];
      if (!e.timeout || !next || left() < next.render + next.read) throw e;
    }
  }
}

const api = { ocrPdfPage, run };
module.exports = api;
