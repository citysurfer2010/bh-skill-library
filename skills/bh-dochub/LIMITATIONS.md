# DocHub: Grenzen

## Zugang

- DocHub bietet keine öffentlich dokumentierte Schnittstelle. Der Skill nutzt die der Webseite; wer ihn einsetzt, prüft vorher die Nutzungsbedingungen und entscheidet für sein eigenes Konto. DocHub kann den Zugang jederzeit sperren oder ändern. Dann bleibt der Weg über Drive und Gmail.
- Zugangsdaten liegen in BH Keys und in der Gateway-Umgebung, nie im Skill, Repo oder Protokoll. Die Anmeldung im Browser ist nicht enthalten; Einmalcode und Captcha kann der Skill nicht.
- Gegen eine Kontosperre wird nach 400, 401, 403 oder 422 gesperrt (Datei in der HOME des Nutzers, nur ein gesalzener Hash). Vor jedem Anmeldeversuch wird eine Pause von 30 Minuten geschrieben und erst nach Erfolg gelöscht; ist die Datei nicht schreibbar, wird nicht angemeldet.

## Live geprüft: nur Lesen

Mit echten Antworten bestätigt: Anmeldung, `document-activities` mit den Beziehungen (Dokument: `sign-request`, `owner-entity`, `document-roles`; Anfrage: `document`, `user`, `signers`; Unterzeichner: `sign-request`, `document-role`, `user`), die Statuswerte `FINALIZED`, `REJECTED`, `VOIDED` (Anfrage) und `FINALIZED`, `REJECTED`, `EMAIL_READ`, `WAITING` (Unterzeichner), das Kontingent (`paywall` ist auch bei 0 wahr), `GET documents/:id?include=…` und der PDF-Abruf.

## Noch nicht live geprüft (aus dem öffentlichen Skript der Seite abgeleitet)

**Kein schreibender Aufruf wurde je gegen DocHub ausgeführt**; er ist nur gegen einen Nachbau getestet:

- Weitere Statuswerte: `IN_PROGRESS`, `PREPARING`, `EXPIRED` (Anfrage), `UNOPENED`, `OPENED`, `MODIFIED`, `ERROR`, `BOUNCE`, `EXPIRED` (Unterzeichner), die Aktivität `SIGN_REQUEST_EXPIRED` und die Namen der übrigen Aktivitäten.
- Beim Dokument: `updated-at`, Seitenfelder (`orientation`, `crop-*`), Lage und Größe vorhandener Felder, `sign-request` in der Antwort auf das einzelne Dokument.
- Upload: Suche per Fingerabdruck (angenommen MD5), `s3-direct`, Upload zum Speicher (`upload.production.dochub.com`, ohne Cookies), `import-source-file-tasks`.
- `document-roles/create-with-emails`, `formfields/create-many` (Feldarten `dhSignature`, `dhAutoDate`; Koordinaten in Punkten ab unten links).
- `sign-requests/create-with-document-roles`, `resend-email` (angenommen mit `id`, `signer_id`), `<id>/void`.
- Kopfzeilen für schreibende Anfragen (`x-xsrf-token`, `x-csrf-token`).

## Bestätigung vor Versand

- Zottel zeigt vor `send`, `remind`, `void` eine Karte mit der Vorschau des Servers. **Andere Gateway-Clients** (z. B. ein Coding-Assistent mit Gateway-Zugang) bekommen nur die Vorschau: Mit `confirm` lehnt das Gateway diese drei Werkzeuge ab, wenn der Aufruf nicht über eine App der Plattform kommt.

## Fachlich

- Felder sind ein Vorschlag aus dem PDF-Text: eingescannte Seiten haben keinen Text, die Lage immer in DocHub prüfen.
- Gelesen werden die letzten 75 Vorgänge (3 Seiten), aus Gmail höchstens 60 Mails. Älteres erscheint nicht; `send` weist dann in der Vorschau darauf hin, `remind` und `void` gehen nicht.
- Der Stand kommt nur aus der aktuellen Anfrage des Dokuments. Unbekannte Werte heißen „unbekannt“ und sperren `send`, `remind`, `void`.
- Teilen sich mehrere Personen Nachname oder Rolle und die Zeile nennt keinen Vor- und Nachnamen, gibt es dort kein Feld.
- Aus Gmail zählt nur der Absender `no-reply@dochub.com`; eine Fälschung, die der Mailserver nicht als `dmarc=fail` kennzeichnet, ist nicht erkennbar.
- „Schon abgelegt“ zeigt die Vormerkung am Drive-File oder ein DMS-Dokument mit dem Titel `…_Signed`; dann meldet `collect` nur. Ein zweites Dokument mit gleichem Titel muss von Hand ins DMS. Ebenso wird eine nach dem Ablegen gescheiterte Verknüpfung nicht nachgeholt.
- Ins DMS nur PDF bis 8 MB. „Vertrag (DMS)“ wird nur bei Mietverträgen und nur gesetzt, wenn das Feld leer ist.
- Die rechtlichen Hinweise sind keine Rechtsberatung und hängen an Stichworten.
- Ein `check` gilt einmal (Erinnerung: einmal je Tag). Lehnt DocHub eindeutig ab (4xx), ist er wieder frei; bei unklarer Antwort bleibt er gesperrt.
- In allen Ausgaben steht statt der E-Mail-Adresse des Kontos „Kontoinhaber“, auch wenn sie Empfänger ist; das Passwort wird immer entfernt.
