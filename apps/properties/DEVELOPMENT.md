# BH Immobilien: Entwicklung

Port 3500, Pfad `/properties`. Start: `npm start`; Tests: `npm test` (`test/run-all.sh`).

```
docs/DATA_MODEL.md     Objekte, Beziehungen, Sperren, Zuständigkeit
lib/model/*.js         Objektdefinitionen; schema-sql.js erzeugt daraus Tabellen und Sperren
lib/records.js         Anlegen, ändern, archivieren, wiederherstellen (alle Objekte); lifecycle.js Verlauf, Nachfolger, Teile
lib/migrate.js         Schema-Version mit Schrittliste
lib/overview.js, dossier.js        Einheitenliste, Gebäude, alles zu einer Einheit
lib/utility-calc.js    Nebenkosten-Rechnung ohne Datenbank; heating.js Gradtage
lib/utility.js         Vorschau, Entwurf, Freigabe, Korrektur; utility-data.js sammelt die Angaben
lib/external-apps.js   Finanzen, Kontakte, DMS, Vorgänge
routes/table.js        Alle Routen einmal, je Route der Name des Werkzeugs (skills/bh-properties)
public/components/prop-*.js        Oberfläche
test/                  model, calc ohne Server; browser.test.js braucht Playwright (sonst übersprungen)
```

Neues Feld: in `lib/model` und in `docs/DATA_MODEL.md`. Die Tabellen entstehen mit `CREATE TABLE IF NOT EXISTS`: ein neues Feld braucht zusätzlich einen Schritt in `lib/migrate.js`. Neue Route: in `routes/table.js` und als Werkzeug (Test dort vergleicht beides).

Höchstens 200 Zeilen je Datei. Nach einem Speichern wird das Seitenpanel nie neu gezeichnet (`PropPatch`), Auswahlen aus langen Listen suchen am Server (`PropPicker`).

Nachbar-Apps (`lib/apps.js`): `BH_<APP>_URL`, sonst der Port aus `/apps/<app>/app.json` (bhapp vergibt Ports in der Reihenfolge des Ausrollens), sonst 3302 Finanzen, 3303 Kontakte, 3304 DMS. `run-all.sh` nutzt Port 23500.
