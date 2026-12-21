# BH Keys: Fachregeln

## Geheimnisse
- Benutzername, Passwort und Notiz liegen nur verschlüsselt in der Datenbank: AES-256-GCM, neue IV je Wert, Eintrag-ID,
  Besitzer und Feld als AAD. Schlüssel nur aus `BH_KEYS_KEY`; jeder Wert trägt die Schlüssel-Kennung (`key_id:…`) für eine spätere Rotation.
- Ohne Schlüssel startet die App, speichert und zeigt nichts und sagt das.
- Listen, Protokoll, Schnittstelle, Logs und Fehlermeldungen enthalten sie nie. Den Benutzernamen bekommt nur der Besitzer beim
  Öffnen eines Eintrags; Passwort und Notiz nur über `POST /api/portals/<id>/reveal` (protokolliert, nach 30 s wieder verdeckt).
- Die App ruft kein Modell auf.

## Besitz
- Ein Eintrag gehört der Person, die ihn angelegt hat. Andere Personen und Admins bekommen 404 und leere Listen.
- Wohnungen kommen aus den Finanzen (`GET /api/external/units`), gespeichert werden `unit_key` und Bezeichnung.

## Automatisches Anmelden
- `POST /api/external/portals/<id>/login {purpose}` mit App-Schlüssel und Nutzer. Geprüft: Besitzer, Schalter (Standard aus),
  laufender Versuch, Sperre, Abstand. Antwort `{state: logged_in | blocked | failed, session?}`. `session` wird nur an die
  aufrufende App durchgereicht (nie gespeichert oder protokolliert, nie mit dem Passwort darin).
- Die Zugangsdaten gehen versiegelt an das Gateway-Werkzeug `browser_login` (`sealed` = base64url(iv | tag | ciphertext),
  AAD `bh-browser-login-v1`, Schlüssel `BH_KEYS_BROWSER_KEY`, `iat` in Sekunden, `nonce` einmalig, `origins` = weitere Adressen).
  Antwort: `{state, reason, sent, session?, blockedHost?}`.
- Captcha und Code werden nie umgangen (`blocked`).

## Sperren (schützt das Portalkonto)
- Vor dem Aufruf steht „Versuch offen“ (Fingerabdruck Konto + Passwort, Protokollzeile) dauerhaft in der Datenbank. Gelöscht
  wird er nur bei `logged_in` oder `sent: false`. Ein gesendeter Versuch ohne `logged_in`, ein fehlendes `sent`, eine
  verlorene Antwort oder ein Neustart sperren also (`locked_unclear`).
- `wrong_password` (`locked_wrong_password`) und `account_locked` (`locked_account`) sperren sofort.
- Die Sperre gilt für dasselbe Passwort am selben Konto (Portal-Origin und Benutzername), auch über einen zweiten Eintrag.
  Ein anderer Benutzername ist ein anderes Konto. Aufheben: neues Passwort oder „Geprüft, erneut erlauben“
  (`POST /api/portals/<id>/unlock`, protokolliert).
- Höchstens ein Versuch je Konto gleichzeitig, mindestens 10 Minuten zwischen zwei gesendeten Versuchen (`too_soon`).
  Auch die Freigabe hebt den Abstand nicht auf.

## Weitere Adressen
- Je Eintrag höchstens 10 https-Origins ohne Pfad. Meldet der Browser `blockedHost`, fragt der Eintrag „Dieses Portal
  meldet sich über <host> an. Erlauben?“; erst der Klick (`POST /api/portals/<id>/allow-host`, nur dieser Host) übernimmt ihn.

## Ändern bei anderem Schlüssel
- Stammen gespeicherte Werte von einem anderen Schlüssel, wird Ändern abgelehnt, außer Passwort und Notiz werden ersetzt.

## Protokoll
Wann, wer (Person oder App), wofür, was, Ergebnis, fester Grundcode. Bleibt auch nach dem Löschen eines Eintrags.
