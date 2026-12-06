# BH Faces: Bekannte Grenzen

- Personen benennen und das KI-Album gibt es noch nicht. Bisher entsteht nur der Index.
- Kinder verändern sich stark. Ein einzelnes Beispielbild reicht deshalb nicht; je Person braucht es Beispiele aus mehreren Altersstufen.
- Ordner ohne Jahreszahl (unsortierte Sammelordner) sind nicht im Index.
- Sehr kleine, unscharfe oder stark seitliche Gesichter werden nicht zuverlässig erkannt.
- Der erste Durchlauf dauert mehrere Nächte, mit der iCloud-Mediathek entsprechend länger. HEIC braucht auf dem kleinen Server etwa 1,5 Sekunden je Bild, einzelne bis 5 Sekunden.
- Doppelte werden nur an gleicher Dateigröße und gleichem Format erkannt. Dasselbe Foto als JPEG in `/Bilder` und als HEIC in der iCloud wird zweimal analysiert; ein Bildvergleich fehlt noch. Selten können zwei verschiedene Fotos zufällig gleich groß sein, dann fehlt eines im Index.
- Videos werden nicht analysiert, auch nicht der Videoteil von Livefotos.
- AVIF und RAW-Formate (DNG) werden nicht gelesen und als `other` gezählt.
- Die Slideshow zeigt weiterhin nur JPEG (Skill `bh-nas`), HEIC und PNG sind nur im Index.
- Bilder über 60 Megapixel werden als Fehler übersprungen.
- Neue iCloud-Fotos kommen erst in den Index, nachdem sie auf der Synology liegen und der Monatsordner neu eingelesen wurde (Albumliste höchstens einmal am Tag).
- Der Analyse-Container enthält mit pillow-heif auch libx265 (GPL) und libde265/libheif (LGPL). Genutzt wird nur das Lesen, das Image wird nicht weitergegeben.
