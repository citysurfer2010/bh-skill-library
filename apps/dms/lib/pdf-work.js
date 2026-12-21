'use strict';
/**
 * Every pdf-lib read of a foreign PDF runs here, in a worker thread (21.12.2026): a damaged file can keep pdf-lib computing for a very long
 * time and would stop the whole server. One worker at a time, with a hard time limit and a memory limit. A file that runs out of either
 * throws an error with broken: true; a file pdf-lib merely refuses throws an ordinary error.
 */
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

const BROKEN = 'PDF beschädigt, konnte nicht aufgeteilt werden';
const limits = { ms: 60_000, resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 } };

/** In the worker: job „count“ → number of pages, „cut“ → one PDF per { from, to } */
async function work({ job, pdf, parts }) {
  const { PDFDocument } = require('pdf-lib');
  const source = await PDFDocument.load(pdf, { ignoreEncryption: true });
  if (job === 'count') return source.getPageCount();
  const out = [];
  for (const p of parts) {
    const doc = await PDFDocument.create();
    const pages = []; for (let i = p.from; i <= p.to; i += 1) pages.push(i - 1);
    (await doc.copyPages(source, pages)).forEach((page) => doc.addPage(page));
    out.push(await doc.save());
  }
  return out;
}

function start(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: data, resourceLimits: limits.resourceLimits, stdout: true, stderr: true }); // pdf-lib chatters about damaged objects
    worker.stdout.resume(); worker.stderr.resume();
    const end = (fn, value) => { clearTimeout(timer); worker.terminate(); fn(value); };
    const broken = (why) => end(reject, Object.assign(new Error(BROKEN), { broken: true, why }));
    const timer = setTimeout(() => broken('Zeitgrenze'), limits.ms);
    worker.once('message', (m) => (m.error ? end(reject, new Error(m.error)) : end(resolve, m.result)));
    worker.once('error', (e) => broken(e.message));
    worker.once('exit', () => broken('Abbruch')); // no effect when already answered
  });
}

let queue = Promise.resolve();
function run(data) {
  const next = queue.then(() => start(data));
  queue = next.catch(() => null);
  return next;
}

const count = (pdf) => run({ job: 'count', pdf });
const cut = async (pdf, parts) => (await run({ job: 'cut', pdf, parts })).map((b) => Buffer.from(b));

if (isMainThread) module.exports = { count, cut, limits, BROKEN };
else work(workerData).then((result) => parentPort.postMessage({ result }), (e) => parentPort.postMessage({ error: e.message }));
