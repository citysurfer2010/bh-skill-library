# BH Keys: Bekannte Einschränkungen

| Priorität | Modul | Offener Punkt |
|---|---|---|
| Wichtig | Schnittstelle | Der App-Schlüssel (act-as) ist allen Apps gemeinsam: jede App kann für jede Person Metadaten lesen und bei eingeschaltetem Schalter eine Anmeldung auslösen und mit der zurückgegebenen `session` die Unterlagen im Portal lesen (nie das Passwort sehen). `x-app-name` im Protokoll ist eine Selbstauskunft |
| Wichtig | Sicherung | Die Nachtsicherung enthält `.env` (Schlüssel) und Datenbank im selben verschlüsselten Archiv: wer dessen Schlüssel hat, kann alles lesen |
| Wichtig | Schlüssel | Rotation ist nur vorbereitet (`key_id`), ein Umschlüssel-Skript fehlt. Ein neuer `BH_KEYS_KEY` macht alle Einträge unlesbar und hebt die Sperren auf |
| Wichtig | Sicherung | Gelöschte Einträge und alte Passwörter bleiben bis zu 14 Tage in den alten Nachtsicherungen |
| Wichtig | Anzeigen | Vor „Anzeigen“ und „Kopieren“ gibt es keine zweite Bestätigung: wer eine offene Portal-Sitzung übernimmt, kann die eigenen Passwörter abrufen (jeder Abruf steht im Protokoll) |
| Wichtig | Plattform | Wer Root auf dem Server oder Docker-Zugriff hat, kann Schlüssel und Datenbank lesen. `setup-keys.sh` nach `setup-apps.sh` erneut ausführen, wenn sich Gateway-Token oder act-as-Schlüssel geändert haben |
| Später | Anmelden | Ein gesendeter Versuch ohne Erfolg sperrt auch bei harmlosen Ursachen (Captcha nach dem Absenden, Störung des Portals); dann von Hand freigeben |
| Später | Schnittstelle | Kein eigenes MCP-Werkzeug für die Metadaten; andere Apps nutzen `/api/external/portals` |
| Später | Oberfläche | Kein Knopf „Anmeldung testen“; auf dem Handy liegen weitere Spalten rechts (waagerecht scrollen) |
| Später | Kopfzeilen | CSP erlaubt Inline-Styles (`style-src 'unsafe-inline'`), Skripte nur per Hash |
| Später | Passwörter | Die Zwischenablage wird nach dem Kopieren nicht geleert |
