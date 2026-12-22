'use strict';
/** The confirmation before anything goes out: recipient, way, document, amount, postage and balance. */
window.DispatchSend = (() => {
  const { esc, euro, amount } = DispatchUI;
  const REGISTERED = { einwurf: 'Einwurf-Einschreiben', einschreiben: 'Einschreiben' };

  // exactly what goes out: recipient, subject, text and attachment; a letter that is held back says so
  const files = (q) => q.files.map((f) => `<a class="bh-btn bh-btn-sm" href="${DispatchApi.fileUrl(q.number, f.id)}" target="_blank" rel="noopener">${esc(f.name)} (${f.pages} ${f.pages === 1 ? 'Seite' : 'Seiten'})</a>`).join('');
  const entry = (q, noLetters) => `<li><strong>${esc(q.title)}</strong>
    ${q.emails.map((m) => `<div>E-Mail an ${esc(m.name)} &lt;${esc(m.email)}&gt;</div>`).join('')}
    ${q.letter ? `<div>Post an ${esc(q.letter.name)}, ${esc(q.letter.address)}${REGISTERED[q.registered] ? `, ${REGISTERED[q.registered]}` : ''}, ${q.color ? 'Farbe' : 'Schwarz-Weiß'}${q.duplex ? ', beidseitig' : ''}${q.postage_cents === null ? '' : ` (${esc(euro(q.postage_cents))})`}${noLetters ? ' – <strong>bleibt geplant</strong>' : ''}</div>` : ''}
    ${q.emails.length ? `<div>Betreff: ${esc(q.subject)}</div><div class="${q.body_html ? 'vs-mailtext vs-mailhtml' : 'vs-mailtext'}">${q.body_html || esc(q.body)}</div>` : ''}
    <div class="vs-muted">Anhang: ${esc(q.documents.join(', '))}${q.amount_cents == null ? '' : ` · ${esc(amount(q.amount_cents))}`}</div>
    <div class="vs-actions">${files(q)}</div></li>`;

  function content(items, balance, mailOnly) {
    const letters = mailOnly ? [] : items.filter((q) => q.letter);
    const emails = items.reduce((n, q) => n + q.emails.length, 0);
    const unknown = letters.length && (balance === null || letters.some((q) => q.postage_cents === null));
    const postage = unknown ? null : letters.reduce((n, q) => n + q.postage_cents, 0);
    const short = letters.length && !unknown && postage > balance ? postage - balance : 0;
    const warn = unknown ? 'Porto oder Guthaben sind nicht abrufbar: Briefe sind gesperrt.' : short ? `Das Guthaben reicht nicht: es fehlen ${euro(short)}. Es wird kein Brief gesendet, die Briefe bleiben geplant.` : '';
    const total = `${emails} ${emails === 1 ? 'E-Mail' : 'E-Mails'}, ${letters.length} ${letters.length === 1 ? 'Brief' : 'Briefe'}${letters.length && !unknown ? `, Porto ${euro(postage)}, Guthaben ${euro(balance)}` : ''}`;
    const noLetters = mailOnly || (!!warn && emails > 0);
    return { emails, letters: letters.length, blocked: !!warn, body: `<ul class="vs-confirm">${items.map((q) => entry(q, noLetters)).join('')}</ul><p><strong>${esc(total)}</strong></p>${warn ? `<p class="vs-bad" role="alert">${esc(warn)}</p>${short ? '<p><a href="/dispatch/credit">Guthaben aufladen</a></p>' : ''}` : ''}` };
  }

  const say = (title, html) => BHModal.open({ title, body: html, submitLabel: 'Verstanden', onSubmit: async () => null });

  /** Follows a run (sending or address check) to its end and says what did not work. */
  async function watch(id, onChange, misses = 0) {
    const run = await DispatchApi.run(id).catch(() => null);
    if (!run && misses >= 4) { say('Status nicht abrufbar', '<p class="vs-bad" role="alert">Status nicht abrufbar, Seite neu laden</p>'); return; }
    if (!run || run.phase === 'checking' || run.phase === 'sending') { setTimeout(() => watch(id, onChange, run ? 0 : misses + 1), 2000); return; }
    if (run.phase === 'failed') {
      const missing = run.missing_cents ? ` Es fehlen ${esc(euro(run.missing_cents))}.` : '';
      say(run.kind === 'check' ? 'Nicht geprüft' : 'Nicht versendet', `<p class="vs-bad" role="alert">${esc(run.error)}${missing}</p>${['credit', 'credit_unknown'].includes(run.code) ? '<p><a href="/dispatch/credit">Guthaben aufladen</a></p>' : ''}`);
    } else if (run.phase === 'lost') say('Unterbrochen', '<p class="vs-bad" role="alert">Die App wurde neu gestartet, während noch geprüft oder gesendet wurde. Bitte den Stand der Sendung ansehen: was nicht als gesendet oder unklar dasteht, ist nicht rausgegangen.</p>');
    else if (run.skipped?.length) say('Nicht alles gesendet', `<p class="vs-bad" role="alert">Während des Versands geändert und deshalb nicht gesendet: ${esc(run.skipped.join(', '))}. Bitte neu prüfen.</p>`);
    onChange();
  }

  /** → opens the dialog; onSent() runs after the server has taken the run over. */
  async function open(numbers, onSent) {
    const quote = await DispatchApi.preview(numbers);
    const items = quote.items.filter((q) => q.emails.length || q.letter);
    if (!items.length) { Toast.show('Hier ist nichts zu senden', 'error'); return; }
    const go = async (channels) => {
      const going = items.filter((q) => (channels.includes('email') && q.emails.length) || (channels.includes('post') && q.letter));
      // the confirmation is the check: every shipment shown is marked „Geprüft“ for exactly the version shown, then sent
      for (const q of going) q.version = (await DispatchApi.review(q.number, q.version, true)).version;
      const run = await DispatchApi.send(going.map((q) => ({ number: q.number, version: q.version })), channels);
      Toast.show(run.checking ? 'Wird noch geprüft …' : 'Versand läuft', 'success'); onSent();
      setTimeout(() => watch(run.run, onSent), 500);
    };
    const mailOnly = (balance) => {
      const c = content(items, balance, true);
      return { title: 'Nur E-Mails senden?', body: c.body, submitLabel: 'Nur E-Mails senden', busyLabel: 'Wird gesendet …', onSubmit: () => go(['email']) };
    };
    const first = content(items, quote.balance_cents, false);
    const blockedMail = first.blocked && first.emails;
    BHModal.open({
      title: 'Jetzt versenden?', body: first.body, busyLabel: 'Wird geprüft …',
      submitLabel: blockedMail ? 'Nur E-Mails senden' : 'Verbindlich versenden',
      onOpen: (d) => { if (first.blocked && !first.emails) d.querySelector('[type=submit]').hidden = true; },
      onSubmit: async () => {
        try { await go(blockedMail ? ['email'] : ['email', 'post']); } catch (e) {
          if (['credit', 'credit_unknown'].includes(e.data?.code) && first.emails) { const next = mailOnly(quote.balance_cents); next.body = `<p class="vs-bad" role="alert">${esc(e.message)}${e.data.missing_cents ? ` Es fehlen ${esc(euro(e.data.missing_cents))}.` : ''}</p><p><a href="/dispatch/credit">Guthaben aufladen</a></p>${next.body}`; return { next }; }
          throw e;
        }
        return null;
      },
    });
  }

  return { open, watch };
})();
