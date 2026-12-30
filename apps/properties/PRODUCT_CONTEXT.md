# BH Immobilien: Produktkontext und Entscheidungen

## Zweck

Eine Quelle für privat gehaltene, vermietete Wohnungen statt einer Tabelle, und die Grundlage der jährlichen Nebenkostenabrechnung. Vorbild: Property Building, Property Unit, Rental Agreement, Service Contract und Bank Account in Salesforce.

## Entscheidungen

- Struktur nach `docs/DATA_MODEL.md`: eigene Objekte, echte Fremdschlüssel, Sperren in der Datenbank, jede Angabe einmal.
- Nur Admins. Andere Rollen bekommen 403, Seiten wie Daten.
- Archivieren statt Löschen.
- Die Kaution ist ein eigenes Objekt: Soll an der Kaution, Ist und Bestand nur aus Bewegungen, Bewegungen nur per Gegenbuchung korrigierbar.
- Die Nebenkosten-Vorschau rechnet nur. Kein Brief, kein Versand.
- Mieterkonten führen Soll und Ist, verschicken und überweisen nichts.
- Ein neuer Stand (Miete, Hausgeld, Grundsteuer) beendet den offenen davor am Vortag; andere Überschneidungen werden abgelehnt.
- Finanzen bleibt unverändert; Übernahme nur nach Bestätigung mit fester Kennung.

## Nachbarn

Finanzen (Wohnungen, Verträge: nur für den Abgleich), Kontakte (Personen und Firmen), DMS (Dokumente), Vorgänge (offene Vorgänge, Aktionen zur Staffel-Erinnerung), Versand (Briefe, Staffel-Erinnerung), MCP-Gateway über den Skill `bh-properties`.

## Änderungen

- 27.12.1: „Kündigung erfassen“ am Mietverhältnis (`/agreements/RA-…?modal=notice`): ein Klick trägt die Kündigung ein, legt in BH Vorgänge Kündigung, Wohnungsabnahme und Neuvermietung an (offene zur Wohnung werden weiterverwendet) und die Bestätigung als Gmail-Entwurf. Hinweise statt Sperren; gesendet wird nur durch den Klick der Person. Zurücknehmen mit Grund, gelöscht wird nichts.
- 27.12.2: Versandtag, Weg und Zugang kommen von BH Versand, auch wenn die Seite nach dem Senden nicht offen ist.
- 26.12.18: Mietanpassungen, Teil 1 (Matti 26.12.2026): Regelwerk, Rechner, Objekt MA-… mit Status, täglicher Lauf (nur Vorschläge und Fristen), Schreiben mit Bestätigung durch eine Person, Übergabe an BH Versand. Noch ohne Oberfläche.
- 26.12.16: Mieterkonten (Matti 26.12.2026): monatliche Sollstellung aus den gültigen Positionen, Zahlungen aus dem Mietkonto und von Hand dagegen gebucht, Buchungsarten, offene Posten, Ratenpläne, Hinweise. Entschieden: Buchungen unveränderlich, Verrechnung wird berechnet statt gespeichert. Ohne Buchungsbeginn wird nichts gebucht. Oberfläche: Module als Reiter, Unterseiten in der Seitenleiste; „Mieterkonten“ mit Liste, Konto, „Buchung erfassen“ und „Zuzuordnen“.
- 26.12.15: Automatische Erinnerung an Mieter vor jeder Staffel (Anlass: neue Mieten wurden Monate zu spät gezahlt). Einzige E-Mail, die ohne Klick rausgeht; deshalb fester Text, Schalter nur für eine Person, Versand über BH Versand.
- 26.12.14: Schritt „Freigeben“ in benannten Abschnitten: was im Brief steht, was mit dem Guthaben passiert, was bestätigt wird, Hinweise.
- 26.12.13: Freies Feld „Hinweise“ bei Versand und Zugang (`delivery_note`, Schema 9, nur intern); Eingabefelder nach Art (`bh-field-kinds`): Datum mit Kalender, Beträge mit Euro-Zeichen, IBAN in Viererblöcken.
- 26.12.12: „Im Beleg zeigen“ als kleiner Knopf mit Lupe; mehr Abstand in der Fußleiste, eine einzelne Aktion steht dort ohne Menü. Anlagen: Klick auf die Karte zeigt sie im Brief, kleine Symbole ändern sie. Verschicken: Empfänger als Karte mit Kontakt-Nummer, Frist, ein Fenster mit Schaltern für E-Mail, Post und Einschreiben, Druck und Papier, Kosten einzeln (`prop-sending.js`).
- 26.12.11: Die Zeilen kommen von selbst aus der hinterlegten Hausgeldabrechnung (`lib/house-money-*.js`, Werkzeug `statement_read_house_money`).
- 26.12.11: Die Abrechnung ist ein geführter Ablauf in vier Schritten (Berechnung prüfen, Anlagen, Freigeben, Verschicken) mit Schritt in der Adresse; Freigeben ohne zweites Fenster. In Schritt 1 steht der Beleg neben den Zeilen; Zeilen lassen sich im Entwurf ein- und ausblenden, umbenennen, ändern und hinzufügen.
- 26.12.5: Abrechnungsfenster fast bildschirmfüllend mit Dokument, Berechnung und Versand zugleich, ohne Reiter; nur noch zwei Schritte („Freigeben“, „Jetzt verschicken“), kein Häkchen mehr außer dem Grund bei fehlenden Kosten.
- 26.12.4: Alle Adressen ausgeschrieben und englisch (`/statements/NK-…`, `/units/U-…`); die kurzen Pfade leiten weiter.
- 26.12.3: Eine Abrechnung öffnet ein großes Modal mit eigener, teilbarer Adresse statt der rechten Leiste; drei Schritte mit je einem Hauptknopf; Vorschau von PDF mit Anlagen und E-Mail vor dem Freigeben; der Reiter „Nebenkosten“ ist eine Übersicht der Jahre; E-Mail mit Vorgangsnummer im Betreff und Zahlungsdaten als Liste.
- 26.12.2, Prüfung der Fachlogik: strengere Freigabe (fehlende Posten, Vorauszahlung, zwei Heizquellen), Versand nur der gültigen Fassung, eine Zahl für rückwirkende Beschlüsse, gemeinsamer Buchungsabgleich, Schutz der WEG-IBAN.
- 26.12.2, Kosten, Verträge, Konten: Pauschale und Inklusivmiete werden nie nachberechnet; keine Freigabe ohne Hausgeldabrechnung; Gesamtkosten und Schlüssel je Posten. Versand, Zugang und Übergabe an BH Versand. Kleinreparaturen aus BH Vorgänge. Hausgeld als Vertrag mit beschlossenen Fassungen, WEG-Konto zum Stichtag, Daueraufträge und laufende Zahlungen. Entfallen: contract.allocatable, Kontozwecke Hausgeld/Rücklage, Kontoart Rücklage.
- 26.12.2: Listenansichten je Objekt mit Zählern (`/api/lists/<liste>`), ein Datensatz mit allem Verwandten (`/api/dossiers/<objekt>/<nummer>`), neue Felder an Mietverhältnis, Vertrag, Hausgeld, Grundsteuer, Konto, Einheit und Gebäude, Kaution als eigenes Objekt mit Bewegungen und Einbehalten (ersetzt die Kautionsfelder am Mietverhältnis), berechnete Werte (Gesamtmiete, Vermieter, Konten, Vertragsstatus), Schwere der Nebenkosten-Hinweise, Grundsteuer-Lücke nur noch wo sie erwartet wird. Nach der Prüfung: Sperren der Kaution auch in zeitlicher Folge, Status „Aufzufüllen“, Bürgschaft in Anspruch nehmen, Frist je Abrechnungszeitraum, „Kündigung am“ am Vertrag, keine Übernahme alter Kautionsangaben. 
- 26.12.2, Miete, Kaution, Objekt: Nebenkosten-Vereinbarung als Pflicht, Mietanpassung und nächster Erhöhungstermin, Positionen je Einheit und Mietminderung; Nachforderung nur aus festgestellten Einbehalten, Kautionsabrechnung als eigener Datensatz, Vorschlag für den Nebenkosten-Einbehalt; Zähler und Zählerstände; Ablesewerte getrennt für Heizung, Warmwasser, Kaltwasser; Rechtsform von Stellplatz und Keller, Grundbuch in drei Feldern, weitere Gebäudeangaben. Entfallen: Rollen Versorger und Bürge, Verweis-Art Kontakt, Ordner-Adresse am Gebäude, Nutzung „Vermietet“.
- 26.12.2, Oberfläche: je Objekt eine Liste mit Ansichten als Auswahl mit Zählern (ein Griff; Ansicht, Suche und Jahr stehen in der Adresse), je Datensatz eine eigene Adresse mit demselben Aufbau (Kopf, Details, Verwandt, Nebenkosten, Verlauf) und Verweisen in beide Richtungen. Kautionen werden dort gebucht und storniert. Am Handy führt „Zurück“ den Weg zurück, am Desktop schließt das Panel zur Liste. „Aus Finanzen übernehmen“ zeigt einen Zähler nur, wenn etwas offen ist. Die früheren Reiter der Einheit und die Filter der Einheitenliste entfallen; alte Adressen öffnen den passenden Reiter.
- 26.12.1: erste Fassung.
- 26.12.10: Jeder umlagefähige Posten der Hausgeldabrechnung steht einzeln im Brief (Bezeichnung, Gesamtkosten, Schlüssel, Anteil); Sammelposten halten den Brief auf, die Hausgeldabrechnung selbst wird nicht mehr als Anlage vorgeschlagen. Briefe aus Vorlagen liegen sofort als Entwurf in BH Versand.
- 26.12.9: Dokumente aus Vorlagen (`lib/documents.js`, `lib/document-values.js`): Google Docs im Drive-Ordner `03_Vorlagen` mit `{{Mieter_Name}}` usw.; am Mietverhältnis „Dokument erstellen“, für Zottel `document_create`. Ein Skript füllt sie, kein Modell liest den Text. Ablage im Ordner des Mietverhältnisses, sonst `03_Vorlagen/Erstellte Dokumente`. Es wird nichts versendet; Namen mit `#` am Anfang sind keine Vorlagen.
- 26.12.8: `/statements/NK-…?letter=new` öffnet die Abrechnung gleich mit der neuen Brieffassung (Absprung aus BH Versand, wenn ein Brief gesperrt ist); freigeben bleibt ein Klick der Person.
- 26.12.6: der gemeinsame Dokumenten-Viewer (skills/bh-ui-modules) zeigt den Brief mit allen Anlagen, auch am Handy.
