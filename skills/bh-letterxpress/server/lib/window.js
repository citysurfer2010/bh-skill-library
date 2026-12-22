'use strict';
/**
 * The window of the envelope (form sheet of LetterXpress for registered mail): 20 to 105 mm from the left, 45 to 90 mm from the top.
 * Return line 45 to 50 mm; 50 to 67 mm stay empty, there LetterXpress prints the code of the registered letter; recipient 67 to 90 mm.
 * The test run of LetterXpress reads an address that the code would cover, so this is measured here (22.12.2026).
 */
const { spawn } = require('child_process');

const MM = 25.4 / 72;
const LEFT = 20; const RIGHT = 105; const CODE_TOP = 50; const CODE_BOTTOM = 67; const BOTTOM = 90;
const SLACK = 0.7; // the box of a word is a little higher than its letters

let run = (pdf) => new Promise((resolve, reject) => {
  const p = spawn('pdftotext', ['-bbox', '-f', '1', '-l', '1', '-', '-'], { timeout: 30_000 });
  const out = [];
  p.stdout.on('data', (c) => out.push(c));
  p.on('error', reject);
  p.stdin.on('error', () => {});
  p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out).toString('utf8')) : reject(new Error('Seite 1 ließ sich nicht lesen'))));
  p.stdin.end(pdf);
});
const setReader = (fn) => { run = fn; };

const plain = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
const quote = (words) => `„${words.map((w) => w.text).join(' ').slice(0, 80)}“`;

/** → '' when a registered letter fits the window, else what is wrong with it */
async function registeredProblem(pdf) {
  const xml = await run(pdf);
  const words = [...xml.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)]
    .map((m) => ({ left: m[1] * MM, top: m[2] * MM, right: m[3] * MM, bottom: m[4] * MM, text: plain(m[5]) }))
    .filter((w) => w.right > LEFT && w.left < RIGHT);
  const covered = words.filter((w) => w.bottom > CODE_TOP + SLACK && w.top < CODE_BOTTOM - SLACK);
  if (covered.length) return `Der Code für das Einschreiben würde Text im Fenster überdecken: ${quote(covered)}. Der Bereich 50 bis 67 mm von oben muss frei sein, die Anschrift gehört in 67 bis 90 mm`;
  const address = words.filter((w) => w.top >= CODE_BOTTOM - SLACK && w.top < BOTTOM);
  if (!address.length) return 'Im Fenster steht zwischen 67 und 90 mm keine Anschrift';
  const cut = address.filter((w) => w.bottom > BOTTOM + SLACK);
  return cut.length ? `Die Anschrift ragt unten aus dem Fenster: ${quote(cut)}` : '';
}

module.exports = { registeredProblem, setReader };
