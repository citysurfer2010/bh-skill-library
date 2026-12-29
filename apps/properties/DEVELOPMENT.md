# BH Immobilien: Entwicklung

Port 3500, Pfad `/properties`. Start: `npm start`; Tests: `npm test` (`test/run-all.sh`).

```
docs/DATA_MODEL.md     Objekte, Beziehungen, Sperren, Zuständigkeit
lib/model/*.js         Objektdefinitionen; schema-sql.js erzeugt daraus Tabellen und Sperren
lib/records.js         Anlegen, ändern, archivieren, wiederherstellen (alle Objekte); lifecycle.js Verlauf, Nachfolger, Teile
lib/migrate.js         Schema-Version mit Schrittliste
lib/overview.js, dossier.js        Einheitenzeilen und Gebäude; ein Datensatz mit allem Verwandten
lib/lists.js, list-estate.js, list-letting.js   Listen mit Ansichten und Zählern
lib/computed.js                    Berechnete Werte (nie gespeichert)
lib/deposit-*.js, deposits.js      Kaution: berechneter Stand, Regeln neuer Bewegungen, Storno; model/deposit-sql.js Kontoblatt und Sperren
lib/retention.js                   Vorschlag Nebenkosten-Einbehalt
lib/meter-state.js, meter-check.js Zähler: Verbrauch und Hinweise, Regeln neuer Stände; model/meter-sql.js Sperren; model/append-only.js für unveränderliche Tabellen
lib/ledger-*.js                    Mieterkonten: soll/post/statements (Sollstellung), allocate (Verrechnung, eine Liste), offsets (nicht gezahlte Vorauszahlungen), state, view/months/notices, payments/match/assign/shares, reconcile/deposit-hints, bookings, setup (Vorschlag Buchungsbeginn), plan (Raten über mehrere Posten), run; model/ledger-sql.js eigene Tabellen (CREATE IF NOT EXISTS, kein Schritt in migrate.js)
lib/adjust-*.js                    Mietanpassungen: rules (bundesweites Recht als Daten), place-rules (Regeln je Ort, in der Datenbank), calendar, history, calc-* (ohne Datenbank), facts, advance, recheck (offene Vorschläge neu rechnen), store (Status), progress, answer (Verwerfen, Kündigung), hold, term, letter/text/pdf/send, run, due, view, values; model/adjust-sql.js; routes/adjust-files.js (Brief als PDF)
public/components/prop-adjust-*.js Seiten der Mietanpassungen (/rent-adjustments, /values, MA-…, RA-…/<art>); public/css/adjust.css; Bilder und Browser-Test: test/browser-adjust.test.js Berichtigungen: `lib/adjust-correct.js` (Server), `prop-adjust-fix.js` (Dialoge).
lib/notice*.js                     Kündigung in einem Schritt: notice (Ablauf, Zurücknehmen), -history (frühere Erfassungen, Befristung), -facts (Vorschlag, Hinweise), -dates (§ 573c), -cases (BH Vorgänge), -mail (Entwurf); public/components/prop-notice.js; Attrappen test/notice-fakes.js, Aufbau test/notice-app.js
lib/interim.js                     Ablesewerte der Zwischenablesung
lib/refusals.js                    Ablehnungen der Datenbank als Meldungen
lib/utility-calc.js    Nebenkosten-Rechnung ohne Datenbank; heating.js Gradtage; heating-lines.js sagt, welche Zeilen Heizung sind, und aus welchem Beleg eine Zeile stammt
lib/utility.js         Vorschau, Entwurf, Freigabe, Korrektur; utility-data.js sammelt die Angaben
lib/external-apps.js   Finanzen, Kontakte, DMS, Vorgänge
routes/table.js        Alle Routen einmal, je Route der Name des Werkzeugs (skills/bh-properties)
public/components/pages/home-page.js   Adressen, Listenseite, Seitenpanel
public/components/modules.js           die eine Beschreibung Modul → Unterseiten (Reiter, Seitenleiste, Handy-Menü, Brotkrumen); prop-nav.js zeichnet daraus
public/components/prop-ledger-*.js     Mieterkonten: -api, -blocks (Hinweise, Vereinbarungen, Guthaben), -list, -page (Konto), -months, -route (Adressen, ?modal=), -booking, -forms, -assign, -payments; Stil css/ledger.css. Das Bündel ist alphabetisch: beim Laden nur auf frühere Dateien zugreifen
public/components/prop-lists*.js   Spalten, Handy-Zeile, Leerzustand und „Neu“ je Liste
public/components/prop-record.js   Aufbau jeder Datensatzseite; prop-rec-*.js Kopf, Details, Verwandt je Objekt
public/components/prop-*.js        Formulare, Buchungen der Kaution, Nebenkosten
public/components/bh-record-modal.js   allgemeine Hülle: großes Modal auf <dialog> (Kopf und Fuß fest, Handy bildschirmfüllend); BHModal liegt darüber
public/components/prop-statement-*.js  Modal einer Abrechnung: -route (Adressen, Pfeile), -modal (Steuerung), -layout (Aufteilung), -view (Zeichnen), -steps (Kopf, Fortschritt), -check, -items, -item-edit (Schritt 1, Kostenzeilen), -receipts (Belege links), -attach (Anlagen), -approve (Freigabe), -send und -ship (Versand), -actions (Knöpfe); Stile css/statement*.css
lib/receipts.js, routes/receipt-routes.js  Belege und Seitenzahlen, nur lesend, nur Browser; lib/statement-items.js  Kostenzeilen eines Entwurfs
public/components/prop-send.js         „Jetzt verschicken“ über die Browser-Adressen von BH Versand (/dispatch/api)
public/components/prop-preview.js      Rechnung, Eingaben, Rückfragen; prop-letter*.js Vorschau und Brief (PDF nur über mountPdf in prop-letter-view.js)
lib/rent-*.js, clock.js                Staffel-Erinnerung: -steps (Stufen), -mail (fester Text), -facts, -notices (genau einmal), -confirm (Fingerabdruck des bestätigten Inhalts), -attempts (Fehlversuche), -run (Tageslauf, `server.js`), -overview, -actions, -settings; model/rent-sql.js
routes/rent-notice-route.js            nur für BH Versand: Text einer vorgemerkten Stufe (kein Werkzeug, nicht für die Seite)
public/components/prop-rent-steps.js   Seite /rent-steps „Staffel-Erinnerung“; css/rent-steps.css
lib/letter-mail.js, mail-markup.js     E-Mail zur Abrechnung (mail-markup.js steht gleich in apps/dispatch/lib, ein Test vergleicht)
test/                  model, calc ohne Server; browser*.test.js brauchen Playwright (sonst übersprungen)
```

Adressen: Listen `/units`, `/buildings`, `/agreements`, `/deposits`, `/rent-steps`, `/statements`, `/contracts`, `/accounts`, `/ledger`, `/ledger/payments` (`?view=&q=&year=`), Konto `/ledger/<RA>`, Datensätze `/units/`, `/buildings/`, `/properties/`, `/agreements/`, `/deposits/`, `/contracts/`, `/accounts/`, `/meters/<Nummer>` (`?tab=`), Abrechnungen `/statements/<NK>` oder `/statements/<RA>/<Jahr>`. Eine neue Art von Datensatz kommt in `public/components/prop-paths.js` (Server und Oberfläche lesen dieselbe Datei); nirgends sonst einen Pfad fest hinschreiben. Ein Datensatz bekommt ein Modal mit eigener Adresse über `BHRecordModal` und eine Route wie `prop-statement-route.js`.

Die Uhr der Staffel-Erinnerung stellt man in Tests mit `lib/clock.js` `set()`.

Neues Feld: in `lib/model` und in `docs/DATA_MODEL.md`. Die Tabellen entstehen mit `CREATE TABLE IF NOT EXISTS`: ein neues Feld braucht zusätzlich einen Schritt in `lib/migrate.js` (`rebuildAll` bringt jede Tabelle auf die Definition). Neue Route: in `routes/table.js` und als Werkzeug (Test dort vergleicht beides).

Höchstens 200 Zeilen je Datei. Nach einem Speichern wird das Seitenpanel nie neu gezeichnet (`PropPatch`), Auswahlen aus langen Listen suchen am Server (`PropPicker`).

Nachbar-Apps (`lib/apps.js`): `BH_<APP>_URL`, sonst der Port aus `/apps/<app>/app.json` (bhapp vergibt Ports in der Reihenfolge des Ausrollens), sonst 3302 Finanzen, 3303 Kontakte, 3304 DMS. `run-all.sh` nutzt Port 23500.

Andere Apps werden in Tests durch kleine HTTP-Attrappen ersetzt (`BH_CASES_URL`, `BH_FINANCE_URL`, `BH_DISPATCH_URL`, `BH_ACT_AS_FILE`). Routen nur für Menschen stehen in `PERSON_ROUTES` (`routes/table.js`) und haben kein Werkzeug.
