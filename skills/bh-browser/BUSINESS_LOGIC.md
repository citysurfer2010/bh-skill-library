# Business Logic: BH Browser

- Zentraler Dienst für alle (26.12.2026): jede App und jeder angemeldete Nutzer bekommt `browser_*` über das Gateway (`servers.json`: Server `browser` ohne `users`-Liste, für Dienstkonten `services: ["bh-apps"]`). Der Dienst kennt keine App-Logik, nur Seiten, Felder, Schritte und Freigabe.
- Nichts geht ohne ausdrückliche Freigabe raus. Lesen, Ausfüllen und „Weiter“ laufen frei. Alles, was absendet, bestellt, bezahlt, kündigt, bestätigt oder verbindlich macht, lehnt `browser_click` ab; dafür gibt es nur `browser_submit`. Ein Aufrufer ruft es erst, wenn die Person diese Seite ausdrücklich freigegeben hat (Zottel: Karte mit Bildschirmfoto und Werten, Klick auf „Absenden“). `expectUrl` verhindert, dass nach der Freigabe eine andere Seite abgeschickt wird.
- Aufträge halten immer vor dem Absenden an. `submit` ist kein Schritt eines Auftrags. Ein Auftrag endet im Zustand `waiting_user` mit `reason: submit` (ausgefüllt, wartet auf Freigabe), oder `login`, `captcha`, `code` („Hier musst du selbst ran“).
- Anmeldung, Captcha, SMS- oder TAN-Code erkennt der Dienst und macht nicht weiter. Passwörter gibt er nie ein (Passwortfelder werden weder gelesen noch gefüllt).
- Je Nutzer eigene Sitzung und eigene Aufträge; ein Nutzer sieht nie die eines anderen. Dienstkonten (`bh-apps`) zählen als ein Nutzer.
- Höchstens 2 Browser-Kontexte zugleich (ein Chromium-Prozess), der Rest wartet in der Warteschlange. Leerlauf 15 Minuten, danach ist die Seite zu (Auftrag `expired`). Ergebnisse bleiben 7 Tage. Ein Neustart markiert laufende Aufträge als abgebrochen, wartende bleiben.
- Adressen: nur http/https, nie privates Netz (localhost, 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, ::1, fc00::/7, fe80::/10), auch nicht nach Weiterleitung oder über einen Namen, der dorthin zeigt. Downloads sind aus.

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
