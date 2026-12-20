# BH Browser: Bekannte Grenzen

- Nur Formulare auf der Hauptseite: Felder in `iframe`s (eingebettete Formulare, Zahlungsfenster), Shadow-DOM-Komponenten und selbstgebaute Auswahlfelder ohne `input`/`select` sieht der Dienst nicht.
- Anmeldung, Captcha und Codes macht immer die Person selbst, außerhalb dieses Browsers: Der Dienst hält eine Anmeldung nicht für sie offen. Seiten mit Passwortfeld (auch eine Registrierung) gelten deshalb als „Hier musst du selbst ran“.
- Ein „Weiter“, das in Wahrheit absendet, lässt sich nicht immer erkennen. Die Erkennung läuft über Knopftext, Namen und Formulartyp; im Zweifel zählt ein Knopf als Absenden. Mehrstufige Formulare, die erst im letzten Schritt „Weiter“ heißen, aber verbindlich sind, bitte vor dem letzten Schritt von der Person prüfen lassen (Bildschirmfoto).
- DNS-Rebinding: Der Dienst prüft den Namen vor jeder Anfrage, Chromium löst ihn danach selbst noch einmal auf. Ein Angreifer mit eigenem DNS-Server könnte dazwischen auf eine private Adresse umschalten. Gegenmittel sind das eigene Netz `bh-browser-net` (nur das Gateway ist dort) und die Host-Firewall, die private Bereiche für Container sperrt.
- WebSockets sind gesperrt, Dienst-Worker blockiert, Downloads aus. Seiten, die davon abhängen, gehen nicht.
- Pro Seite wird der Text auf etwa 3.000 Zeichen gekürzt, höchstens 60 Optionen je Auswahlfeld, 40 Knöpfe. Das Bildschirmfoto reicht bis 2.400 Pixel Höhe.
- Datei-Upload höchstens 10 MB je Datei, Aufträge zusammen höchstens 15 MB.
- Höchstens 2 Kontexte zugleich: Bei Andrang wartet ein neuer Aufruf bis zu 60 Sekunden (`busy`), Aufträge warten unbegrenzt in der Warteschlange. Offene Aufträge (`waiting_user`) halten einen Kontext bis zum Leerlauf-Ende; mehr als 2 gleichzeitig wartende Aufträge verzögern also die Warteschlange bis zu 15 Minuten.
- Der Webhook erreicht nur Adressen, die der Container `bh-browser` sieht. Standardmäßig ist das nur das Netz zum Gateway; für Pings an Apps muss `BH_BROWSER_WEBHOOK_NET=1` gesetzt werden (verbindet auch `bh-apps-net`). Ein Ping geht einmal raus, ohne Wiederholung: der Aufrufer muss `browser_job_status` zusätzlich gelegentlich abfragen.
- Dienstkonten (`bh-apps`) teilen sich Sitzung und Aufträge als ein Nutzer; Apps unterscheiden sich nicht untereinander.
- Der Dienst liest keine Datei-Inhalte von Seiten (kein PDF-Viewer, keine Downloads).
