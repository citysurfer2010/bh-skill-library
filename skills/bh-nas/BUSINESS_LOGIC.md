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
