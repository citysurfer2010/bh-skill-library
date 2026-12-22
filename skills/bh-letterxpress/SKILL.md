---
name: bh-letterxpress
description: Briefe per Post über LetterXpress (drucken, kuvertieren, einliefern), auch als Einschreiben. Vorher prüfen, welche Anschrift im Adressfeld gelesen wird und was es kostet; Aufträge ansehen und innerhalb von 15 Minuten stornieren.
---

# Skill: BH Briefversand (LetterXpress)

## Zweck

Echte Briefe aus einem PDF, über das zentrale MCP-Gateway. Konto der Familie bei LetterXpress (Guthaben, ohne Vertrag), API v3.

## Werkzeuge

| Tool | Zweck |
|---|---|
| `letterxpress_balance` | Guthaben in Euro. |
| `letterxpress_price` | Preis eines Briefs (`pages`, `color`, `duplex`, `international`, `registered`: none, einwurf, einschreiben). |
| `letterxpress_check_letter` | Testlauf ohne Versand: Anschrift im Adressfeld, Seiten, Preis. Der Testauftrag wird sofort wieder gelöscht. |
| `letterxpress_send_letter` | Sendet den Brief wirklich (kostet Geld). |
| `letterxpress_jobs`, `letterxpress_job` | Aufträge mit Status, Preis und Sendungsnummer bei Einschreiben. |
| `letterxpress_cancel_job` | Storniert, nur in den ersten 15 Minuten. |

## Regeln

- Senden nur nach Bestätigung auf einer Karte mit Anschrift, Preis und Guthaben (Zottel: `post_letter`), nie per Wort, nie „Immer erlauben“.
- Die Anschrift muss im Fenster stehen (DIN 5008, so legt `google_docs_createLetter` den Brief an); ohne erkannte Anschrift wird nicht gesendet.
- Einschreiben: LetterXpress druckt den Code ins Fenster. 50 bis 67 mm von oben müssen frei sein, Absender 45 bis 50 mm, Anschrift 67 bis 90 mm (Formblatt von LetterXpress). `letterxpress_check_letter` mit `registered` meldet Verstöße als `problem`, `letterxpress_send_letter` sendet dann nicht.
- Zugang nur für die Eltern (`users` in `servers.json`).
- Konto und Schlüssel nur in `/srv/bh-platform/.env` (`BH_LETTERXPRESS_USER`, `BH_LETTERXPRESS_KEY`), nie im Repo. Ohne beides gibt es die Werkzeuge nicht.
