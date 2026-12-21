# Zottel: Bekannte Grenzen

- Der Live-Modus fehlt, bis `BH_GEMINI_API_KEY` in der `.env` liegt.
- Routinen laufen zur vollen Minute mit bis zu einer Minute Verzögerung. Fällt der Container aus, läuft eine verpasste Routine beim Start einmal nach, nicht für jeden verpassten Termin.
- Eine Uhrzeit in der Stunde der Zeitumstellung im Frühjahr gibt es nicht; die Routine läuft dann eine Stunde früher.
- Ob zwei Korrekturen dasselbe meinen, entscheidet das Sprachmodell über die Nummer der offenen Regel.
- Routinen schlägt Zottel nur im Gespräch vor; ein Muster über mehrere Tage erkennt er noch nicht selbst.
- Nach einem Neustart antwortet Zottel nicht selbst weiter, er meldet die Unterbrechung und wartet auf „weiter“ (nur Gespräche der letzten 24 Stunden).
- Die Liste häufiger Werkzeuge ist fest (`COMMON` in `lib/agent-tools.js`), nach neuer Messung anpassen.
- Lesen und Ändern werden über Wortlisten unterschieden. Im Zweifel erscheint eine Karte.
- `BH_ACT_AS_SECRET` steht allen Apps im Container `bh-apps` offen. Das ist vertretbar, weil dort nur Admins ausrollen, und wäre mit einem eigenen Container sauberer.
- Der Gateway-Name eines Users kommt aus dem Teil vor dem @ der E-Mail. Bei einem Namen wie `anna-2` passt das nicht.
- Ablage in Drive (15.12.2026): `property_folder` fragt den Google-Skill (`drive_filing_target`), der nur den festen Ordneraufbau der Immobilien kennt; abweichende Unterordner in älteren Immobilien findet es über Stichworte, sonst meldet es, was fehlt. Jahresordner legt Zottel nicht von selbst an (`create` wird nicht gesetzt); die Wurzelordner stehen im Skill (`drive_places`), nicht mehr in Zottels `drive-places.json`. `file_attachment` legt nur Mail-Anhänge ab (bis 25 MB), keine Uploads aus dem Chat; Dateien in Drive verschiebt Zottel weiter mit einer eigenen Karte.
- Online-Formulare (20.12.2026): Zottel kommt nur so weit wie der zentrale Browser (`skills/bh-browser/LIMITATIONS.md`): keine Formulare in `iframe`s, keine Anmeldung. Dateien gehen nur als PDF oder Google-Dokument aus Drive (`google_drive_pdfBytes`). Der Webhook des Browsers wird noch nicht genutzt, Zottel fragt den Stand von Aufträgen selbst ab.
- Fotos als PDF: keine Perspektivkorrektur, die Ecken schätzt das Sprachmodell; Fotos bleiben 7 Tage im Gespräch.
