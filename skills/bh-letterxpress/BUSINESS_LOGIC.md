# Business Logic: Briefversand

- Ablauf (Matti 08.12.2026): Brief als Google Doc mit PDF (`google_docs_createLetter`, `pdf: true`), dann `post_letter` in Zottel. Zottel holt das PDF aus Drive (`google_drive_pdfBytes`), lässt LetterXpress es im Testmodus lesen (Anschrift, Seiten), fragt Preis und Guthaben ab und zeigt eine Karte. Erst „Per Post senden“ überträgt im Live-Modus.
- Standard: Schwarz-Weiß, einseitig, national. Einschreiben Einwurf (`r1`) für Kündigungen und Fristen vorschlagen, Einschreiben mit Übergabe (`r2`) nur auf Wunsch; Einschreiben gibt es nur innerhalb Deutschlands.
- Preise am 08.12.2026: Standardbrief 1 Seite 0,96 €, 2 Seiten beidseitig als Einschreiben Einwurf 5,06 € (inkl. Porto und MwSt.).
- Reicht das Guthaben nicht, sagt es die Karte; aufgeladen wird im LetterXpress-Kundenbereich.
- Nach dem Senden 15 Minuten stornierbar (`letterxpress_cancel_job`), danach nicht mehr.
