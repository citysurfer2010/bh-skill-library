# Business Logic: BH Browser

- Zentraler Dienst für alle (26.12.2026): jede App und jeder angemeldete Nutzer bekommt `browser_*` über das Gateway (`servers.json`: Server `browser` ohne `users`-Liste, für Dienstkonten `services: ["bh-apps"]`). Der Dienst kennt keine App-Logik, nur Seiten, Felder, Schritte und Freigabe.
- Nichts geht ohne ausdrückliche Freigabe raus. Lesen, Ausfüllen und „Weiter“ laufen frei. Alles, was absendet, bestellt, bezahlt, kündigt, bestätigt oder verbindlich macht, lehnt `browser_click` ab; dafür gibt es nur `browser_submit`. Ein Aufrufer ruft es erst, wenn die Person diese Seite ausdrücklich freigegeben hat (Zottel: Karte mit Bildschirmfoto und Werten, Klick auf „Absenden“). `expectUrl` verhindert, dass nach der Freigabe eine andere Seite abgeschickt wird.
- Aufträge halten immer vor dem Absenden an. `submit` ist kein Schritt eines Auftrags. Ein Auftrag endet im Zustand `waiting_user` mit `reason: submit` (ausgefüllt, wartet auf Freigabe), oder `login`, `captcha`, `code` („Hier musst du selbst ran“).
- Anmeldung, Captcha, SMS- oder TAN-Code erkennt der Dienst und macht nicht weiter. Passwörter gibt er nur über `browser_login` ein; `browser_fill` lehnt Passwortfelder weiter ab, gelesen werden sie nie.
- Je Nutzer eigene Sitzung und eigene Aufträge; ein Nutzer sieht nie die eines anderen. Dienstkonten (`bh-apps`) zählen als ein Nutzer.
- Höchstens 2 Browser-Kontexte zugleich (ein Chromium-Prozess), der Rest wartet in der Warteschlange. Leerlauf 15 Minuten, danach ist die Seite zu (Auftrag `expired`). Ergebnisse bleiben 7 Tage. Ein Neustart markiert laufende Aufträge als abgebrochen, wartende bleiben.
- Adressen: nur http/https, nie privates Netz (localhost, 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, ::1, fc00::/7, fe80::/10), auch nicht nach Weiterleitung oder über einen Namen, der dorthin zeigt. Downloads im Browser selbst sind aus, Dateien gibt es nur über `browser_download`.

## Anmeldung in Portalen (`browser_login`)

- Zugangsdaten kommen nur versiegelt von BH Keys: `sealed` = base64url(iv[12] | tag[16] | ciphertext), AES-256-GCM mit `BH_KEYS_BROWSER_KEY` (32 Byte), AAD `bh-browser-login-v1`, Klartext `{v:1, id, user, origin, origins?, url, username, password, iat, nonce}`. 60 Sekunden gültig (`iat` in Sekunden oder Millisekunden), `nonce` einmalig (auch über Neustarts), `user` muss der Aufrufer sein.
- Nur `origin` und die optionale Liste `origins` (https, höchstens 10, zum Beispiel ein API-Host oder `portal.` neben `login.`) dürfen das Passwort bekommen und Ziel nach dem Login sein. Bei https gelten `www.name` und `name` als gleich. Gleiche Hauptdomain allein erlaubt nichts.
- Ab der ersten Eingabe gehen nur Skripte, Stile und Schriften ohne Passwort an andere Hosts. Geprüft werden Adresse, Inhalt und Kopfzeilen (auch Basic). Das Passwort wird höchstens einmal gesendet, nie in einer Adresse und nie bei 307/308.
- Auf die Felder wird bis zu 15 Sekunden gewartet. Höchstens ein Versuch je Aufruf; auf einen freien Platz wartet die Anmeldung höchstens 15 Sekunden, insgesamt höchstens 90.
- `logged_in` gibt es nur mit Beleg: Anfrage mit dem Passwort beantwortet, Maske 1,5 Sekunden weg (ein gesperrtes Feld zählt als Maske) und ein Zeichen: neuer Abmelden-Knopf (ganzer Text „Abmelden“, „Ausloggen“, „Logout“, „Sign out“), neue Adresse oder neues Sitzungs-Cookie.
- Fehlertexte zählen nur, wenn sie vor dem Klick nicht da waren.

Antwort: `{state, reason?, sent, session?, blockedHost?}`. `sent`: Das Passwort kann beim Portal angekommen sein. `session`: nur bei `logged_in`. `blockedHost`: bei `origin_mismatch`, wenn bekannt; bei `unknown`, wenn ein fetch/XHR ohne Passwort an einen nicht erlaubten Host derselben Hauptdomain verworfen wurde (nur ein Hinweis, erlaubt wird nichts).

| state | reason |
|---|---|
| `logged_in` | keiner |
| `blocked` | `captcha`, `code` (macht die Person selbst) |
| `failed`, Portal hat geantwortet | `wrong_password` (401/403 oder neuer Fehlertext bei stehender Maske), `account_locked`, `portal_error` (429, 5xx, Wartung), `unknown` (kein Beleg, Zeitablauf) |
| `failed`, Seite oder Schutz | `no_form`, `origin_mismatch`, `insecure_form`, `double_send`, `unreachable`, `error` |
| `failed`, ohne Seitenaufruf | `not_configured`, `invalid_seal`, `expired`, `replay`, `wrong_user`, `invalid_url`, `not_https`, `blocked_address`, `busy` |

## Portalsitzung

- Getrennt von der Formular-Sitzung (ein wartendes Formular bleibt offen), je Nutzer eine. `browser_read`, `click`, `open`, `screenshot`, `close` und `download` erreichen sie nur mit `session`; ohne `session` wirken sie auf die Formular-Sitzung.
- Nur ansehen: Links, Reiter, Seitenwahl und Knöpfe zum Öffnen, Anzeigen, Herunterladen, Weiter, Zurück. „Weiter“ und „anzeigen“ nur als ganzes Wort. Nie Felder oder Checkboxen, nichts Absendendes oder Änderndes (auch „einrichten“, „erteilen“, „Schaden“); PUT, PATCH und DELETE sind gesperrt. `browser_open` geht nur auf Adressen des Portals. `browser_read` liefert zusätzlich `links`.
- Klickbare Elemente ohne Rolle (Zeigefinger-Cursor, `onclick`, `tabindex`, `aria-expanded`, `summary`) stehen mit Beschriftung bis 200 Zeichen bei `buttons` (höchstens 80). Eine Zeile trägt nur ihren eigenen Text, ohne enthaltene Knöpfe, Unterzeilen und ohne Größe und Datum eines Dokuments darin; ein Dokumentname in der Zeile steht einzeln da. Im Portal öffnet `browser_click` sie nur, wenn sie wie ein Ordner oder Aufklapper aussehen: Text endet auf „(Zahl)“, `aria-expanded` oder `summary`, und nichts deutet auf Ändern. Dieselbe „(Zahl)“-Regel gilt für echte Knöpfe (`button`, `role=button`) außerhalb von Formularen. Die „(Zahl)“-Regel gilt nicht, wenn Text, `aria-label`, `title`, `name` oder `id` eine Tätigkeit als ganzes Wort nennen (teilen, freigeben, hochladen, senden, unterschreiben, signieren, löschen, genehmigen, bestätigen, zustimmen, ablehnen, abstimmen, bezahlen, beauftragen, kündigen, als gelesen markieren u. a.).
- Blättern: Seitenzahlen, „‹“, „›“, „«“, „»“, „Weiter“, „Nächste“ als Link mit `#` oder Skript sind klickbar, wenn sie in einer Seitennavigation stehen (`nav`, `.pagination`, `role=navigation` oder Nachbarn sind Zahlen); ebenso ein reiner Link „Einträge pro Seite“. Sie stehen mit `ref` bei `links`/`buttons`.
- `links`: bis 500, ein Symbol-Link entfällt, wenn ein beschrifteter auf dieselbe Adresse zeigt; `linksTotal` nennt die Gesamtzahl, wenn gekappt wurde. Adressen über 500 Zeichen fehlen (`ref` geht trotzdem).
- Das Passwort steht in keiner Antwort, keinem Protokoll und keiner Datei; zeigt das Portal es an, wird es vor dem Kürzen geschwärzt und es gibt kein Bildschirmfoto. Protokolliert wird nur `login <id> <state> <reason>`.
- **Pflicht des Aufrufers:** nach der Arbeit `browser_close {session}` aufrufen. Ohne das endet die Portalsitzung nach 3 Minuten Leerlauf (Formular-Sitzungen: 15 Minuten). Keine dauerhaften Cookies; eine neue Anmeldung ersetzt die Sitzung.

## Herunterladen (`browser_download`)

- Nur mit `session`, solange die Seite auf dem Portal ist. `url`: nur Portal-Origins. `ref`: Link oder erlaubter Knopf der Portalseite, darf auf den Datei-Host führen.
- Nur für `browser_download` auch Formularknöpfe, deren ganzer Text „Herunterladen“, „Download“, „PDF öffnen“ oder „PDF anzeigen“ ist, wenn das Formular keine sichtbaren Eingabefelder hat und nichts auf Ändern oder Absenden deutet.
- Für `browser_download` auch Knöpfe, deren Text einen Dateinamen mit Endung pdf, jpg, jpeg, png, tif oder tiff enthält („Abrechnung.pdf 14.10.2026 69 KB“), wenn nichts auf Ändern, Senden, Unterschreiben oder Hochladen deutet und kein Formular mit Eingabefeldern dazugehört. Öffnet der Klick statt eines Downloads eine Vorschau (blob:, neuer Tab, eingebettetes PDF, Dialog mit eigenem Herunterladen-Knopf), kommt die Datei von dort; der Dialog wird mit Escape geschlossen.
- Nach dem Klick zählt nur, was wirklich PDF oder Bild ist: eine Antwort auf den Abruf (auch nach mehreren Weiterleitungen), base64 oder data: in einer JSON- oder Text-Antwort, ein Blob, ein neuer Tab. Alles andere geht unverändert an die Seite, gewartet wird weiter. Jede Weiterleitung wird wie eine neue Adresse geprüft; die Antwort eines fremden Ursprungs sieht die Seite nur, wenn der sie freigibt. Ohne brauchbaren Namen in `content-disposition` heißt die Datei wie auf dem Knopf.
- Kommt keine Datei, nennt die Fehlermeldung höchstens sechs Antworten (Methode, Status, Typ, Größe, Host) und ob Blob, neuer Tab, Dialog oder Download entstanden sind, ohne Pfade und Inhalte.
- Nur PDF und Bilder (PNG, JPEG, GIF, TIFF, WEBP, HEIC), nach Inhalt geprüft, bis 10 MB (im Strom begrenzt, auch bei POST), nur https zu öffentlichen Adressen.

## Beispiel für eine andere App (Aufruf über das Gateway)

Sofort, mit Warten (kurze Formulare):

```
browser_open        {"url": "https://www.beispiel.de/formular"}
browser_fill        {"fields": [{"label": "Vorname", "value": "Erika"}, {"label": "Geburtsdatum", "value": "05.03.1980"}, {"label": "Land", "value": "Deutschland"}]}
browser_click       {"text": "Weiter"}
browser_read        {}
# Person zeigt Bildschirmfoto und Werte (browser_screenshot), sagt „Absenden“:
browser_submit      {"ref": "f9", "expectUrl": "https://www.beispiel.de/formular/schritt2"}
```

Im Hintergrund (der Aufrufer muss nicht warten):

```
browser_job_start   {"goal": "Nachsendeauftrag", "webhookUrl": "http://meine-app:3000/hook",
                     "steps": [{"op": "open", "url": "https://www.beispiel.de/formular"},
                               {"op": "fill", "fields": [{"label": "Vorname", "value": "Erika"}]},
                               {"op": "click", "text": "Weiter"}]}
→ {"jobId": "9f2c…", "state": "queued"}
browser_job_status  {"jobId": "9f2c…"}
→ {"state": "waiting_user", "reason": "submit", "message": "Wartet auf Nutzer: …", "page": {…Felder, Knöpfe…}, "screenshot": {"mime": "image/png", "base64": "…"}}
browser_submit      {"jobId": "9f2c…", "ref": "f9"}     # erst nach Freigabe der Person
```

Felder lassen sich in Aufträgen über `label` (Teil des Beschriftungstextes) ansprechen, weil die `ref`-Werte erst beim Lesen entstehen. Der Webhook bekommt nur `{jobId, user, state, reason}`; Einzelheiten holt der Aufrufer mit `browser_job_status`.
