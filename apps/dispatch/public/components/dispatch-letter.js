'use strict';
/** Write a letter right here: recipient, sender, text → our blank letter as PDF in a new shipment. The same form changes it later. */
window.DispatchLetter = (() => {
  const { esc } = DispatchUI;
  const GENERAL = 'Sehr geehrte Damen und Herren,';
  let start = ''; // the form as it was opened, to know whether something was typed

  const field = (name, label, value, type = 'text', more = '') => `<label class="bh-field"><span class="bh-label">${label}</span><input class="bh-input" type="${type}" name="${name}" value="${esc(value)}"${more}></label>`;
  const person = (key, p, mail) => `${field(`${key}-name`, 'Name', p.name)}${field(`${key}-street`, 'Straße und Hausnummer', p.street)}
    <div class="vs-two">${field(`${key}-zip`, 'PLZ', p.zip)}${field(`${key}-city`, 'Ort', p.city)}</div>${mail ? `${field(`${key}-country`, 'Land', p.country || 'Deutschland')}${field(`${key}-email`, 'E-Mail', p.email, 'email')}` : ''}`;
  const way = (key, label, sub, on) => `<div class="vs-setting"><div><div class="vs-setting-name">${label}</div><div class="vs-muted">${sub}</div></div><button type="button" class="vs-switch" data-letter-way="${key}" aria-pressed="${on}" aria-label="${label}"></button></div>`;
  const complete = (p) => !!(p.name && p.street && p.zip && p.city);

  function html({ s, to, from, l }) {
    const intro = s ? 'Beim Speichern entsteht der Brief neu, die bisherige Fassung wird ersetzt.' : 'Daraus entsteht ein fertiger Brief mit unserem Briefkopf. Im nächsten Schritt siehst du ihn als PDF und verschickst ihn.';
    const redo = s?.letter.edited ? '<p class="vs-bad">Dieser Brief wurde im Google-Dokument von Hand geändert. Beim Speichern hier gehen diese Änderungen verloren.</p>' : '';
    return `<header class="app-topbar"><div><h1>${s ? 'Brief ändern' : 'Brief schreiben'}</h1></div></header><form class="app-content vs-letterform" novalidate><p class="vs-muted">${intro}</p>${redo}
      <div class="vs-letter-grid"><div class="vs-letter-side"><section class="vs-block"><h2>Empfänger</h2><div class="bh-field"><span class="bh-label">Aus dem Adressbuch</span><div data-pick="to"></div></div>${person('to', to, true)}</section>
        <section class="vs-block"><h2>Absender</h2><div class="bh-field"><span class="bh-label">Wer schreibt</span><div data-pick="from"></div></div>
          <details class="vs-fold" data-from${complete(from) ? '' : ' open'}><summary>Anschrift des Absenders</summary><div class="vs-fold-body">${person('from', from, false)}</div></details></section></div>
      <div class="vs-letter-side"><section class="vs-block"><h2>Brief</h2>${field('subject', 'Betreff', l.subject)}${field('salutation', 'Anrede', l.salutation)}
        <label class="bh-field"><span class="bh-label">Text</span><textarea name="text" rows="14">${esc(l.text)}</textarea></label>
        <p class="vs-muted">Leerzeile = neuer Absatz. Datum, „Mit freundlichen Grüßen“ und der Name des Absenders kommen automatisch dazu.</p></section>
        ${s ? '' : `<section class="vs-block"><h2>Versand</h2>${way('email', 'E-Mail', 'Mit dem Brief als PDF', false)}${way('post', 'Post', 'Druck und Versand über LetterXpress', false)}<p class="vs-muted">Beides zusammen geht auch. Versandart, Druck und Kosten stehen im nächsten Schritt.</p></section>`}</div></div>
      <div class="vs-block vs-approve"><p class="vs-bad" role="alert" data-problem hidden></p><a class="bh-btn" href="/dispatch/${s ? `s/${esc(s.number)}` : ''}">Abbrechen</a><button type="submit" class="bh-btn bh-btn-primary">${s ? 'Brief speichern' : 'Brief erstellen'}</button></div></form>`;
  }

  const read = (form, key) => Object.fromEntries(['name', 'street', 'zip', 'city', 'country', 'email'].filter((k) => form[`${key}-${k}`]).map((k) => [k, form[`${key}-${k}`].value.trim()]));
  const state = (form) => JSON.stringify([...form.elements].filter((el) => el.name).map((el) => [el.name, el.value]));
  const dirty = (host) => { const form = host.querySelector('.vs-letterform'); return !!form && state(form) !== start; };

  /** What is missing, in the words of the form; null when it can be written. */
  function problem(form, ways) {
    const to = read(form, 'to');
    if (!to.name) return 'Bitte den Empfänger angeben.';
    if (!complete(read(form, 'from'))) return 'Bitte den Absender mit Anschrift angeben.';
    if (!form.subject.value.trim()) return 'Bitte einen Betreff angeben.';
    if (!form.text.value.trim()) return 'Bitte den Text des Briefs schreiben.';
    if (!ways) return null;
    if (!ways.email && !ways.post) return 'Bitte E-Mail, Post oder beides wählen.';
    if (ways.email && !to.email) return 'Für die E-Mail fehlt die E-Mail-Adresse.';
    return ways.post && !complete(to) ? 'Für die Post fehlt die Anschrift.' : null;
  }

  /** ctx: { s (to change one), contact (C000001 chosen beforehand), done(number) } */
  async function mount(host, { s = null, contact = '', done }) {
    const { contacts, senders } = await DispatchApi.letterOptions();
    const known = (n) => contacts.find((c) => c.contact === n);
    const none = { name: '', street: '', zip: '', city: '', email: '' };
    const picked = { to: s ? s.recipients[0].contact : contact, from: s ? s.letter.sender.contact || '' : senders[0] || '' };
    const to = s ? s.recipients[0] : known(contact) || none;
    const from = s ? s.letter.sender : known(picked.from) || none;
    host.innerHTML = html({ s, to, from, l: s ? s.letter : { subject: '', salutation: to.salutation || GENERAL, text: '' } });
    const form = host.querySelector('form'); let sent = { key: '', body: '' }; // the same letter sent twice (connection lost) stays one shipment
    const ways = s ? null : { email: false, post: false }; let chosen = false; // chosen by hand: the preselection stays out of the way
    const showWays = () => ways && Object.keys(ways).forEach((k) => form.querySelector(`[data-letter-way="${k}"]`).setAttribute('aria-pressed', ways[k]));
    const propose = () => { if (!ways || chosen) return; const p = read(form, 'to'); ways.email = !!p.email; ways.post = !p.email && complete(p); showWays(); };
    propose();
    start = state(form);

    const fill = (key, c) => ['name', 'street', 'zip', 'city', 'country', 'email'].forEach((k) => { if (form[`${key}-${k}`]) form[`${key}-${k}`].value = c[k] || (k === 'country' ? 'Deutschland' : ''); });
    const pick = (key, list, label) => BHSelectCore.create(form.querySelector(`[data-pick="${key}"]`), { value: picked[key], label, placeholder: 'Bitte wählen', searchPlaceholder: 'Name suchen',
      options: [...(key === 'to' ? [{ value: '', label: 'Nicht im Adressbuch, selbst eingeben' }] : []), ...list.map((c) => ({ value: c.contact, label: c.name, hint: c.city }))],
      onChange: (v) => {
        const c = known(v); const before = known(picked[key])?.salutation || GENERAL; picked[key] = v; fill(key, c || none);
        if (key === 'from') { form.querySelector('[data-from]').open = !complete(c); return; }
        if (form.salutation.value === before) form.salutation.value = c?.salutation || GENERAL;
        propose();
      } });
    pick('to', contacts, 'Empfänger aus dem Adressbuch');
    pick('from', [...senders.map(known).filter(Boolean), ...contacts.filter((c) => !senders.includes(c.contact))], 'Absender');

    form.addEventListener('input', (e) => { if (/^to-/.test(e.target.name)) propose(); form.querySelector('[data-problem]').hidden = true; });
    form.addEventListener('click', (e) => { const b = e.target.closest('[data-letter-way]'); if (b) { chosen = true; ways[b.dataset.letterWay] = !ways[b.dataset.letterWay]; showWays(); } });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const say = (text) => { const p = form.querySelector('[data-problem]'); p.textContent = text; p.hidden = false; };
      const bad = problem(form, ways); if (bad) { say(bad); return; }
      const button = form.querySelector('[type="submit"]'); const label = button.textContent;
      const side = (key) => ({ ...read(form, key), ...(picked[key] ? { contact: picked[key] } : {}) });
      const body = { recipient: side('to'), sender: side('from'), subject: form.subject.value, salutation: form.salutation.value, text: form.text.value };
      const whole = JSON.stringify([body, ways]);
      if (sent.body !== whole) sent = { key: `letter:${crypto.randomUUID()}`, body: whole };
      button.disabled = true; button.textContent = 'Brief wird erstellt …';
      try {
        const out = s ? await DispatchApi.changeLetter(s.number, { ...body, version: s.version }) : await DispatchApi.writeLetter({ ...body, email_on: ways.email, post_on: ways.post, external_key: sent.key });
        start = state(form); done(out.number);
      } catch (x) { button.disabled = false; button.textContent = label; say(x.message); }
    });
    if (!s && !contact) form.querySelector('[data-pick="to"] button')?.focus({ preventScroll: true });
  }

  /** On the shipment: where its letter can be changed. */
  function block(s) {
    if (!s.letter || s.locked || s.running || s.status === 'Verworfen') return '';
    return `<div class="vs-block"><h2>Brief bearbeiten</h2><div class="vs-actions">${s.letter.text ? `<a class="bh-btn" href="/dispatch/s/${esc(s.number)}/letter">Text ändern</a>` : ''}<a class="bh-btn" href="${esc(s.letter.link)}" target="_blank" rel="noopener">In Google Docs öffnen</a></div>
      <p class="vs-muted">In Google Docs etwas geändert? Dann hier übernehmen, damit das PDF stimmt.</p><button type="button" class="bh-btn" data-letter-refresh>Änderungen aus Google Docs übernehmen</button></div>`;
  }

  return { mount, dirty, block };
})();
