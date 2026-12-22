'use strict';
/**
 * The address in the window of a letter is checked as soon as the shipment is opened (a test run at LetterXpress, nothing is printed).
 * Only its line on the page changes, so nothing that is being typed is lost.
 */
window.DispatchCheck = (() => {
  const seen = new Map(); // "number:version" → the promise of { s } or { error }
  const possible = (s) => s.recipients.some((r) => r.street && r.zip && r.city);
  const due = (s) => s.post_on && !s.check && !s.sent_ways.post && !s.running && s.status !== 'Verworfen' && s.attachments.length > 0 && possible(s);

  async function ask(number) {
    try {
      const r = await DispatchApi.check(number);
      if (!r.checking) return { s: r };
      for (;;) {
        await new Promise((done) => { setTimeout(done, 1500); });
        const run = await DispatchApi.run(r.run);
        if (run.phase === 'failed') return { error: run.error || 'Bitte erneut versuchen' };
        if (run.phase === 'done') return { s: await DispatchApi.get(number) };
      }
    } catch (e) { return { error: e.message }; }
  }

  /** again: the person asked for another try. */
  async function watch(host, s, again = false) {
    if (!due(s)) return;
    const key = `${s.number}:${s.version}`;
    const slot = () => host.querySelector(`.vs-rec[data-number="${s.number}"][data-version="${s.version}"] [data-letter-check]`);
    if (again) { seen.delete(key); if (slot()) slot().innerHTML = DispatchParts.letterCheck(s); }
    if (!seen.has(key)) seen.set(key, ask(s.number));
    const out = await seen.get(key);
    if (slot()) slot().innerHTML = DispatchParts.letterCheck(out.s || s, out.error);
  }

  return { possible, watch };
})();
