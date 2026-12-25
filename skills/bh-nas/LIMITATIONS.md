# BH NAS: Bekannte Grenzen

## Grenzen

- Die Verbindung vertraut dem eigenen Zertifikat `BH_NAS_IP` (2048 Bit, gültig bis 2036) und prüft seinen Fingerabdruck. Der Zugriff läuft ausschließlich durch den WireGuard-Tunnel. Nach einem Zertifikatswechsel `platform/home-link/pin-nas-cert.sh` ausführen.
- Nur lesend. Schreiben, Verschieben, Löschen, Updates und Einstellungen gibt es bewusst nicht.
- `nas_health` meldet nur auf Abruf; eine automatische Benachrichtigung gibt es noch nicht.
- Die Slideshow zeigt JPEG und HEIC von 150 KB bis 14 MB, PNG bleiben draußen. HEIC braucht auf dem Server etwa 1 bis 2 Sekunden Umwandlung; ist der Analyse-Container nicht erreichbar, fallen HEIC-Bilder aus und nur JPEG laufen.
- Doppelte Bilder werden an der gleichen Dateigröße erkannt, Serienbilder an Zeit und Größe, Kopien über Quellen hinweg am Bildvergleich des Gesichtsindex. Letzteres greift erst für Bilder, die der Index schon gehasht hat (Liste höchstens 10 Minuten alt).
- Die Bilder laufen über den geheimen Anzeige-Link des Beamers. Wer ihn hätte, könnte das jeweils aktuelle Bild abrufen; es bleibt nur 3 Minuten im Speicher.
- Jeder User braucht ein eigenes Konto auf der Synology.
- Lesen ist auf Textdateien bis 256 KB begrenzt.
- `nas_read_text` ist noch nicht gegen die echte Synology geprüft, nur mit Testdaten.
- Bilderschauen: Einzelne Fotos lassen sich nicht von Hand auswählen, nur Ereignisse und Alben. Ein Ereignis ohne Aufnahmeort und ohne sprechenden Albumnamen wird nicht erkannt.
- Die Musik sind Webradios. Ansagen und Titel lassen sich nicht steuern; fällt ein Sender aus, läuft die Schau still weiter.
