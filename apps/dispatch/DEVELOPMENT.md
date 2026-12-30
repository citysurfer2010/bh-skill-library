# BH Versand: Entwicklung

> Vor jeder Änderung lesen, dazu PRODUCT_CONTEXT.md, BUSINESS_LOGIC.md und LIMITATIONS.md.

## Aufbau

```
server.js                 öffentliche Routen, Anmeldung (nur Admins), Seiten, Fehlerseiten
routes/table.js           Routen für Web und /api/external, je Route der Name des Werkzeugs (skills/bh-dispatch)
routes/shipments.js       Routen nur für die Person im Browser (senden, prüfen, bestätigen, stornieren …)
lib/rules.js              reine Regeln: Vorauswahl, Sperrgründe, Status, Betreff
lib/shipments.js, views.js, sources.js, files.js   anlegen, ändern, lesen, PDFs
lib/send.js, deliver.js, preview.js, resolve.js    prüfen und starten, zustellen, Vorschau, unklare Ausgänge und Storno
lib/rent-notice.js, pdf-text.js                    Staffel-Erinnerung ohne Klick (holt Text bei BH Immobilien, `BH_PROPERTIES_URL`); Zeilen als PDF
lib/runs.js, address.js                            Stand längerer Läufe, Anschrift prüfen
lib/postage.js, credit.js, tracking.js             Preis, Guthaben, Anschrift, Sendungsstatus
lib/archive.js, proof.js, case-link.js             DMS, Versandnachweis, Vorgang
lib/receipt.js, receipt-entry.js                   Zugang: Regel und Eintrag in Vorgang und Abrechnung (`BH_PROPERTIES_URL`)
lib/gateway.js, apps.js, jobs.js                   Werkzeuge über das Gateway, andere Apps, Takt (30 Min.)
public/components/dispatch-*.js                    Liste, Sendung, Bestätigung, Guthaben, Einstellungen
```

Regel: höchstens 200 Zeilen je Datei. Neue Route in `routes/table.js` braucht ein Werkzeug im Skill (Test vergleicht); was sendet oder freigibt, gehört in `routes/shipments.js`.

Umgebung: `BH_MCP_GATEWAY_URL` bzw. wie in `lib/gateway.js`, `BH_ACT_AS_SECRET`/`BH_ACT_AS_FILE`, `BH_DMS_URL`, `BH_CONTACTS_URL`, `BH_CASES_URL` (ohne Angabe aus `../../<app>/app.json` neben `DATA_DIR`), `DATA_DIR`, `TRUST_PROXY_AUTH`.

## Anlegen aus einer anderen App

`POST /api/external/shipments` mit `x-act-as-secret`, `x-act-as-email`, `x-act-as-role: admin`. Pflicht: `title` oder `subject`. Dazu `body`, `case_ref`, `recipients`, `attachments` (auch später per `PATCH`), `external_key` gegen Doppelanlage. Antwort 201 (bzw. 200 mit `duplicate`) mit `number`; die Seite ist `/dispatch/s/<number>`.

## Tests

Befunde aus Prüfungen stehen als `test/regression-*.test.js`. `npm test` (Wegwerf-Instanz auf Port 23500). Gmail, Post, DMS, Kontakte und Vorgänge sind in den Tests Attrappen (`test/fixture.js`); nie echte Aufrufe.
