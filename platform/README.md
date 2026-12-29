# BH Platform: Server-Einrichtung

Ein Container je User mit opencode und direktem Terminal. User bekommen auf dem VPS
kein Konto; ihr SSH-Schluessel gilt nur fuer ihren eigenen Container.

## Bedienung (als root auf dem VPS)

    devbox add <name> <pubkey-datei>     # gibt den ssh-Befehl fuer den User aus
    devbox list
    devbox set-key <name> <pubkey-datei>
    devbox rotate-llm-token <name>
    devbox recreate <name>|--all         # nach neuem Image, Home bleibt
    devbox remove <name> [--purge]       # ohne --purge bleiben die Daten

Neues Image / geaenderte Host-Dateien: Ordner nach `/opt/devbox-src` ausrollen, `./setup.sh`,
danach `devbox recreate --all`. Test von aussen: `test/smoke.sh <admin-key>`.

## Grenzen

| Ebene | Massnahme |
|---|---|
| Zugang | sshd im Container als uid 1000, nur Schluessel; je User ein Port ab 2201 |
| Prozess | keine Capabilities, no-new-privileges, keine setuid-Dateien, kein sudo, Root-FS read-only |
| Host | userns-remap: uid 1000 im Container ist uid 101000 auf dem Host, root dort unprivilegiert |
| Netz | je User ein Netz; `devbox-firewall` sperrt Host, private Netze, Metadaten, SMTP |
| Ressourcen | je User 2,5 GB RAM, 0,9 CPU, 512 Prozesse, 10 GB eigenes Dateisystem (ueberschreibbar per `DEVBOX_*`) |

Gemeinsame Dienste werden per `docker network connect` in die User-Netze gehaengt, `llm-gateway` und
`mcp-gateway` automatisch. Bekannte Grenze: userns-remap nutzt fuer alle Container dieselbe
uid-Abbildung; ein Kernel-Ausbruch waere vom Host getrennt, aber nicht von den anderen Usern.

Docker-veroeffentlichte Ports umgehen UFW. Neue `-p`-Freigaben sind daher sofort oeffentlich.

## GitHub

Host: Zugriff auf `bh-skill-library` per Deploy-Key `/root/.ssh/bh_skill_library` (`~/.ssh/config`).
Container: `gh` ist vorinstalliert. Jeder User meldet sich selbst an, gespeichert wird im eigenen Home:

    gh auth login        # GitHub.com, HTTPS, "Login with a web browser"
    gh auth setup-git
    git config --global user.name "..." ; git config --global user.email "..."

## Skills

`/opt/bh-skill-library` aktualisiert sich stuendlich (`bh-skills-sync.timer`) und ist schreibgeschuetzt in jedem Container eingehaengt.

**Sicherung:** `bh-backup.timer` sichert jede Nacht (02:40 UTC) alle App-Datenbanken (`/srv/bh-apps/*/data/app.db`, `keys.db` von `bh-keys`, `auth.db`, die Familien-Datenbanken des Gateways als `family-*.db`, konsistent ueber die SQLite-Backup-API im Container, mit `integrity_check`) und die Konfigurationsordner nach `/srv/bh-backup/` als `bh-backup-<zeit>.tar.zst.gpg` (AES256, Schluessel `/root/.config/bh-backup/key`, ohne ihn ist das Archiv nicht lesbar: Schluessel zusaetzlich im Passwortmanager aufbewahren). 14 Tage, Stand in `last.json`. Einrichten: `install -m 755 platform/host/bh-backup.sh /usr/local/sbin/bh-backup && install -m 644 platform/host/bh-backup.{service,timer} /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now bh-backup.timer`. Wiederherstellen: `gpg -d --batch --passphrase-file /root/.config/bh-backup/key <archiv> | zstd -d | tar -x -C <ordner>`. Familien-Datenbank zurueckspielen: `mcp-gateway` stoppen, `db/family-<name>.db` nach `/srv/mcp-gateway/family/<name>.db` kopieren (Eigentuemer und Rechte wie die Nachbardateien), alte `-wal` und `-shm` daneben loeschen, wieder starten.

## Gateways

`gateway/setup-gateway.sh` startet das LLM-Gateway (Tageslimit 10 EUR), `gateway/setup-mcp-gateway.sh` das MCP-Gateway.
Beide haben keine veroeffentlichten Ports. Jeder User bekommt beim Anlegen ein Token, das fuer beide gilt.

## Geheimnisse

Tokens und Passwoerter stehen ausschliesslich in `/srv/bh-platform/.env` (root, Rechte 600), nie in Einzeldateien
oder im Repo. Setup-Skripte erzeugen daraus je Dienst nur die Werte, die er braucht. Enthalten sind
`CLOUDFLARE_API_TOKEN`, `MELIOUS_API_KEY`, `LLM_PROXY_TOKEN`.

## Web-Eingang

`edge/setup-cloudflare.py` setzt DNS und Tunnel, `edge/setup-edge.sh` startet nginx und `cloudflared`. Der Server oeffnet dafuer
keine Ports. Domain und DKIM stehen als `EDGE_DOMAIN` und `BH_DKIM` in der `.env`.

## Apps

`apps/setup-apps.sh` startet den Container `bh-apps`. Danach als root:

    bhapp deploy <slug> <pfad> ["Beschreibung"] [--admin]
    bhapp list
    bhapp logs <slug>
    bhapp remove <slug> [--purge]

Die App entsteht mit `init.sh <slug> "<Titel>" --base /<slug>` und liegt danach zum Beispiel unter
`/srv/devbox/users/<user>/home/projects/<slug>`. `deploy` faehrt zuerst die Tests. Rote Tests rollen nichts aus,
kommt die App nicht hoch, bleibt der vorherige Stand aktiv. Erreichbar ist sie unter `apps.<domain>/<slug>/`, nur nach Anmeldung.

**BH Keys** (`apps/keys`, Zugänge zu Portalen) laeuft nicht in `bh-apps`, sondern im eigenen Container `bh-keys`, damit keine andere App Schluessel oder Datenbank lesen kann: `bash /opt/bh-skill-library/platform/keys/setup-keys.sh` (root, wiederholbar; Daten `/srv/bh-keys/data`, Schluessel in `.env`, Teil der Nachtsicherung). Kein `bhapp deploy keys`.

## Heimnetz

`home-link/setup-home-link.sh` verbindet den Host per WireGuard mit dem Heimnetz. Geroutet wird nur `BH_NAS_IP` aus der `.env`, nie der
gesamte Verkehr; die User-Container bleiben getrennt. Die Verbindung laesst sich in der Fritzbox jederzeit loeschen.

## Beamer-Entwicklung

`beamer-dev/` enthält die Hilfen für Samsung-Zertifikat und App-Installation (virtueller Bildschirm, Browser-Wrapper, `bh-screen-deploy`).
Der Weg ist in `skills/bh-beamer/BUSINESS_LOGIC.md` beschrieben; nach der Einrichtung werden Bildschirm und Browser wieder entfernt.
