# BH Vorgänge: Entwicklung

> Das **Wie**: Aufbau, Anmeldung, Tests. Vor jeder Änderung lesen, dazu PRODUCT_CONTEXT.md und LIMITATIONS.md.

## Aufbau

```
server.js              Kern: öffentliche Routen, Anmeldung (nur Admins), Seiten, Fehlerseiten
routes/table.js        Alle Routen einmal, je Route der Name des Werkzeugs (skills/bh-cases)
routes/cases.js        Dieselbe Tabelle unter /api (Oberfläche) und /api/external (App-Schlüssel)
lib/cases.js, case-update.js, query.js     Anlegen, ändern, Liste
lib/types.js, type-data.js, type-seed.js, type-upgrade.js, rules.js   Vorgangsarten und ihre Regeln als Daten (Upgrade: PRAGMA user_version)
lib/notices.js, holidays.js, parents.js, followups.js   Fristvorschläge, Hauptvorgang-Regeln, Folgevorgänge
lib/costs.js, payment*.js, open-payments.js, subject.js   Kosten, Zahlung
  (payment-core: gemeinsam und Übernahme alter Verknüpfungen; payment: Stand, Bestätigen, Bezahlt; payment-prepare; payment-suggest)
lib/letters.js, mail.js, gateway.js, jobs.js   BH Versand, E-Mails (MCP-Gateway), 15-Minuten-Lauf
lib/tasks.js, task-mail.js, mail-text.js       Aktionen, E-Mail-Entwurf lesen und senden
lib/mail-intake.js, mail-read.js, llm.js       E-Mails zuordnen und zusammenfassen (LLM-Gateway)
lib/case-rule.js, triage.js                    Wann ein Vorgang nötig ist (einzige Stelle), Urteil über eine E-Mail oder ein Dokument
lib/doc-intake.js, proposals.js                Neue DMS-Dokumente zuordnen, Vorschläge für neue Vorgänge
lib/tree.js, access.js, events.js, checks.js, links.js, targets.js, apps.js, people.js
public/components/     case-*.js (Board, Meine, Liste, Seitenpanel, Neu, Einstellungen), Rahmen aus dem Skeleton
                       Seitenpanel: case-specs.js sagt, welche Felder es gibt, case-fields.js zieht sie nach,
                       ohne ein Feld mit Fokus oder ungespeicherter Eingabe zu ersetzen; nie das Panel neu aufbauen
test/                  run-all.sh; cases, utility, review prüfen lib/ ohne Server; browser braucht Playwright
```

Regel: höchstens 200 Zeilen je Datei. Neue Route: in `routes/table.js` und als Werkzeug in `skills/bh-cases` (Test dort vergleicht beides). Adressen der anderen Apps: `BH_FINANCE_URL`, `BH_CONTACTS_URL`, `BH_DMS_URL`, `BH_DISPATCH_URL`, Gateway `BH_MCP_URL` (Vorgabe: Ports auf demselben Rechner). Menschliche Bestätigungen (Buchung zuordnen, Zahlung bestätigen, QR, bezahlt, verwerfen) stehen in `PERSON` in `routes/table.js`: nur Oberfläche, nie Werkzeug.

## Starten

```bash
DEV_USER_EMAIL=ich@beispiel.de DEV_USER_ROLE=admin npm start   # lokal
bash scripts/app.sh start                                      # im Hintergrund, Log in data/app.log
```

## Anmeldung und Rollen

Hinter dem BH-Auth-Proxy `TRUST_PROXY_AUTH=1` setzen: Es gelten `X-User-Email`, `X-User-Name`, `X-User-Role`. Die App darf dann nur über den Proxy erreichbar sein, deshalb lauscht sie standardmäßig auf 127.0.0.1. Ohne `TRUST_PROXY_AUTH=1` werden die Kopfzeilen ignoriert und nur `DEV_USER_EMAIL` und `DEV_USER_ROLE` zählen. Ohne gültige E-Mail gibt es 401, eine unbekannte Rolle ist `user`.

Die App ist nur für Admins; jede neue Route steht in `test/rbac.test.js` (die Tabelle wird dort automatisch geprüft).

## Oberfläche (Pflicht)

- **Farben:** nur `--bh-*` aus `public/css/tokens.css`, hell und dunkel.
- **Dropdown:** `BHSelectCore`: `BHSelectCore.create(host, {value, options, onChange, label})`. Kein natives `<select>`. Standard (Matti 15.11.2026): jede Auswahl ist zum Tippen (Suchfeld, Tippen auf dem geschlossenen Feld öffnet sie) und behält die Breite des längsten Eintrags; `searchable: false` nur in begründeten Sonderfällen.
- **Tabellen:** nur `BHDataTable` über `BHListPage`, mit `storageKey`, nie in einer `.card`. Ausnahme ist `AppShell.list` für kleine statische Listen.
- **Rahmen:** `Navbar.render(tab, me)`, `ModuleSidebar.show(...)`, `AppShell.crumbs(...)`. Seitenknöpfe gehören in den Seitenkopf.
- **Laden:** Rahmen vor dem ersten Request zeichnen, `AppShell.loading` bis die Daten da sind, Links im Modul über `AppShell.links`.
- **Keine Browser-Popups:** kein `window.alert/confirm/prompt`.
- **Icons:** `node scripts/make-app-icons.mjs --out public`, nie von Hand. Nach einer Änderung `?v=` hochzählen.

## Tests

```bash
npm test
```

Startet eine Wegwerf-Instanz auf Port 23400 (`TEST_PORT`) mit eigenem `DATA_DIR` unter `.test-tmp/`, nie die laufende App. Alle Suiten und die Coverage-Schwelle müssen grün sein, bevor committet wird. `browser.test.js` wird ohne Playwright übersprungen. Neues Feature oder neuer Endpoint: neue Testzeile im selben Commit. Neue Lesson Learned: `test/regression-<slug>.test.js`.

## Neue Version

Das Frontend pollt `/cases/api/build-id` alle 60 s und zeigt bei einer neuen `BUILD_ID` einen Hinweis, ohne automatisch neu zu laden.

## Commit

Commit und Pull Request: Skill `bh-github`. Das Commit-Gate installiert `setup/install-precommit.sh` aus dem Skill `bh-webapp-skeleton`.

## Ausliefern
Reihenfolge: erst BH Finanzen, dann BH Vorgänge. BH Vorgänge braucht die Schnittstellen `attach`, `detach`, `confirm`, `private` und `account`; fehlen sie, meldet der Vorgang eine Störung und verwirft nichts.
