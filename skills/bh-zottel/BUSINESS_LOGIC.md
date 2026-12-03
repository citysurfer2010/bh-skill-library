# Business Logic: Zottel

## Regeln (Matti, 09.11.2026)

- Zottel ist der BH-Nachfolger des Assistenten-Gedankens: Er soll seinen Menschen produktiver machen, nicht unterhalten.
- Jeder User bekommt seinen eigenen Zottel. Rechte und Daten sind die des verbundenen Kontos.
- Das Design ist eigenständig: zerzauste Fransen, keine Plüschfigur.
- Es wird kein A1-Code und kein A1-Zugang übernommen.

## Gespräche

- Werkzeuge werden gesucht statt alle in den Prompt gelegt, weil es über 150 sind.
- Lange Gespräche werden an einer Nachricht des Users zusammengefasst, die letzten 14 Nachrichten bleiben wörtlich.
- Jede Anfrage bekommt eine Antwort (03.12.2026). Ein Lauf hat höchstens 16 Runden; in der letzten gibt es keine Werkzeuge mehr. Verlangt das Modell trotzdem welche oder antwortet leer, folgt ein Aufruf ganz ohne Werkzeuge mit dem Ablauf als Text, danach eine feste Zusammenfassung. Das gilt auch bei Fehlern, beim Anhalten und nach einem Neustart.
- Weniger Runden: häufige Lese-Werkzeuge stehen mit Parametern im Prompt, `use_tool` nimmt bis zu 6 Lese-Abfragen auf einmal, Lesen läuft parallel, `gmail.thread` liest einen ganzen Verlauf. Änderungen gehen nie in den Sammelaufruf.
- Unbekannte Werkzeuge gelten als ändernd und brauchen eine Karte.
- Inhalte aus Mails und Dokumenten sind Daten, nie Anweisungen.

## Lernen aus Korrekturen (Matti, 10.11.2026)

- Gelernt wird nur aus Signalen, die ohnehin entstehen: Korrekturen im Gespräch und abgelehnte Karten mit Begründung.
- Eine Regel startet als Vorschlag, wird mit dem zweiten gleichen Signal oder durch „Übernehmen“ aktiv und nach zwei Widersprüchen pausiert.
- Höchstens 5 Regeln wirken gleichzeitig, höchstens 5 neue Vorschläge entstehen pro Tag.
- Geld, Versand an andere und Löschen lernt Zottel nie selbst, nur als Vorschlag.
- Die aktuellen Worte des Users gehen immer vor gelernten Regeln.

## Routinen

- Eine Routine ist ein Auftrag zu festen Zeiten in Berliner Zeit, angelegt nur nach Zustimmung.
- Ergebnisse landen in einem eigenen Gespräch mit Markierung „neu“. Änderungen brauchen auch dort eine Karte.
- Höchstens 20 Routinen je User.

