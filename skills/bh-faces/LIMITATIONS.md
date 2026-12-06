# BH Faces: Bekannte Grenzen

- Personen benennen und das KI-Album gibt es noch nicht. Bisher entsteht nur der Index.
- Kinder verändern sich stark. Ein einzelnes Beispielbild reicht deshalb nicht; je Person braucht es Beispiele aus mehreren Altersstufen.
- Ordner ohne Jahreszahl (unsortierte Sammelordner) sind nicht im Index.
- Sehr kleine, unscharfe oder stark seitliche Gesichter werden nicht zuverlässig erkannt.
- Der erste Durchlauf dauert mehrere Nächte, mit der iCloud-Mediathek entsprechend länger. HEIC braucht auf dem kleinen Server etwa 1,5 Sekunden je Bild, einzelne bis 5 Sekunden.
- Doppelte über Quellen hinweg werden erst erkannt, wenn beide Kopien ihren Hash haben. Für die rund 27.700 schon analysierten Bilder aus den Alben wird er erst nachgetragen, wenn die Warteschlange leer ist; bis dahin können Kopien doppelt in Index und Slideshow stehen.
- Eine Kopie wird trotzdem einmal geladen und dekodiert, nur ihre Gesichter werden nicht behalten. Vorher lässt sich nicht wissen, dass es eine Kopie ist.
- Stark bearbeitete Kopien (Ausschnitt, Filter, gedreht) erkennt der Hash nicht. Serienbilder in derselben Sekunde können als Kopie gelten, dann bleibt nur das größte im Index.
- Selten können zwei verschiedene Fotos zufällig gleich groß sein, dann fehlt eines im Index.
- Videos werden nicht analysiert, auch nicht der Videoteil von Livefotos.
- AVIF und RAW-Formate (DNG) werden nicht gelesen und als `other` gezählt.
- PNG (meist Bildschirmfotos) sind nur im Index, nicht in der Slideshow.
- Bilder über 60 Megapixel werden als Fehler übersprungen.
- Neue iCloud-Fotos kommen erst in den Index, nachdem sie auf der Synology liegen und der Monatsordner neu eingelesen wurde (Albumliste höchstens einmal am Tag).
- Der Analyse-Container enthält mit pillow-heif auch libx265 (GPL) und libde265/libheif (LGPL). Genutzt wird nur das Lesen, das Image wird nicht weitergegeben.
