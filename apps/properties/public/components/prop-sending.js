'use strict';
/**
 * The one confirmation before a letter goes out: which ways (e-mail and post go together), how it is printed, what it costs.
 * Every choice is saved in BH Versand at once and priced anew; sent is only with the button at the bottom.
 */
window.PropSending = (() => {
  const { esc, euro } = PropUI;
  const { api, one, open, REGISTERED } = PropSend;
  const muted = (text) => `<span class="pr-muted">${text}</span>`;

  /** A switch with its name and what it means right now; off: it cannot be chosen, the text says why. */
  function way(name, label, sub, on, off = false) {
    return `<label class="pr-way${off ? ' is-off' : ''}"><span><strong>${esc(label)}</strong>${muted(sub)}</span><span class="pr-switch"><input type="checkbox" role="switch" data-send-way="${name}" aria-label="${esc(label)}"${on ? ' checked' : ''}${off ? ' disabled' : ''}><span aria-hidden="true"></span></span></label>`;
  }
  const choice = (name, label, on, [no, yes]) => `<fieldset class="pr-choice"><legend>${label}</legend>${[[false, no], [true, yes]].map(([v, text]) => `<label><input type="radio" name="${name}" value="${v}" data-send-print="${name}"${on === v ? ' checked' : ''}><span>${text}</span></label>`).join('')}</fieldset>`;

  /** s: the shipment, q: what would go out now, quote: the account → { html, blocked, label } */
  function body(s, q, quote, caseRef, lead, changed) {
    const people = s.recipients || []; const mails = [...new Set(people.map((r) => r.email).filter(Boolean))]; const addressed = people.find((r) => r.street && r.zip && r.city);
    const out = (channel) => (s.deliveries || []).some((d) => d.channel === channel && ['gesendet', 'zugestellt'].includes(d.state));
    const letter = q.letter; const email = q.emails.length > 0; const cost = letter ? q.postage_cents : 0; const extra = q.registered_cents;
    const unknown = !!letter && (cost === null || quote.balance_cents === null); const rest = unknown ? null : (quote.balance_cents ?? 0) - cost;
    const registered = !!letter && q.registered !== 'none'; const pages = q.files[0]?.pages || 0; const sheets = q.duplex ? Math.ceil(pages / 2) : pages;
    const problems = [...q.problems, ...(!email && !letter ? ['Bitte E-Mail, Post oder beides einschalten.'] : []), ...(unknown ? ['Porto oder Guthaben sind nicht abrufbar: Post ist gesperrt.'] : []), ...(letter && !unknown && rest < 0 ? [`Das Guthaben reicht nicht: es fehlen ${euro(-rest)}.`] : [])];
    const without = people.filter((r) => !r.email).map((r) => r.name);

    const mail = `<section class="pr-way-box">${way('email', 'Per E-Mail', out('email') ? 'Schon gesendet' : mails.length ? esc(mails.join(', ')) : `Nicht möglich: Für ${esc(without.join(', '))} ist keine E-Mail-Adresse hinterlegt.`, email || out('email'), !mails.length || out('email'))}
      ${email ? `${changed ? PropUI.hint('Der Text wurde in BH Versand geändert: bitte vor dem Versenden lesen.', 'warning') : ''}<details class="pr-more"${changed ? ' open' : ''}><summary>Text der E-Mail ansehen</summary><p><span class="pr-muted">Betreff</span> <strong>${esc(q.subject)}</strong></p><div class="pr-nk-mail${q.body_html ? '' : ' is-plain'}" tabindex="0">${q.body_html || esc(q.body)}</div></details>` : ''}</section>`;
    const print = !letter ? '' : `<div class="pr-way-more">${way('registered', REGISTERED[q.registered] || REGISTERED.einwurf, `Nachweis, dass der Brief zugestellt wurde${Number.isInteger(extra) ? `, kostet ${esc(euro(extra))} extra` : ''}`, registered)}
      <div class="pr-choices">${choice('color', 'Druck', !!q.color, ['Schwarz-Weiß', 'Farbe'])}${pages > 1 ? choice('duplex', 'Papier', !!q.duplex, ['Einseitig', 'Beidseitig']) : ''}</div></div>`;
    const post = `<section class="pr-way-box">${way('post', 'Per Post', out('post') ? 'Schon gesendet' : addressed ? esc(`${addressed.name}, ${addressed.street}, ${addressed.zip} ${addressed.city}`) : 'Nicht möglich: Es ist keine vollständige Anschrift hinterlegt.', !!letter || out('post'), !addressed || out('post'))}${print}</section>`;

    const line = (name, value, cls = '') => `<div class="${cls}"><dt>${name}</dt><dd>${value}</dd></div>`;
    const split = registered && Number.isInteger(extra) && cost !== null;
    const costs = !letter ? (email ? '<p>Die E-Mail kostet nichts.</p>' : '') : `<dl class="pr-costs">${split ? line(`Brief mit Druck, ${sheets} Blatt`, esc(euro(cost - extra))) + line(esc(REGISTERED[q.registered]), esc(euro(extra))) : ''}
      ${line(split ? 'Zusammen' : `Brief mit Druck, ${sheets} Blatt`, cost === null ? 'Nicht abrufbar' : esc(euro(cost)), 'is-sum')}</dl>${unknown || rest < 0 ? '' : `<p class="pr-muted">Wird vom LetterXpress-Guthaben abgezogen: ${esc(euro(quote.balance_cents))}, danach ${esc(euro(rest))}.</p>`}`;
    const files = q.files.map((f) => `<a class="pr-link" href="/dispatch/api${one(s.number)}/attachments/${f.id}/file" target="_blank" rel="noopener">${esc(f.name)}</a>, ${PropLetterView.pageCount(f.pages)}`).join('<br>');
    const html = `<p>${esc(lead)} E-Mail und Post lassen sich auch zusammen einschalten.</p>${mail}${post}
      <section><h3>Was verschickt wird</h3><p>${files}</p></section>${costs ? `<section><h3>Kosten</h3>${costs}</section>` : ''}
      ${problems.map((t) => PropUI.hint(t, 'blocking')).join('')}${letter && (rest < 0 || unknown) ? '<p><a class="pr-link" href="/dispatch/credit">Guthaben aufladen</a></p>' : ''}
      <p class="pr-muted">${caseRef ? `Der Vorgang ${esc(caseRef)} wird danach auf „Versendet“ gesetzt. ` : ''}Nach dem Versenden lässt sich nichts mehr zurückholen. ${open(s.number, 'Sendung in BH Versand öffnen', 'pr-link')}</p>`;
    return { html, blocked: problems.length > 0 };
  }

  async function look(number) {
    const [s, quote] = await Promise.all([api('GET', one(number)), api('POST', '/preview', { numbers: [number] })]);
    return { s, quote, q: quote.items[0] };
  }

  /** What a switch changes in the shipment. */
  async function patchOf(name, s) {
    if (name === 'email') return { email_on: !s.email_on };
    if (name === 'registered') return { registered: s.registered === 'none' ? 'einwurf' : 'none' };
    if (s.post_on) return { post_on: false };
    // the same rule as in BH Versand: its usual kind, and proof of receipt above its limit
    const usual = await api('GET', '/settings');
    return { post_on: true, registered: usual.registered === 'none' && s.amount_cents > usual.threshold_cents ? 'einwurf' : usual.registered };
  }

  /** onStarted(run id) once BH Versand has taken the run over; onClose() whenever the dialog is gone. */
  /** expected: { subject, body } as released; a text changed in BH Versand since then is shown open. */
  const flat = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
  const differs = (s, expected) => !!expected && ((s.subject !== undefined && flat(s.subject) !== flat(expected.subject)) || (s.body !== undefined && flat(s.body) !== flat(expected.body)));

  async function confirm(number, { onStarted, onClose, title = 'Abrechnung verschicken', lead = 'So geht die Abrechnung raus.', expected }) {
    let now = await look(number); let dialog; let blocked = false;
    const caseRef = (await api('GET', `${one(number)}/case`).catch(() => ({}))).ref || '';
    const draw = () => {
      const seen = dialog.querySelector('.pr-way-box details')?.open;
      const out = body(now.s, now.q, now.quote, caseRef, lead, differs(now.s, expected));
      blocked = out.blocked;
      dialog.querySelector('.bh-modal-body').innerHTML = out.html;
      const fold = dialog.querySelector('.pr-way-box details'); if (fold && seen) fold.open = true;
      dialog.querySelector('[type=submit]').disabled = blocked;
    };
    async function choose(input) {
      const { sendWay, sendPrint } = input.dataset; const { value } = input;
      dialog.querySelectorAll('.bh-modal-body input, [type=submit]').forEach((x) => { x.disabled = true; });
      try {
        const s = await api('GET', one(number));
        await api('PATCH', one(number), { version: s.version, ...(sendPrint ? { [sendPrint]: value === 'true' } : await patchOf(sendWay, s)) });
        now = await look(number);
      } catch (x) { Toast.show(x.message, 'error'); }
      draw();
      dialog.querySelector(sendPrint ? `[data-send-print="${sendPrint}"]:checked` : `[data-send-way="${sendWay}"]`)?.focus();
    }
    BHModal.open({ title, submitLabel: 'Verbindlich versenden', busyLabel: 'Wird geprüft …', body: '',
      onOpen: (d) => {
        dialog = d; d.classList.add('pr-send'); draw();
        d.addEventListener('close', onClose);
        d.addEventListener('change', (e) => { const input = e.target.closest('[data-send-way], [data-send-print]'); if (input) choose(input); });
      },
      onSubmit: async () => {
        if (blocked) throw new Error('So kann noch nicht versendet werden.');
        // checked for exactly the version shown, then sent with the version the check returned
        const checked = await api('POST', `${one(number)}/review`, { version: now.q.version, reviewed: true });
        now.q.version = checked.version;
        const run = await api('POST', '/send', { items: [{ number, version: checked.version }], channels: ['email', 'post'] });
        onStarted(run.run);
      } });
  }

  return { confirm };
})();
