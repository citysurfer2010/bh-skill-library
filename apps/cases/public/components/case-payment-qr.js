'use strict';
/** Check the data once, then the big QR code. On a phone nobody can scan their own screen: copy the fields or share the code as a picture. */
window.CasePaymentQr = (() => {
  const esc = (s) => CaseUI.esc(s);

  /** The code as a PNG, to share with the banking app or save. */
  async function picture(svg, number) {
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: 900, height: 900 });
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 900, 900); ctx.drawImage(img, 0, 0, 900, 900);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    return new File([blob], `QR-${number}.png`, { type: 'image/png' });
  }

  async function share(file) {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function code(p, number, done) {
    // on a phone nobody scans their own screen: saving or sharing the picture comes first
    const phone = window.matchMedia('(pointer: coarse)').matches;
    const share = '<button type="button" class="bh-btn" data-share disabled>QR-Code als Bild speichern oder teilen</button>';
    return { title: phone ? 'In der Banking-App bezahlen' : 'Mit der Banking-App scannen', submitLabel: 'Fertig', cancelLabel: 'Schließen', onSubmit: () => true,
      body: `${phone ? `<div class="cs-stack" tabindex="-1" autofocus>${share}<p class="cs-muted cs-qr-hint">Den eigenen Bildschirm kann man nicht scannen: Angaben einzeln kopieren oder den Code als Bild speichern.</p></div>` : ''}
        <div class="cs-qr-head"${phone ? '' : ' tabindex="-1" autofocus'}><div data-account></div><div class="cs-qr" data-qr><p class="cs-muted">Lädt …</p></div></div><p class="cs-bank">Bitte in der Banking-App dieses Konto auswählen.</p>
        ${phone ? '' : share}${CasePayment.warnings(p.order)}${CasePayment.details(p).replace('<div data-account></div>', '')}`,
      onOpen: (d) => {
        CasePayment.wireCopy(d);
        const button = d.querySelector('[data-share]'); let svg = '';
        button.addEventListener('click', () => picture(svg, number).then(share).catch((e) => { if (e.name !== 'AbortError') Toast.show('Das Bild ließ sich nicht speichern', 'error'); }));
        // without an account there is no code; a new account loads it
        const load = (current) => {
          const box = d.querySelector('[data-qr]'); button.disabled = true;
          d.querySelector('.cs-bank').hidden = !current.order.paid_from;
          if (!current.order.paid_from) { box.innerHTML = '<p class="cs-muted">Der QR-Code erscheint, sobald ein Konto gewählt ist.</p>'; return; }
          if (svg) { button.disabled = false; return; }
          CasesApi.paymentQr(number, p.order.id).then((r) => {
          const img = document.createElement('img'); img.alt = 'QR-Code für die Banking-App'; img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.svg)}`;
          box.replaceChildren(img); svg = r.svg; button.disabled = false;
          }).catch((e) => { box.innerHTML = `<p class="cs-muted">${esc(e.message)}</p>`; done(current); });
        };
        CasePayAccount.mount(d.querySelector('[data-account]'), p, number, (next) => { done(next); load(CasePayment.one(next, p.order.id)); });
        load(p);
      } };
  }

  /** Not yet confirmed: one look at the data, one click, then the code. */
  function open(p, number, done) {
    if (p.confirmed) { BHModal.open(code(p, number, done)); return; }
    BHModal.open({ title: 'Zahlung prüfen', submitLabel: 'Bestätigen und QR-Code zeigen', busyLabel: 'Bestätigt …',
      body: `${CasePayment.warnings(p.order)}${CasePayment.details(p)}${p.order.warnings?.last_iban ? '<label class="cs-check"><input type="checkbox" name="iban_checked"> IBAN telefonisch bestätigt</label>' : ''}`,
      onOpen: (d) => { CasePayment.wireCopy(d); CasePayAccount.mount(d.querySelector('[data-account]'), p, number, done); },
      onSubmit: async (form) => {
        const checked = form.elements.iban_checked?.checked;
        if (form.elements.iban_checked && !checked) throw new Error('Bitte erst die IBAN telefonisch bestätigen');
        // the account may have been changed in this dialog; the confirmed data stay the same
        const next = await CasesApi.paymentStep(number, 'confirm', { seen: p.seen, finance_id: p.order.id, iban_checked: checked });
        done(next);
        return { next: code(CasePayment.one(next, p.order.id), number, done) };
      } });
  }

  return { open };
})();
