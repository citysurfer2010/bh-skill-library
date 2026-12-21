# BH Keys: Entwicklung

> Das **Wie**: Aufbau, Anmeldung, Tests. Vor jeder Änderung lesen, dazu PRODUCT_CONTEXT.md und LIMITATIONS.md.

## Aufbau

```
server.js              Kern: öffentliche Routen, Anmeldung, Seiten, Fehlerseiten
routes/<modul>.js      Express-Router je Modul, nicht inline in server.js
lib/                   vault (Verschlüsselung), seal (Auftrag an den Browser), portals, login, attempts (Sperren), hosts,
                       edge (Geheimnis des Web-Eingangs, Kopfzeilen), units, gateway, app-caller, usage-log, auth, db (node:sqlite), error-page, assets, config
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

Hinter dem BH-Auth-Proxy `TRUST_PROXY_AUTH=1` setzen: Es gelten `X-User-Email`, `X-User-Name`, `X-User-Role`. Auf dem gemeinsamen Netz erreichen auch andere Container die App: jede Anfrage außer `/health` und `/api/external` braucht `X-Edge-Secret` = `BH_KEYS_EDGE_SECRET`, sonst 401. In Produktion startet die App ohne diesen Wert nicht. Ohne `TRUST_PROXY_AUTH=1` werden die Kopfzeilen ignoriert und nur `DEV_USER_EMAIL` und `DEV_USER_ROLE` zählen. Ohne gültige E-Mail gibt es 401, eine unbekannte Rolle ist `user`.

Es gibt keinen Admin-Bereich: jede angemeldete Person, nur eigene Einträge. Neue Route: Besitzer immer aus `req.user`, dann ein Eintrag in `test/rbac.test.js`.

## Env-Werte

| Wert | Bedeutung |
|---|---|
| `BH_KEYS_KEY` | 64 Hex-Zeichen. Verschlüsselt die gespeicherten Werte. Nie ersetzen ohne Umschlüsseln |
| `BH_KEYS_BROWSER_KEY` | 64 Hex-Zeichen, derselbe Wert im Browser-Dienst (`skills/bh-browser`) |
| `BH_KEYS_EDGE_SECRET` | 64 Hex-Zeichen, setzt nur der Web-Eingang als `X-Edge-Secret` |
| `BH_FINANCE_URL`, `BH_MCP_URL` | Finanzen (`http://bh-apps:<port>`) und Gateway (`http://mcp-gateway:18800/mcp`) |
| `BH_GATEWAY_TOKEN_FILE`, `BH_ACT_AS_FILE` | Standard `/etc/devbox/llm/…`, im Container einzeln eingebunden |

## Ausrollen

Eigener Container `bh-keys` (nicht `bhapp`): `bash /opt/bh-skill-library/platform/keys/setup-keys.sh` als root. Legt die drei
Schlüssel in `/srv/bh-platform/.env` an (nur wenn sie fehlen), Daten in `/srv/bh-keys/data`, Web-Eingang
`/srv/edge/conf/apps/keys.inc`, Kachel im Portal. Wiederholbar. Prüfung ohne Server: `bash platform/test/setup-keys.test.sh`.

## Oberfläche (Pflicht)

- **Farben:** nur `--bh-*` aus `public/css/tokens.css`, hell und dunkel.
- **Dropdown:** `BHSelectCore`: `BHSelectCore.create(host, {...})`. Kein natives `<select>`. Standard (Matti 15.11.2026): jede Auswahl ist zum Tippen (Suchfeld, Tippen auf dem geschlossenen Feld öffnet sie) und behält die Breite des längsten Eintrags; `searchable: false` nur in begründeten Sonderfällen.
- **Tabellen:** nur `BHDataTable` über `BHListPage`, mit `storageKey`, nie in einer `.card`. Ausnahme ist `AppShell.list` für kleine statische Listen.
- **Rahmen:** `Navbar.render(tab, me)`, `AppShell.crumbs(...)`. Seitenknöpfe gehören in den Seitenkopf.
- **Laden:** Rahmen vor dem ersten Request zeichnen, `AppShell.loading` bis die Daten da sind, Links im Modul über `AppShell.links`.
- **Keine Browser-Popups:** kein `window.alert/confirm/prompt`.
- **Icons:** `node scripts/make-app-icons.mjs --out public`, nie von Hand. Nach einer Änderung `?v=` hochzählen.

## Tests

```bash
npm test
```

Startet eine Wegwerf-Instanz auf Port + 36000 mit eigenem `DATA_DIR` unter `.test-tmp/`, nie die laufende App. Alle Suiten und die Coverage-Schwelle müssen grün sein, bevor committet wird. Neues Feature oder neuer Endpoint: neue Testzeile im selben Commit. Neue Lesson Learned: `test/regression-<slug>.test.js`.

## Neue Version

Das Frontend pollt `/keys/api/build-id` alle 60 s und zeigt bei einer neuen `BUILD_ID` einen Hinweis, ohne automatisch neu zu laden.

## Commit

Commit und Pull Request: Skill `bh-github`. Das Commit-Gate installiert `setup/install-precommit.sh` aus dem Skill `bh-webapp-skeleton`.
