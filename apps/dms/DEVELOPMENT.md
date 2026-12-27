# DMS: Entwicklung

> Das **Wie**: Aufbau, Anmeldung, Tests. Vor jeder Änderung lesen, dazu PRODUCT_CONTEXT.md und LIMITATIONS.md.

## Aufbau

```
server.js              Kern: öffentliche Routen, Anmeldung, Seiten, Fehlerseiten
routes/<modul>.js      Express-Router je Modul, nicht inline in server.js
lib/                   auth, db (node:sqlite), llm, error-page, assets, api-keys, config
public/
  index.html           Nur <link> und <script>
  css/                 tokens.css (alle Farben), je Datei ein Thema, Bündel /bh-styles.css und /app.css
  components/          BHAppShell, BHListPage, BHDataTable, BHSideDrawer, BHSelect, AppShell, Navbar … als /app.js
  components/pages/    Seiten-Orchestratoren (Daten laden, zeichnen)
scripts/               app.sh (start/stop/restart/status), make-app-icons.mjs
test/                  run-all.sh, Pflicht-Suiten und Ratchets
```

Regel: höchstens 200 Zeilen je Datei. Das Commit-Gate blockt neue oder wachsende größere Dateien.

## Starten

```bash
DEV_USER_EMAIL=ich@beispiel.de DEV_USER_ROLE=admin npm start   # lokal
bash scripts/app.sh start                                      # im Hintergrund, Log in data/app.log
```

## Anmeldung und Rollen

Hinter dem BH-Auth-Proxy `TRUST_PROXY_AUTH=1` setzen: Es gelten `X-User-Email`, `X-User-Name`, `X-User-Role`. Die App darf dann nur über den Proxy erreichbar sein, deshalb lauscht sie standardmäßig auf 127.0.0.1. Ohne `TRUST_PROXY_AUTH=1` werden die Kopfzeilen ignoriert und nur `DEV_USER_EMAIL` und `DEV_USER_ROLE` zählen. Ohne gültige E-Mail gibt es 401, eine unbekannte Rolle ist `user`.

Neue Route: erst die Rollen-Frage, dann `requireRole('admin')` oder bewusst nur Anmeldung, dann ein Eintrag in `test/rbac.test.js`. Die Oberfläche filtert nach `user.role`, statt auszugrauen.

## Dokumentenanzeige

`bh-document-viewer*` und `bh-side-drawer.js` (`public/`), `lib/bh-pdfjs-assets.js`: Kopien aus `skills/bh-ui-modules`, nie hier ändern (`scripts/sync-ui-modules.sh`). Die Datei liefert `GET /api/documents/:ref/content` (`lib/content.js`, nur Admins): als die Person geholt, die schaut (ihre Drive-Rechte gelten zusätzlich), Typ aus den Bytes, `inline`, höchstens 35 MB (`DMS_VIEW_MAX_BYTES`), 5 Minuten im Arbeitsspeicher (zusammen höchstens 80 MB), nie auf Platte. pdf.js kommt aus `node_modules` unter `/vendor/pdfjs/`.

## Bestand erfassen, ohne zu verschieben

`POST /api/imports/adopt` (nur Admins, gleiche Herkunft) mit `{ "unit": "<unit_key>" | "unit:<unit_key>" | "building:<Ordner-Id>", "files": [{ "id": "<Drive-Datei-Id>", "path": "<Ordnerpfad>" }] }`, höchstens 200 Dateien. Antwort 202 mit `job`, Stand über `GET /api/imports/adopt`: `total, done, adopted, duplicates, known, failed, errors[{id,name,path,reason}], running`. Ein Durchgang je Person, Datei nach Datei, höchstens ein Modellaufruf je Datei. Während des Anlegens steht die Zeile auf `error` mit leerem `folder_path` und `source_ref` `adopt:<Datei-Id>`; `recovery.interrupted` entfernt solche Reste beim Start. Test: `test/adopt.test.js`.

## KI-Aufrufe

Nur über `lib/llm.js`: Gateway `http://llm-gateway:18790/v1`, Token aus `/etc/devbox/llm/token`, Modelle `tier:fast`, `tier:balanced`, `tier:quality`. Nie direkt beim Anbieter.

KI nicht verfügbar (`lib/ai-pause.js`): Antwortet das Gateway 402, 429, 503 oder 502 mit gesperrtem Anbieter, pausiert das DMS (Stand in `meta`). Ein neuer KI-Aufruf darf den Fehler nie verschlucken (`e.aiUnavailable` weiterwerfen). Probeaufruf (`tier:balanced`, `max_tokens` 1) alle 10 Minuten während der Pause, sonst stündlich ohne geglückten Aufruf; der Anbieter hat keine Abfrage für den Kontostand.

## Oberfläche (Pflicht)

- **Farben:** nur `--bh-*` aus `public/css/tokens.css`, hell und dunkel.
- **Dropdown:** `BHSelectCore`: `<div data-bh-select data-options='[{"value":"a","label":"A"}]'>` + `BHSelectCore.mountAll(root)`. Kein natives `<select>`. Standard (Matti 15.11.2026): jede Auswahl ist zum Tippen (Suchfeld, Tippen auf dem geschlossenen Feld öffnet sie) und behält die Breite des längsten Eintrags; `searchable: false` nur in begründeten Sonderfällen.
- **Tabellen:** nur `BHDataTable` über `BHListPage`, mit `storageKey`, nie in einer `.card`. Ausnahme ist `AppShell.list` für kleine statische Listen.
- **Rahmen:** `Navbar.render(tab, me)`, `ModuleSidebar.show(...)`, `AppShell.crumbs(...)`. Seitenknöpfe gehören in den Seitenkopf.
- **Laden:** Rahmen vor dem ersten Request zeichnen, `AppShell.loading` bis die Daten da sind, Links im Modul über `AppShell.links`.
- **Keine Browser-Popups:** kein `window.alert/confirm/prompt`.
- **Icons:** `node scripts/make-app-icons.mjs --out public`, nie von Hand. Nach einer Änderung `?v=` hochzählen.

## Tests

```bash
npm test
```

Startet eine Wegwerf-Instanz auf Port + 36000 mit eigenem `DATA_DIR` unter `.test-tmp/`, nie die laufende App. Alle Suiten und die Coverage-Schwelle müssen grün sein, bevor committet wird. Neues Feature oder neuer Endpoint: neue Testzeile im selben Commit. Neue Lesson Learned: `test/regression-<slug>.test.js`.

## Neue Version

Das Frontend pollt `/dms/api/build-id` alle 60 s und zeigt bei einer neuen `BUILD_ID` einen Hinweis, ohne automatisch neu zu laden.

## Commit

Commit und Pull Request: Skill `bh-github`. Das Commit-Gate installiert `setup/install-precommit.sh` aus dem Skill `bh-webapp-skeleton`.
