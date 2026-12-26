# Business Logic: BH NAS

## Zugang

- Jeder User sieht mit dem eigenen Synology-Konto genau das, was dieses Konto darf. Zugangsdaten nur in der `.env` des Users auf dem Gateway. Quelle: Matti, 09.11.2026.
- Die Slideshow läuft als eigener Server `photos`, nutzt Mattis Konto und ist nur für den Dienst `bh-apps` freigegeben. Die Bilddaten erscheinen nie in einem Werkzeug-Ergebnis und gehen nie an ein Sprachmodell.

## Slideshow

- Quellen sind dieselben wie beim Gesichtsindex (`BH_FACES_SOURCES` in der `.env`, Skill `bh-faces`): die Alben in `/Bilder` (Matti, 09.11.2026) und die iCloud-Mediathek mit Monaten als Alben (Matti, 06.12.2026). Ohne Eintrag gilt nur `/Bilder`. Alben aus weiteren Quellen bekommen eigene Kennungen, damit sich Namen nicht überschneiden.
- HEIC-Fotos (iPhone) zeigt die Slideshow auch (Matti, 06.12.2026). Tizen 5.5 kann kein HEIC, deshalb wandelt der abgeschottete Analyse-Container von `bh-faces` sie auf dem Server in ein aufrecht gedrehtes JPEG um, höchstens 3840 × 2160 Pixel (Auflösung des Beamers). JPEG-Dateien gehen wie bisher unverändert durch. PNG bleiben draußen, das sind meist Bildschirmfotos.
- Lässt sich ein Bild nicht umwandeln, wird es übersprungen, nie als HEIC geschickt.
- Album heißt: Ordner, dessen Name mit einer Jahreszahl beginnt. Ungeordnete Sammlungen (`Kind1_Unsortiert`, `Partnerfotos`, `entwickeln_…`) und Systemordner (`#recycle`, `#Backup_Handyupload`, `.TemporaryItems`) bleiben draußen.
- Man wählt ein einzelnes Album, ein Jahr oder „Alle Alben“. Quelle: Matti, 09.11.2026.
- Keine doppelten Bilder: Dieselbe Dateigröße zählt innerhalb eines Laufs als dasselbe Bild, auch über Alben hinweg. Serienbilder (höchstens 5 Sekunden und 3 % Größe auseinander) werden auf eines reduziert. Quelle: Matti, 09.11.2026. Dazu fallen die Kopien weg, die der Gesichtsindex als Doppelte erkannt hat (gleiches Bild in anderer Quelle oder Auflösung); gezeigt wird die behaltene Kopie mit den meisten Pixeln.
- Passende Auswahl: Ein einzelnes Album zeigt höchstens 60 Bilder, gleichmäßig über das Album verteilt. „Alle Alben“ nimmt 12 Bilder je Album und geht alle Alben in zufälliger Folge durch, bevor eines wieder drankommt.
- Dateien unter 150 KB sind meist Vorschauen und bleiben draußen.
- Ein Bild steht standardmäßig 8 Sekunden, einstellbar von 4 bis 20 Sekunden. Quelle: Matti, 09.11.2026. Geholt wird immer nur das nächste, die Synology wird also geschont. Ohne laufende Slideshow gibt es keine Bildabrufe.
- Die Albenliste wird alle 6 Stunden neu gelesen.

## Zustand der Synology

- `nas_health` ist nur lesend und läuft nur auf Abruf.
- Warnungen: Status von Volume, Speicherpool oder Festplatte nicht normal, Volume ab 85 % voll, Festplatte ab 55 °C, Übertemperatur des Geräts, kein Hyper-Backup-Auftrag.
- Ein verfügbares Update ist ein Hinweis, keine Warnung. Updates und andere Änderungen passieren nur auf ausdrückliche Anweisung. Quelle: Matti, 09.11.2026.

## Bilderschauen

Quelle: Matti, 25.12.2026. Der Server `photoshows` findet Ereignisse und verwaltet eigene Schauen; gespielt wird über `photos`.

- Grundlage ist der Fotoindex von `bh-faces` (Aufnahmezeit, Ort, Zahl der Gesichter), nur lesend. Doppelte Fotos sind dort schon aussortiert.
- **Reise:** mindestens 3 Tage und 20 Fotos, mehr als 60 km von zu Hause. Zu Hause ist, wo im jeweiligen Jahr an den meisten Tagen fotografiert wurde. Ein Tag zu Hause beendet die Reise, bis zu 2 Tage ohne Fotos nicht.
- **Skiurlaub:** Reise von Dezember bis April in über 900 m Höhe; ab 5 Tagen genügen 3 Fotos über 900 m an 2 verschiedenen Tagen. **Sommerurlaub:** Reise ab 5 Tagen mit Beginn von Juni bis September. Alles andere heißt **Reise**, auch ein Wochenende im Sommer. Quelle: Matti, 26.12.2026.
- **Ort einer Reise:** wo die meisten Fotos entstanden (erst die Gegend, dann der Ort darin); beim Skiurlaub der Ort der Fotos über 900 m. Eine Rundreise im Ausland heißt nach dem Land, im Inland nach diesem Ort. Stadtteile und Vororte zählen als ihre Großstadt. Quelle: Matti, 26.12.2026.
- **Weihnachten:** 24. bis 26.12. mit mindestens 8 Fotos. **Familienshooting:** Album mit „Shooting“ im Namen.
- Alte Alben ohne Ort werden am Namen erkannt (Skifahren, Winterurlaub, Urlaub, Reise, Weihnachten oder ein Reiseziel: Land, Meer, große Stadt im Ausland). Reisen brauchen auch hier 20 Fotos. Album und Handyfotos desselben Monats und derselben Art sind ein Ereignis.
- Ereignisse mit weniger als 8 Fotos erscheinen nur in der Reihe, nicht einzeln.
- Ab zwei Ereignissen einer Art entsteht eine Reihe über alle Jahre. Je Ereignis kommen höchstens 10 bis 15 Fotos hinein, insgesamt höchstens 200.
- Auswahl: gleichmäßig über das Ereignis verteilt, je Abschnitt das Foto mit den meisten Gesichtern; auf Reisen zeigt jedes dritte Bild die Umgebung. Gezeigt wird nach Aufnahmezeit.
- Musik je Art: Klavier, Après-Ski, Chillout, Weihnachten, Entspannt; bei eigenen Schauen frei wählbar.
- Ortsnamen kommen aus einer Liste auf dem Server (GeoNames, CC BY 4.0, `setup/setup-places.sh`). Koordinaten und Pfade erscheinen in keinem Ergebnis.
- Eigene Schauen und ausgeblendete Vorschläge liegen in `photo-shows.json` im Familienordner. Löschen entfernt nur die Schau, nie ein Foto.

## Erinnerungsfilme

Quelle: Matti, 26.12.2026. Bilderschauen (Reihen, Ereignisse, eigene) laufen als Film mit Videos, Live-Bildern und Musik; einzelne Alben bleiben wie bisher.

- Ablauf: Der Beamer bittet per `/request` um `film`, die Beamer-App ruft `photos_film` (Drehbuch) und dann `photos_film_step` (ein Medium nach dem anderen). `bh-auth` hält nur, was gleich gezeigt wird, höchstens 60 MB, nur im Arbeitsspeicher, eine Schau zugleich.
- Drehbuch: rund 2 bis 3 Minuten und höchstens 45 Szenen, Reihen über Jahre bis 4 Minuten (höchstens 55 Szenen) mit Kapitel je Jahr; ab 13 Jahren teilen sich Jahre ein Kapitel, jedes Kapitel hat mindestens zwei Bilder. Titelbild ist das beste Foto, Schluss das beste Gruppenbild („Bis zum nächsten Mal“). Clips stehen an ihrer Stelle in der Zeit; ein Live-Bild ersetzt sein Foto. Videos doppelt aus zwei Quellen zählen einmal. Hochformat als Paar oder Dreier, 2 bis 4 Collagen, etwa jede fünfte Szene bewegt.
- Auswahl: scharf, gut belichtet, Gesichter und verschiedene Personen bevorzugt, keine Serienbilder (Bild-Hash und Zeit), Tage gleichmäßig, Menschen und Orte gemischt, keine Screenshots, Bildschirmaufnahmen und Dokumente; gescannte Familienfotos sind erwünscht. Jeder Start mischt neu, die drei besten Fotos sind immer dabei.
- `beats` einer Szene zählt Taktschläge der Musik (immer gerade Zahl), ohne Takt ganze Sekunden.
- Filmfotos werden einmal auf Bildschirmgröße verkleinert (höchstens 1920x1080, JPEG 85) und liegen dann auf der Platte (`film-cache/photos`, nur für den Dienst lesbar), höchstens 3 GB, am längsten Ungenutztes zuerst weg. Bildmaße und die übliche Ladezeit werden mitgemerkt.
- Der Start liest nur unbekannte Maße, höchstens 6 Sekunden lang. Während ein Bild umgewandelt und weitergegeben wird, lädt schon das nächste (nie mehr als zwei zugleich).
- Kommen die Bilder nach der gemessenen Ladezeit nicht rechtzeitig, zeigt der Film weniger Bilder und lässt jedes länger stehen, damit er ohne Stocken durchläuft. Bereitliegende Bilder werden bei gleicher Güte bevorzugt.
- Nachts Ereignis für Ereignis, das neueste zuerst: seine Videoköpfe, dann im Wechsel seine Clips und die Fotos, die ein Film zuerst nimmt (45 je Ereignis). Eine hängende Datei wird gezählt und nach drei Versuchen ausgelassen. Ereignisse, für die nichts zu tun ist, merkt sich die Nacht bis zum nächsten Neuaufbau der Ereignisse, bis neue Videos im Index stehen oder ein Bild oder Clip entfernt wird.
- Vor dem Film fragt der Start einmal gesammelt, ob die Dateien noch dieselben sind: Gelöschte fallen weg und werden ersetzt, unter gleichem Namen ersetzte neu geladen. Antwortet die Synology nicht in 3 Sekunden, läuft der Film aus dem Speicher und die Nacht holt die Prüfung nach.
- Clips entstehen nachts (22 bis 6 Uhr) im abgeschotteten Container von `bh-faces`, neueste Ereignisse zuerst, je Ereignis höchstens 6 Videos und 4 Live-Bilder, nie während einer Schau. Sie liegen im Familienordner (`film-cache`, nur für den Dienst lesbar), höchstens 6 GB, am längsten Ungenutztes zuerst weg. Ohne Clip nimmt der Film ein Foto.
- Große Videos (ab 60 MB) werden per Bereichsabruf nur mit Kopf und 20 Sekunden geholt. Kann die Synology das nicht, wird die ganze Datei bis 400 MB durchgereicht, größere bleiben draußen. Bricht ein Schnitt dreimal ab, ruht das Video 14 Tage; unter 2 GB freiem Platz wird nicht geschnitten.
- Musik: Stücke von Kevin MacLeod (CC BY 4.0, Vorführen erlaubt; Titel und Künstler gehen mit dem Film an den Beamer), Liste in `server/music.json`, laden mit `setup/setup-music.sh`. Nie zweimal hintereinander dasselbe. Ohne Datei läuft das Webradio. Die Stücke sind auf dem Server höchstens 250 s lang. Vom Handy „ohne Musik“ gestartet läuft weder Stück noch Radio.
- Beenden am Beamer oder Stopp vom Handy verwirft den Film sofort. Nach 20 Minuten Pause verlassen die Medien den Speicher und werden beim Weiterschauen neu geladen; nach 3 Stunden ist der Film weg.

## Berufliche Bilder

Quelle: Matti, 26.12.2026: Baustellen, Immobilienhäuser und Ähnliches gehören nicht in die Familienbilder.

- Die Einordnung steht in `faces.db`, Tabelle `photo_topic` (`private`, `work`, `paper`, `unsure`). Gelesen wird sie nur in `server/lib/photo-topics.js`. Ohne Tabelle oder Zeile gilt das Foto wie bisher.
- `work` und `paper` kommen nie in Filme, Schauen, die Reiseerkennung (auch nicht in Zahl und Ort) und die Zufallsalben („Alle Alben“, Jahr). `unsure` nur mit Gesichtern. Für Videos zählt das Standbild.
- Ausnahme für erkannte Reisen (Ski, Sommer, Reise): `unsure` ohne Gesicht bleibt in deren Schauen und Filmen (Landschaft, Museum, Altstadt), damit Urlaubsbilder nicht verloren gehen. Die Reise wird ohne diese Bilder erkannt und bekommt sie danach zurück: Aufnahmetag in der Reise und nicht näher als 60 km an zu Hause (ohne Ort zählt der Tag), bei Reisen aus einem datierten Ordner die Bilder des Ordners. In der Heimatregion, in Zufalls- und Jahresschauen bleiben sie draußen. Grund: Vorgabe 26.12.2026.
- Eine Kopie zählt wie das behaltene Bild (über `twin_of`, ohne Verweis über gleiche Größe und Format), auch beim Live-Video daneben.
- Ein einzeln gewähltes, von Menschen benanntes Album zeigt alles, was darin liegt. Die Monatsalben der Handyfotos sind automatisch entstanden und lassen auch einzeln gewählt `work` und `paper` weg (`unsure` bleibt); bliebe nichts übrig, zeigen sie alles. Grund: Vorgabe 26.12.2026.

## Personen

- „Nicht zeigen“ (Seite „Personen“) nimmt alle Fotos mit dieser Person, ihre Kopien und Videos bis 2 Minuten davor und danach aus allen Filmen, Schauen und Alben, ohne Ausnahme, auch bei einzeln gewählten Alben und wenn sonst nichts übrig bliebe. Ab dem nächsten Aufruf.
- Ein Personenfilm ist eine eigene Schau mit Filter `{ Personen, alle zusammen oder mindestens eine, Zeitraum }` statt fester Teile; er erneuert sich selbst. Je Jahr ein Kapitel mit höchstens 80 Fotos, ein Drittel mit anderen zusammen, große und scharfe Gesichter zuerst, Bildausschnitt auf die Person. Berufliche Bilder bleiben draußen; Videos nur, wenn sie zeitlich direkt zu einem Foto der Person gehören.
- Ohne Speichern gestartete Filme sind ein Entwurf, den der nächste Start ersetzt; er erscheint nicht als Kachel.
- `photoshows_person_film` nimmt nur Namen, die der Nutzer selbst nennt, und gibt nie eine Namensliste oder Vorschläge zurück (die Antwort liest ein Sprachmodell). Es benennt nie jemanden und liefert nie Bilder.
- Gespeicherte Filme folgen beim Zusammenlegen der neuen Person; eine gelöschte Person wird samt Titel aus der Datei entfernt, ein Film nur mit ihr verschwindet, auch wenn das Löschen zurückgenommen wird.
