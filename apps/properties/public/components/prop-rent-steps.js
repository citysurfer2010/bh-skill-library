'use strict';
/**
 * "Staffel-Erinnerung" (/properties/rent-steps, ?step=RA-0001:2027-01-01): the switch (changed by the pencil only), the next
 * stages with their state and the e-mail as it will arrive. „Stimmt so“ stands below the full text of one stage, „Alle geprüft“ in
 * the dialog ?modal=review below the full text of all of them. The mails' HTML comes escaped from lib/mail-markup.js.
 */
window.PropRentSteps = (() => {
  const PENCIL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>';
  const wanted = () => new URLSearchParams(location.search).get('step') || '';
  const trySoft = (work) => work.catch((e) => ({ problem: e.message }));
  const PAGE = '/properties/rent-steps';
  const reviewing = () => new URLSearchParams(location.search).get('modal') === 'review';
  let review = null; // the open dialog
  const shut = () => { review?.destroy(); review = null; };
  // „Zurück“ closes the dialog, wherever it leads
  window.addEventListener('popstate', () => { if (!reviewing()) shut(); });

  async function load() {
    const [settings, steps, preview] = await Promise.all([PropApi.rentSettings(), PropApi.rentSteps(), trySoft(PropApi.rentPreview(wanted()))]);
    return { settings, steps, preview };
  }

  /** "What goes out if you switch on": counted by the server as the next run would. */
  function sending(run, open) {
    const { esc, hint } = PropUI;
    const when = run.when[0].toUpperCase() + run.when.slice(1);
    const out = run.items.length ? hint(`${esc(when)} ${run.items.length === 1 ? 'geht 1 E-Mail' : `gehen ${run.items.length} E-Mails`} raus: ${run.items.join(', ')}.`, 'warning')
      : hint(`${when} geht noch keine E-Mail raus.`, 'info');
    return out + (open ? hint(open === 1 ? '1 Stufe ist noch zu bestätigen.' : `${open} Stufen sind noch zu bestätigen.`, 'warning') : '');
  }

  function switchBox(s, form, open) {
    const { date, esc, hint, facts } = PropUI;
    const state = s.enabled ? hint(`An: Eine bestätigte E-Mail geht ${s.lead_days} Tage vor der Staffel von selbst raus, aus dem Postfach ${s.enabled_by}.`, 'info')
      : hint(`Aus: Es wird nichts verschickt. Vorlauf: ${s.lead_days} Tage. Vor dem Einschalten den Text in der Vorschau ansehen.`, 'warning');
    const edit = form && `<div class="pr-form"><div class="bh-field"><span class="bh-label">Automatische E-Mail</span><div data-switch></div></div><label class="bh-field">Vorlauf in Tagen<input class="bh-input" data-days inputmode="numeric" value="${esc(form.days)}"></label></div>
      <div data-next>${form.chosen === 'on' ? sending(form.next, open) : ''}</div>
      <div class="pr-actions"><button type="button" class="bh-btn bh-btn-primary" data-save>Speichern</button><button type="button" class="bh-btn" data-cancel>Abbrechen</button></div>`;
    const view = s.enabled ? facts([['Eingeschaltet am', date((s.enabled_at || '').slice(0, 10))]]) : '';
    return `<section class="pr-box"><header class="pr-box-head"><h3>Erinnerung vor jeder Staffel</h3>${form ? '' : `<button type="button" class="pr-pencil" data-edit aria-label="Bearbeiten" title="Bearbeiten">${PENCIL}</button>`}</header>${state}${form ? edit : view}</section>`;
  }

  function stepsBox(steps, shown) {
    const { esc, date, euro, hint, href } = PropUI;
    const item = (x) => `<li${x.key === shown ? ' class="pr-step-on"' : ''}><div class="pr-step-head"><a class="pr-row" data-step="${esc(x.key)}" href="/properties/rent-steps?step=${esc(encodeURIComponent(x.key))}"${x.key === shown ? ' aria-current="true"' : ''}><span class="pr-row-text">
      <span>${esc(`${date(x.date)} · ${x.tenants || x.agreement}`)}</span><span class="pr-muted">${esc(x.agreement)}</span><span class="pr-muted pr-nowrap">${esc(`bisher ${euro(x.old_total_cents)}, neu ${euro(x.total_cents)}`)}</span>
      ${x.to.length ? `<span class="pr-muted">${esc(`An ${x.to.join(', ')}`)}</span>` : ''}
      <span class="pr-muted">${esc([x.label === 'Hinweis' && x.hint ? '' : x.label, x.shipment].filter(Boolean).join(' · '))}</span></span></a>
      <a class="pr-link" href="${esc(href('agreement', x.agreement))}">Mietverhältnis</a></div>
      ${x.hint ? hint(x.hint, x.state === 'hint' ? 'warning' : 'info') : ''}
      ${x.shipment ? `<a class="pr-link" href="/dispatch/s/${esc(x.shipment)}">Sendung</a>` : ''}${x.case_ref ? `<a class="pr-link" href="/cases/c/${esc(x.case_ref)}">Vorgang ${esc(x.case_ref)}</a>` : ''}</li>`;
    const gone = steps.changed.map((c) => hint(`${c.agreement}: ${c.text}`)).join('');
    const open = steps.items.filter((x) => x.confirm).length;
    const all = open ? `<div class="pr-actions"><button type="button" class="bh-btn bh-btn-primary" data-review>E-Mails prüfen (${open})</button></div><p class="pr-muted">Jede E-Mail geht erst nach Ihrer Bestätigung raus. Antippen einer Stufe zeigt ihre E-Mail.</p>` : '';
    return `<section class="pr-box"><h3>Nächste Staffeln <span class="pr-count">${steps.items.length}</span></h3>${all}${gone}${steps.items.length ? `<ul class="pr-list pr-steps">${steps.items.map(item).join('')}</ul>`
      : '<p class="pr-muted">Keine künftige Staffel erfasst. Sie entsteht am Mietverhältnis als Kaltmiete mit dem Grund „Staffel“.</p>'}</section>`;
  }

  const mailHtml = (m) => `<dl class="pr-facts pr-mail-head"><div><dt>An</dt><dd>${PropUI.esc(m.to.join(', '))}</dd></div><div><dt>Betreff</dt><dd>${PropUI.esc(m.subject)}</dd></div></dl><div class="pr-mail">${m.html}</div>`;

  function previewBox(p) {
    const { esc, date, hint } = PropUI;
    const ok = p.confirm ? '<div class="pr-actions"><button type="button" class="bh-btn bh-btn-primary" data-confirm>Stimmt so</button></div>' : '';
    const mail = p.subject ? `${mailHtml(p)}${ok}` : '';
    const which = p.agreement ? `<p class="pr-muted">${esc(`${p.agreement}, ab ${date(p.date)}`)}</p>` : '';
    return `<section class="pr-box" data-preview><h3>Vorschau der E-Mail</h3>${which}${p.problem ? hint(p.problem) : ''}${p.hint ? hint(p.hint, 'info') : ''}${mail}</section>`;
  }

  /** All mails still to be confirmed, each in full; `onAll` gets exactly the ones shown. */
  function showReview(items, onAll, onClose) {
    const { esc, date } = PropUI;
    if (!review) review = BHRecordModal.open({ onClose: () => review.leave() });
    review.leave = onClose;
    review.head.innerHTML = `<h2 id="bh-rm-title">E-Mails prüfen (${items.length})</h2>`;
    review.body.innerHTML = `<div class="pr-review">${items.map((x) => `<section class="pr-box"><h3>${esc(`${x.agreement}, ab ${date(x.date)}`)}</h3>${mailHtml(x.mail)}</section>`).join('')
      || '<p class="pr-muted">Es ist nichts mehr zu bestätigen.</p>'}</div>`;
    review.foot.innerHTML = `<button type="button" class="bh-btn" data-close>Abbrechen</button>${items.length ? '<button type="button" class="bh-btn bh-btn-primary" data-all>Alle geprüft</button>' : ''}`;
    review.foot.onclick = (e) => {
      if (e.target.closest('[data-close]')) onClose();
      const all = e.target.closest('[data-all]');
      if (all) { all.disabled = true; onAll(items); }
    };
  }

  function view(host, data, reload) {
    const stored = () => ({ chosen: data.settings.enabled ? 'on' : 'off', days: data.settings.lead_days, next: data.steps.next_run });
    let form = null;
    const open = () => data.steps.items.filter((x) => x.confirm);
    const draw = () => {
      host.innerHTML = `<div class="pr-grid pr-stack">${switchBox(data.settings, form, open().length)}${stepsBox(data.steps, data.preview.key)}${previewBox(data.preview)}</div>`;
      const at = host.querySelector('[data-switch]');
      if (!at) return;
      BHSelectCore.create(at, { value: form.chosen, label: 'Automatische E-Mail', searchable: false, options: [{ value: 'off', label: 'Aus' }, { value: 'on', label: 'An' }],
        onChange: (v) => { form.chosen = v; draw(); } });
    };
    async function save() {
      try { await PropApi.saveRentSettings({ enabled: form.chosen === 'on', lead_days: Number(String(form.days).trim()) }); Toast.show('Gespeichert', 'success'); await reload(); } catch (e) { Toast.show(e.message, 'error'); }
    }
    async function confirm(chosen) {
      try {
        await PropApi.rentConfirm({ items: chosen.map((x) => ({ key: x.key, fingerprint: x.confirm })) });
        Toast.show('Bestätigt', 'success');
        return true;
      } catch (e) { Toast.show(e.message, 'error'); return false; }
    }
    /** Back to the page: one step back if the dialog was opened here, else (deep link) only the address changes. */
    function leave() {
      if (history.state?.review) { history.back(); return; }
      history.replaceState(history.state, '', PAGE);
      shut();
      reload();
    }
    // after a 409 the page loads again and the dialog shows what counts now
    const dialog = () => showReview(open(), async (shown) => { if (await confirm(shown)) leave(); else await reload(); }, leave);
    async function pick(key) {
      history.replaceState(history.state, '', `/properties/rent-steps?step=${encodeURIComponent(key)}`);
      data.preview = { key, ...(await trySoft(PropApi.rentPreview(key))) };
      draw();
      host.querySelector('[data-preview]').scrollIntoView({ block: 'nearest' });
    }
    host.oninput = async (e) => {
      if (!form || !e.target.matches('[data-days]')) return;
      form.days = e.target.value;
      const days = Number(form.days);
      if (!Number.isInteger(days) || days < 1 || days > 180) return;
      const out = await trySoft(PropApi.rentSteps(days));
      // only the sentence is replaced, the field keeps its cursor
      if (!form || form.days !== e.target.value || !out.next_run) return;
      form.next = out.next_run;
      const box = host.querySelector('[data-next]');
      if (box && form.chosen === 'on') box.innerHTML = sending(form.next, open().length);
    };
    host.onclick = (e) => {
      if (!host.querySelector('.pr-steps, [data-preview]')) return;
      const step = e.target.closest('[data-step]');
      if (step) { e.preventDefault(); e.stopPropagation(); pick(step.dataset.step); return; }
      if (e.target.closest('[data-review]')) { history.pushState({ depth: (history.state?.depth || 0) + 1, review: true }, '', `${PAGE}?modal=review`); dialog(); return; }
      const ok = e.target.closest('[data-confirm]');
      if (ok) { ok.disabled = true; confirm([data.preview]).then(reload); return; }
      if (e.target.closest('[data-edit]')) { form = stored(); draw(); } else if (e.target.closest('[data-cancel]')) { form = null; draw(); }
      else if (e.target.closest('[data-save]')) save();
    };
    draw();
    if (reviewing()) dialog(); else shut();
  }

  return { load, view };
})();
