# BH Versand: Grenzen

| Grenze | Folge |
|---|---|
| PDF bis 4 MB je Datei, 8 MB je Sendung, höchstens 5 (Gateway 16 MB, base64) | Größeres vorher verkleinern |
| Per Post nur ein PDF und eine Anschrift je Sendung | Anlagen ins Hauptdokument, je Anschrift eine Sendung |
| Eine formatierte E-Mail geht nur als HTML raus, ohne zusätzliche Textfassung | `google_gmail_send` nimmt genau einen Text; eine zweite Fassung bräuchte eine Änderung am Werkzeug |
| `google_gmail_send` kann keine eigene Kopfzeile setzen | Die Kennung `bhv…` steht im Dateinamen des Anhangs; „Nachsehen“ sucht `in:sent filename:<Kennung>` |
| `letterxpress_jobs` liefert die letzten 30 Aufträge | „Nachsehen“ findet einen sehr alten Brief nicht: beim Anbieter selbst prüfen |
| Unzustellbare E-Mails werden nicht erkannt | „Gesendet“ heißt: Gmail hat die Mail angenommen. Eine Rückläufer-Mail steht nur im Postfach; dort nachsehen und per Post nachsenden |
| Ein angehaltener Brief zählt ohne Zeitgrenze gegen das Guthaben, auch wenn er nach 45 Tagen nicht mehr nachgeladen wird | Beim Anbieter prüfen, sonst stornieren |
| Nach einer Freigabe wird vor dem neuen Versand nicht noch einmal gesucht | Kommt der frühere Versuch erst danach an, zeigt es erst „Nachsehen“ bei einem unklaren neuen Versuch |
| Porto eigener Briefe wird 30 Minuten lang selbst abgezogen (`lib/postage.js`) | Nach einer Aufladung in dieser Zeit zeigt die App eher zu wenig (auch schon gebuchtes Porto wird noch abgezogen) |
| Ein angehaltener Brief (`hold`) wird nur über die letzten 30 Aufträge und 45 Tage nachgeladen | Sonst beim Anbieter prüfen |
| Guthaben wird nicht reserviert | Ein Brief aus anderer Quelle (z. B. Zottel) zwischen Prüfung und Senden kann es aufbrauchen; der Anbieter hält die Sendung dann zurück |
| Normale Briefe melden keine Zustellung | „Zugestellt“ nur, wenn der Anbieter es für die Sendung meldet |
| Das DMS kennt keine Fassungen | Bei Zustellung ein zweiter Versandnachweis |
| Vertrauen in die Kopfzeilen des Auth-Proxys (wie die anderen Apps) | Die App darf nur über den Proxy erreichbar sein |
| „Gültig bis“ setzt nur die anlegende App und ist in der Oberfläche nicht zu sehen; die Ablehnung kommt beim Versenden | Bei E-Mail schon raus und Brief offen: nach Ablauf geht der Brief nicht mehr raus, dann von Hand |
| Kein Formular zum Anlegen in der Oberfläche | Anlegen über Skill oder Schnittstelle |
| Aufladelink und Zahlungsarten stehen fest in `public/components/dispatch-credit.js` (Anbieterseiten, gelesen 22.12.2026) | Ändert der Anbieter etwas, dort nachziehen |
| Staffel-Erinnerung: eine Sendung je Mietverhältnis und Stufenbeginn; eine verworfene oder nach Fehlschlag inhaltlich veraltete wird nicht neu angelegt | Dann selbst schreiben (Brief oder E-Mail) |
