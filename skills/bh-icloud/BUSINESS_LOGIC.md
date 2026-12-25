# Business Logic: BH iCloud

## Regeln

- Jeder User nutzt nur sein eigenes Konto. Es gibt keinen geteilten Familienzugang und keine Zugangsdaten in der zentralen `.env`.
- Angenommen werden nur app-spezifische Passwörter. Das normale Apple-Passwort wird schon beim Verbinden abgelehnt und nie an Apple geschickt.
- Verbinden und Trennen macht jeder User selbst im Profil. Das Passwort geht von der Profilseite direkt ans Gateway, `bh-auth` speichert es nicht.
- Vor dem Speichern prüft das Gateway die Anmeldung bei iCloud. Nach 5 Fehlversuchen ist 15 Minuten Pause, damit Apple das Konto nicht sperrt.
- Lehnt iCloud später eine Anmeldung ab, sind weitere Versuche für 1 Stunde gesperrt oder bis der User neu verbindet. Kalender/Kontakte und Mail werden getrennt gesperrt.
- Mail-Sitzungen werden bis 90 Sekunden ohne Verkehr wiederverwendet, das Adressbuch 5 Minuten zwischengespeichert.
- Zugangsdaten gehen nur per https an `icloud.com` und per TLS an `imap.mail.me.com`. Eine Weiterleitung auf eine andere Adresse wird abgebrochen.
- Mail bleibt ungelesen: Ordner werden schreibgeschützt geöffnet (`EXAMINE`), Inhalte mit `BODY.PEEK` geholt.
- Die Apple-ID ist nicht immer die Mail-Adresse. Beim Verbinden lässt sich eine eigene iCloud-Mail-Adresse angeben, sonst gilt die Apple-ID.

## Zeiten

- Tage in `from` und `to` sind Kalendertage in Europe/Berlin, `to` zählt mit.
- Bei ganztägigen Terminen ist `end` der letzte belegte Tag, nicht wie in iCalendar der Tag danach.
- Ein Zeitraum darf höchstens 366 Tage umfassen.

## Kontakte

Das Adressbuch wird je Suche in Blöcken von 100 Karten geladen und auf dem Gateway durchsucht. Fotos werden nicht angefordert, Gruppen übersprungen. Telefonnummern werden ab 4 Ziffern verglichen.

## Fotos

Für Fotos gelten eigene Regeln, weil Apple dafür keine offizielle Schnittstelle bietet.

- Neue iCloud-Fotos sollen über den VPS kommen, nicht über den Mac. Quelle: Matti, 09.11.2026. Den Altbestand holt das Mac-Skript.
- Der Foto-Abgleich braucht anders als Kalender und Mail das echte Apple-Passwort. Es wird nur auf der Anmeldeseite im Profil eingegeben und liegt nur im Arbeitsspeicher des Containers. Die Sitzung liegt in `/srv/icloud-photos/cookies`.
- Die Anmeldeseite öffnet nur der Besitzer.
- Fotos **und Videos** werden gesichert, vom Mac wie vom VPS. Quelle: Matti, 10.11.2026.
- Der VPS holt täglich die neuesten 300 Einträge. Sein Zwischenordner behält höchstens 700 Dateien und 12 GB, Älteres geht nach dem Hochladen weg.
- Fällt der freie Platz auf dem VPS unter 6 GB, friert ein Wächter den Download ein (`docker pause`, kein Stopp, damit die Anmeldung erhalten bleibt) und lässt ihn ab 10 GB weiterlaufen.
- Videos werden beim Hochladen von der Platte gestreamt, höchstens 4 GB je Datei.
- In iCloud wird nie etwas gelöscht.
- Ein stehender Abgleich wird gemeldet: Anmeldung nötig oder letzter Upload älter als 48 Stunden. Eine Meldung je Störung an den Besitzer der Fotos, eine Erinnerung nach drei Tagen, nur zwischen 9 und 20 Uhr. Anlass: Der Dienst stand 16 Tage unbemerkt (Dezember 2026).
- Die Host-Wache gibt weder Logzeilen noch Konto- oder Dateinamen aus; an das Gateway geht nur die leere Merkerdatei.
- Der Container hat Internet, aber keinen Zugang zur Synology, zum Gateway oder zu anderen Diensten außer `bh-auth`, das seine Anmeldeseite durchreicht.
- Hochgeladen wird nur nach `/photo/iCloud-Matti`, vorhandene Dateien werden nicht überschrieben. Eine Datei alle 8 Sekunden, große Videos dauern entsprechend länger, damit die kleine Synology nicht überlastet. `nas-pause` im Familienordner stoppt das.
- Auf dem Server bleiben die neuesten 700 Dateien liegen, damit der tägliche Download sie wiedererkennt. Ältere gehen erst nach dem Hochladen weg.
