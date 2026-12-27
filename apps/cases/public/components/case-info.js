'use strict';
/** The small "i" next to a heading: what this box is for, why it helps and what happens. Opens and closes a short text below the heading. */
window.CaseInfo = (() => {
  const TEXT = {
    about: 'Ein paar Sätze, worum es geht und was erreicht werden soll. So ist der Vorgang auch nach Monaten sofort verständlich.',
    tasks: 'Alles, was in diesem Vorgang noch zu erledigen ist, das Dringendste zuerst. Direkt hier ausführen, abhaken oder mit Begründung ablehnen. Dieselben Aktionen stehen auf der Startseite „Aktionen“.',
    payment: 'Bereitet eine Überweisung vor, zum Beispiel für eine Rechnung oder ein Guthaben. Du prüfst die Angaben und scannst den QR-Code mit deiner Banking-App. Die App überweist nie selbst.',
    mails: 'Briefe und E-Mails zu diesem Vorgang. Steht die Vorgangsnummer im Betreff, werden Antworten automatisch hier abgelegt. Neue Schreiben entstehen in BH Versand. Vorbereitete E-Mails sendest du direkt unter „Was ist zu tun?“.',
    costs: 'Halte fest, was dieser Vorgang kostet: Handwerker, Anwalt, Material, auch Erstattungen. Du siehst dann die Summe und was noch offen ist. Hier wird nichts bezahlt, dafür gibt es „Zahlung vorbereiten“. Bei Reparaturen prüft BH Immobilien mit diesen Angaben, ob der Mieter die Kosten übernimmt.',
    docs: 'Was für diesen Vorgang gebraucht wird. Abhaken, sobald es da ist, oder gleich den Beleg verknüpfen. Sind alle Punkte erledigt, schlägt die App den nächsten Status vor.',
    files: 'Alle Dokumente zu diesem Vorgang aus BH DMS und Drive. Ein Klick öffnet das Dokument. Anhänge von E-Mails kommen von selbst dazu, sobald sie zugeordnet sind. Auch die Belege aus der Liste der Unterlagen stehen hier. Entfernen löst nur die Verbindung, gelöscht wird nichts.',
    subs: 'Teile einen großen Vorgang in kleinere mit eigener Frist und eigenem Status. Der Hauptvorgang zeigt, wie viele davon erledigt sind.',
    followups: 'Legt einen neuen Vorgang an, der sich aus diesem ergibt. Wohnung und Mieter werden übernommen, beide bleiben verknüpft.',
    links: 'Verbindet den Vorgang mit Wohnung, Kontakten, E-Mails oder anderen Vorgängen. So findest du alles an einer Stelle. Entfernen löst nur die Verbindung, gelöscht wird nichts.',
    note: 'Für Absprachen, Telefonate und Gedanken. Mieter und Firmen sehen die Notiz nie. Sie steht danach im Verlauf und lässt sich nicht mehr ändern.',
    history: 'Was in diesem Vorgang wann passiert ist und wer es gemacht hat, das Neueste zuerst. Der Verlauf schreibt sich von selbst.',
    main: 'Wie weit der Vorgang ist, wer als Nächstes dran ist und bis wann. Die Frist ist der späteste Tag. Ab der Wiedervorlage steht der Vorgang unter „Meine“ in einer eigenen Gruppe. Geändert wird erst mit „Bearbeiten“ und „Speichern“.',
    details: 'Stammdaten des Vorgangs. Die Art bestimmt, welche Felder, Schritte und Fristen es gibt. Geändert wird erst mit „Bearbeiten“ und „Speichern“.',
  };

  /** A heading with its "i". html may hold more than plain text (already escaped). */
  const head = (html, key, name = html) => `<span class="cs-h"><h3>${html}</h3><button type="button" class="cs-info" data-info="${key}" aria-expanded="false" aria-label="${CaseUI.esc(`Was bedeutet „${name}“?`)}"><span aria-hidden="true">i</span></button></span>`;

  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-info]'); if (!b) return;
    const line = b.closest('.cs-title-row') || b.closest('.cs-h'); const open = line.nextElementSibling;
    if (open?.classList.contains('cs-info-text')) { open.remove(); b.setAttribute('aria-expanded', 'false'); return; }
    const p = Object.assign(document.createElement('p'), { className: 'cs-info-text', textContent: TEXT[b.dataset.info] });
    p.setAttribute('role', 'status');
    line.after(p); b.setAttribute('aria-expanded', 'true');
  });

  return { head };
})();
