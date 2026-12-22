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
  laufender Versuch, Sperre, Abstand (Bank-Einträge: Freigabe statt Schalter). Antwort `{state: logged_in | blocked | failed, session?}` (Bank zusätzlich `awaiting_approval`, `approval_timeout`). `session` wird nur an die
  aufrufende App durchgereicht (nie gespeichert oder protokolliert, nie mit dem Passwort darin).
- Die Zugangsdaten gehen versiegelt an das Gateway-Werkzeug `browser_login` (`sealed` = base64url(iv | tag | ciphertext),
  AAD `bh-browser-login-v1`, Schlüssel `BH_KEYS_BROWSER_KEY`, `iat` in Sekunden, `nonce` einmalig, `origins` = weitere Adressen).
  Antwort: `{state, reason, sent, session?, blockedHost?}`.
- Captcha und Code werden nie umgangen (`blocked`).

## Bank (nur ansehen)
- Schalter am Eintrag, Standard aus; fehlt er in einer Änderung, bleibt er.
- Fest eingeschaltet (im Formular nicht abwählbar), wenn eine Adresse des Eintrags zu einer bekannten Bank gehört (`lib/bank-hosts.js`, breit) oder der Besitzer für dieselbe Adresse (mit oder ohne `www.`) einen anderen Eintrag mit Schalter hat.
- „Darf automatisch genutzt werden“ gibt es bei Bank-Einträgen nicht. Stattdessen erlaubt der Besitzer jede Anmeldung einzeln: Knopf „Eine Anmeldung erlauben“ (10 Minuten, genau einmal, im Protokoll `allow_login`). Nur über die Web-Oberfläche (`POST /api/portals/<id>/allow-login`), nie über `/api/external` und von keinem Werkzeug. Ohne Freigabe: `403 not_released`. Sie verfällt mit dem Versuch und bei jeder Änderung des Eintrags; ein abgelehnter Aufruf (Sperre, Abstand, `bank_busy`) verbraucht sie nicht.
- Der Auftrag geht als Version 2 mit `kind: "bank"` und `await_approval` an den Browser (dort strenge Nur-Lesen-Sitzung, höchstens 10 Minuten).
- Nur auf ausdrücklichen Aufruf mit Anlass (`purpose`, steht im Protokoll). Die App plant und wiederholt keine Anmeldung. Je Person höchstens eine Bank-Anmeldung zugleich (`bank_busy`).
- Zweistufig: Verlangt die Bank die Freigabe, antwortet der Aufruf `{state: "awaiting_approval", attempt, waitSeconds}`; dieselbe App fragt `GET /api/external/portals/<id>/login/<attempt>` bis zum Ergebnis. Die aufrufende App soll der Person sagen, dass sie jetzt in der Banking-App bestätigen muss. Die `session` wird einmal ausgegeben und nie gespeichert. Die App fragt selbst beim Browser nach (alle 3 s) und schließt den Versuch auch ohne weitere Frage ab.
- `approval_timeout`: keine Passwort-Sperre beim ersten Mal, der Mindestabstand von 10 Minuten gilt. Das zweite in Folge sperrt (`locked_approval`); eine Anmeldung oder „Geprüft, erneut erlauben“ beginnt neu zu zählen. Alle anderen Enden sperren wie unten.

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
