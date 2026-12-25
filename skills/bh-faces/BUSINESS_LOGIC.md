# Business Logic: BH Faces

## Datenschutz

- Die Gesichtserkennung läuft ausschließlich lokal. Quelle: Matti, 09.11.2026. Es geht weder ein Bild noch ein Fingerabdruck an einen externen Anbieter oder ein Sprachmodell.
- Der Analyse-Container `bh-faces` hängt nur am internen Netz `bh-faces-net`, hat keinen Weg nach außen, speichert nichts und schreibt keine Dateinamen ins Log. Fehlermeldungen des Index nennen nie eine Datei.
- Index und Gesichtsausschnitte liegen nur in `faces.db` im Familienordner des Gateways. Die Werkzeuge geben ausschließlich Zahlen zurück.
- Erfasst werden alle Gesichter auf den Fotos, also auch die von Gästen. Benannt werden nur Personen, die Matti festlegt.

## Quellen

- Jedes Album und jedes Foto trägt seine Quelle. Quelle: Matti, 06.12.2026, damit Fotos später nach Besitzer und Sichtbarkeit getrennt werden können.
- `bilder`: Ordner in `/Bilder`, deren Name mit einer Jahreszahl beginnt, mit bis zu zwei Ebenen Unterordnern.
- `icloud-<person>`: die iCloud-Mediathek einer Person, die icloudpd (Mac und VPS, siehe Skill `bh-icloud`) auf die Synology legt, Aufbau `JJJJ/JJJJ-MM`. Jeder Monat ist ein Album. Die neuesten Downloads liegen zusätzlich im Eingangsordner des VPS; von dort wird gelesen, solange die Datei gleich groß ist, das schont die Synology.
- Bisher ist nur Mattis Mediathek freigegeben (06.12.2026). Die Fotos weiterer Personen kommen erst nach ausdrücklicher Freigabe als eigene Quelle dazu.
- Die echten Ordnernamen stehen nur in der `.env` des Servers (`BH_FACES_SOURCES`), nicht im Repo.

## Ablauf

- Gelesen werden JPEG, PNG und HEIC/HEIF von 150 KB bis 14 MB. Das Format wird am Inhalt erkannt, nicht an der Endung. Quelle: Matti, 06.12.2026: „muss er auch lesen können!“
- HEIC wandelt der Analyse-Container selbst um (pillow-heif mit libheif). So bleibt die Umwandlung im abgeschotteten Container mit fester CPU- und Speichergrenze, es entstehen keine Zwischendateien und das Gateway braucht keine zusätzliche Bibliothek.
- Livefotos werden als Foto analysiert; ihr Videoteil (`_HEVC.MOV` oder gleichnamiges Video neben dem Foto) wird übersprungen und als `live` gezählt. Andere Videos zählen als `video`, alles andere (zu klein, zu groß, unbekanntes Format) als `other`. Die Zahlen gibt `faces_status` aus.
- Kopien (gleiche Dateigröße und gleiches Format) werden nur einmal analysiert.
- Doppelte über Quellen hinweg (Matti, 06.12.2026): Dasselbe Foto als JPG in den Alben und als HEIC in der iCloud zählt nur einmal. Erkannt wird es am Wahrnehmungs-Hash (64 Bit, DCT einer 32×32-Graustufen-Vorschau) zusammen mit dem Aufnahmezeitpunkt aus EXIF:
  - Beide haben denselben Aufnahmezeitpunkt (auf die Sekunde): höchstens 10 von 64 Bit Abstand.
  - Mindestens einem fehlt das Datum: höchstens 3 Bit.
  - Verschiedene Aufnahmezeitpunkte: nie doppelt.
  - Fast einfarbige Bilder (dunkel, verwackelt) bekommen keinen Hash, sie sähen alle gleich aus.
- Behalten wird die Kopie mit den meisten Pixeln im Original, bei Gleichstand die zuerst erfasste. Die andere wird `duplicate` mit Verweis `twin_of`, ihre Gesichter werden aus dem Index genommen, die Datei bleibt unberührt. Die Slideshow zeigt nur die behaltene Kopie.
- Hash, Datum und Größe entstehen im selben Schritt wie die Gesichter: Jedes Bild wird einmal geladen und einmal dekodiert.
- Bilder, die schon vor dem Hash analysiert waren, bekommen ihn nachträglich: ein Bild je Schritt, erst wenn die Warteschlange leer ist, im selben Takt und Fenster, ohne die Gesichter neu zu rechnen.
- Die Beamer-App treibt den Index von 23 bis 7 Uhr an, ein Schritt nach dem anderen. Läuft gerade die Slideshow, pausiert der Index, damit die kleine Synology nicht doppelt belastet wird.
- Der Container ist auf 0,7 CPU-Kerne und 900 MB begrenzt. Bilder über 60 Megapixel werden abgelehnt statt den Speicher zu sprengen.
- Die DS215j hat nur 512 MB Arbeitsspeicher. Zwischen zwei Bildern liegen deshalb 5 Sekunden. Die Datei `nas-pause` im Familienordner stoppt alle Hintergrundarbeit auf der Synology, etwa während sie sich von einem Update erholt.
- Bilder werden für die Analyse auf höchstens 1280 Pixel verkleinert, Gesichter unter 48 Pixel zählen nicht.
- Ändert sich ein Album, wird es neu eingelesen; bereits analysierte Bilder bleiben.
- Ist die Analyse nicht erreichbar, bleibt das Bild offen. Bricht sie bei einem Bild dreimal ab (Absturz, Zeitüberschreitung, Serverfehler), gilt es als Fehler, damit ein einzelnes Bild den Index nicht anhält.
- Bei der Umstellung auf Version 26.12.1 kamen alle früher als Fehler markierten Bilder erneut in die Warteschlange und alle Alben wurden neu eingelesen, damit PNG und HEIC aus `/Bilder` mitkommen.
- Aufnahmeort (Matti, 25.12.2026, für die Bilderschauen): Breite, Länge und Höhe aus den EXIF-Daten, gelesen aus den ersten 64 KB der Datei. Das Nachtragen läuft zuletzt, in Schritten von 20 Fotos, iCloud zuerst. Der Ort verlässt den Server nie, auch kein Werkzeug zeigt ihn; `faces_status` nennt nur, wie viele Fotos noch fehlen (`placesOpen`).
