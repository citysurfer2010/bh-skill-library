# BH Vorgänge: Geschäftsregeln

## Rechte
- Board, Seiten und Schnittstelle nur für Admins, sonst 403.
- „Privat“ sieht nur, wer den Vorgang angelegt hat. Untervorgänge eines privaten Vorgangs sind privat. Umschalten kann nur die anlegende Person. Unter einem privaten Vorgang lässt sich „Privat“ nicht aufheben. Privat schalten geht nicht, wenn darunter Vorgänge anderer Personen liegen; eigene Untervorgänge werden mit privat und im Verlauf vermerkt. Der Verlauf nennt anderen weder Titel noch Nummer eines privaten Vorgangs, auch wenn er erst später privat wird.
- Werkzeuge und andere Apps kommen nur mit dem App-Schlüssel herein (`lib/app-caller.js`).

## Vorgang
- Nummer `V000001`. Pflicht: Titel, Art, wer ist dran.
- Wer ist dran: Ich, Zottel, Entwicklungs-Agent, eine Person der App, Extern mit Name.
- Phasen: Offen, In Arbeit, Wartet auf andere, Erledigt, dazu Abgebrochen (nur mit Grund). Jeder Status einer Art gehört zu genau einer Phase.
- Wiederöffnen (Haken am Untervorgang, `reopen`, oder zurück in dieselbe Phase) stellt den Status von vor dem Abschluss wieder her.
- Ziehen im Board in eine Phase mit mehreren Status fragt, welcher gemeint ist. Über die Schnittstelle reicht `phase` dann nicht (außer der Vorgang ist schon in der Phase), `status` ist anzugeben.
- Auch nach dem Löschen eines privaten Vorgangs zeigt der Verlauf anderen nur „Eintrag zu einem privaten Vorgang“; gespeichert bleibt er unverändert.
- Ein Untervorgang ohne eigene Angabe übernimmt, wer beim Hauptvorgang dran ist.
- Bei einem Artwechsel folgen automatische Daten der neuen Art; Zusatzfelder, die sie nicht kennt, werden entfernt und im Verlauf vermerkt.
- Jede Änderung braucht die aktuelle `version`, sonst 409.
- Löschen nur eigene Vorgänge ohne Untervorgang, Verknüpfung, Unterlage, Kommentar und fremde Änderung. Sonst abbrechen.

## Haupt- und Untervorgang
- Höchstens drei Ebenen, keine Zyklen.
- Fortschritt zählt die direkten, nicht abgebrochenen Untervorgänge; „nächste Frist“ die offenen darunter.
- Schließen mit offenen Untervorgängen fragt nach und schließt dann alle mit. Offene unter einem geschlossenen Vorgang gibt es nicht.

## Vorgangsarten (Daten in `case_types`)
Einstellbar: Bezeichnung, Symbol, Reihenfolge, Zusatzfelder (Text, Datum, Jahr, Zahl, Betrag, Kontakt, Auswahl, Summe), Status mit Phase, „nur nach“, Pflichtfeldern und „ohne Grund nur nach“, Vorlage (Untervorgänge), Unterlagen. Ein benutzter Status kann weder entfernt noch in eine andere Phase gelegt werden. Art der Untervorgänge, Titelvorlage, Fristregel und Status für vollständige Unterlagen kommen aus `lib/type-seed.js` und bleiben beim Speichern erhalten.

## Nebenkostenabrechnung
- „Nebenkostenabrechnungen <Jahr>“ (Art mit Titelvorlage), darunter je Mietverhältnis eine „Nebenkostenabrechnung“.
- Status: Unterlagen fehlen, Unterlagen vollständig, In Erstellung, Zur Freigabe, Freigegeben, Versendet, Zahlung offen, Abgeschlossen. Begonnen wird mit „Unterlagen fehlen“.
- „Versendet“ geht nur nach „Freigegeben“ (oder zurück aus „Zahlung offen“) und mit Versandart und Versanddatum. „Freigegeben“ geht nur nach „Zur Freigabe“. „Zahlung offen“ geht nur nach „Versendet“ und behält Versandart und Versanddatum. „Abgeschlossen“ ohne vorher „Versendet“ oder „Zahlung offen“ verlangt einen Grund, auch beim Mitschließen mit dem Jahresvorgang.
- Frist: 31.12. des Folgejahres (Zugang beim Mieter, § 556 Abs. 3 BGB), Wiedervorlage 60 Tage vorher. Von Hand gesetzte Daten bleiben. Mit „Zugang nachgewiesen am“ bis zur Frist gilt sie als gewahrt, der Vorgang wird nicht mehr rot.
- Beträge in Cent. Ergebnis = Heizkosten + Sonstige Betriebskosten + Grundsteuer + weitere Kosten − CO2-Anteil Vermieter − Vorauszahlungen. Größer null ist eine Forderung, kleiner ein Guthaben. Ohne Vorauszahlungen und mindestens einen Kostenwert gibt es kein Ergebnis.
- Unterlagen: Hausgeldabrechnung, Heizkostenabrechnung, Grundsteuerbescheid, Mietvertrag, Vorauszahlungen geprüft. Abhaken oder mit DMS-Dokument, Drive-Datei oder Adresse belegen. Sind alle da, schlägt die App „Unterlagen vollständig“ vor.
