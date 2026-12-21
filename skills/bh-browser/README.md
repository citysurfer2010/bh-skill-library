# bh-browser: Betrieb

Zentraler Browser der BH Platform. Läuft dauerhaft als Container `bh-browser` (`restart unless-stopped`), arbeitet die Warteschlange selbst ab, unabhängig von Zottel oder einem offenen Gespräch. Chromium startet erst, wenn ein Auftrag oder eine Sitzung da ist, und geht nach dem Leerlauf wieder zu.

## Bauen und starten

```bash
bash /opt/bh-skill-library/skills/bh-browser/setup/setup-browser.sh   # Root auf dem BH-Server, idempotent
bash /opt/bh-skill-library/platform/gateway/setup-mcp-gateway.sh      # Gateway: Umgebung und Netz, danach läuft browser_*
```

Das Skript legt `BH_BROWSER_TOKEN` und `BH_KEYS_BROWSER_KEY` (für `browser_login`, 64 Hex-Zeichen; denselben Wert braucht BH Keys) in `/srv/bh-platform/.env` an, baut `bh-browser:current`, erstellt das Netz `bh-browser-net` und startet den Container mit `--memory 900m --memory-swap 900m --cpus 0.8 --pids-limit 512 --read-only --cap-drop ALL`, Daten in `/srv/bh-browser/data` (SQLite `jobs.db`), Schlüssel in `/srv/bh-browser/run/token` und `/srv/bh-browser/run/login-key`. Der Prozess läuft mit `nice -n 10`.

## Prüfen

```bash
docker ps --filter name=bh-browser
docker exec bh-browser node -e "fetch('http://127.0.0.1:3810/health').then(r=>r.json()).then(console.log)"   # {ok, contexts, max, waiting, browser}
docker logs --tail 50 bh-browser
docker stats --no-stream bh-browser          # Speicher unter 900 MiB, Leerlauf nur der Node-Prozess
```

Im Gateway: `docker logs mcp-gateway`, bei fehlendem `browser_*` prüfen, ob `BH_BROWSER_URL` und `BH_BROWSER_TOKEN` in `/srv/mcp-gateway/nas.env` stehen (setup-mcp-gateway.sh erneut laufen lassen) und `docker network inspect bh-browser-net` den Container `mcp-gateway` zeigt.

## Tests (ohne Produktion)

```bash
cd skills/bh-browser/worker
docker build -t bh-browser:test .
# Einheiten und Lauf gegen eine lokale Testseite mit echtem Chromium, ohne Netz:
docker run --rm --network none --memory 900m --shm-size 256m -e HOME=/tmp --entrypoint node \
  -v "$PWD/test:/worker/test:ro" -v "$PWD/lib:/worker/lib:ro" -v "$PWD/server.js:/worker/server.js:ro" bh-browser:test --test --test-concurrency=1 test/
cd ../server && node --test test/server.test.js
```

## Test-Schalter

`BH_BROWSER_TEST_LOOPBACK=1` erlaubt http und `127.0.0.1` für die lokale Testseite. Er wirkt nur mit `NODE_ENV=test`; sonst verweigert der Worker den Start. Im Betrieb nie setzen.

## Betriebsregeln

- Neustart ist unkritisch: laufende Aufträge werden als abgebrochen markiert, wartende bleiben. Nicht zur vollen Stunde, nicht während jemand ein Formular freigibt.
- Ergebnisse (Seite und letztes Bildschirmfoto) liegen 7 Tage in `jobs.db` und können Formularinhalte enthalten, also Personendaten. Nie sichern oder weitergeben, wie die übrigen App-Daten behandeln.
- Mehr als 2 Kontexte gleichzeitig gibt der Server (1 CPU) nicht her; `MAX_CONTEXTS`, `IDLE_MS` und `PORTAL_IDLE_MS` sind nur zum Testen als Umgebungsvariable lesbar.
- Pings an Apps (`webhookUrl`): `BH_BROWSER_WEBHOOK_NET=1` in der `.env`, dann das Setup-Skript erneut ausführen.
