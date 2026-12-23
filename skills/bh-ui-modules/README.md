# BH UI-Module einbauen

## 1. App eintragen

`skills/bh-ui-modules/consumers.json`:

```json
{ "apps/meineapp": ["bh-side-drawer", "bh-document-viewer"] }
```

Dann `scripts/sync-ui-modules.sh meineapp`. Ziele: `js` → `public/components`, `css` → `public/css`, `lib` → `lib`.

## 2. Nur für die Dokumentenanzeige

1. `package.json`: `"pdfjs-dist": "6.5.438"` (fest, ohne `^`), danach `npm install`.
2. `server.js`, hinter der Anmeldung:

   ```js
   require('./lib/bh-pdfjs-assets').mount(app); // /vendor/pdfjs/… aus node_modules, kein CDN
   ```

3. `lib/assets.js`: `bh-document-viewer` in die CSS-Module aufnehmen. Die JS-Teile liegen in `public/components` und kommen mit dem Bündel; ohne Bündel alle `bh-document-viewer*.js` als `<script>` laden.
4. `window.APP_BASE` muss gesetzt sein (Pfad-Präfix der App), sonst `pdfjsBase` angeben.
5. Eine Route, die die Datei **nach den Rechten der App** ausliefert (`Content-Type` aus den Bytes, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, Größengrenze). Vorbild: `apps/dms/routes/content.js`.

## Dokumentenanzeige

```js
const viewer = BHDocumentViewer.mount(host, {
  documents: [
    { title: 'Anschreiben', url: `${window.APP_BASE}/api/sends/7/files/1`, mime: 'application/pdf', pages: 2, fileName: 'Anschreiben.pdf' },
    { title: 'Anlage Foto', url: `${window.APP_BASE}/api/sends/7/files/2`, mime: 'image/jpeg' },
  ],
  active: 0,                 // welches Dokument zuerst
  user: me.email,            // Zoom und Seitenübersicht werden je Person gemerkt
  onReady: ({ index, pages }) => {},
  onError: (message) => {},  // deutscher Klartext; die Anzeige zeigt ihn selbst mit „Datei öffnen“
});
await viewer.ready;          // erstes Dokument geladen oder mit Fehler angezeigt
viewer.show(1);              // anderes Dokument
viewer.page(3);              // zu Seite 3
viewer.destroy();            // gibt Worker, Zeichenflächen und Speicher frei
```

Der Host braucht eine **Höhe** (die Anzeige füllt ihn, mindestens 320 px), zum Beispiel `height: min(72vh, 760px)`.

- Wird die Seite um die Anzeige neu gezeichnet (etwa `BHSideDrawer.update`), hält `viewer.attach(neuerHost)` das geladene Dokument samt Seite und Zoom; der Aufruf muss im selben Schritt wie das Neuzeichnen passieren. `false` heißt: neu `mount`en.
- Verschwindet der Host aus der Seite, räumt die Anzeige selbst auf.
- pdf.js wird erst mit dem ersten PDF geladen, Bilder brauchen es nicht.

Bedienung: Seitenübersicht, Seite wählen, Verkleinern/Vergrößern, Auf Breite, Ganze Seite, Textsuche (Strg+F, Enter/Umschalt+Enter), Text markieren und kopieren, Drehen, Vollbild, Drucken, Herunterladen, Umschalter bei mehreren Dokumenten. Tasten im Fokus: `+` `-` `0` `r`, Pos1/Ende, Pfeil links/rechts, Esc schließt Suche oder Vollbild. Touch: zwei Finger zoomen.

Grenzen: Passwortgeschützte PDFs werden nicht geöffnet. Auf Touch-Geräten öffnet „Drucken“ die Datei in der Anzeige des Systems, dort wird gedruckt. Drehen gilt nur für die Ansicht, nicht für Druck und Herunterladen. Ausfüllfelder und Links in PDFs sind nicht bedienbar.

## Rechte Leiste

```js
BHSideDrawer.open({ title, body, label, storageKey: 'meineapp-detail', width: 640, onClose, prev, next, position });
BHSideDrawer.update({ title, body, prev, next, position });
BHSideDrawer.close({ silent: true });
```

- Breite ziehen am linken Rand: mindestens 360 px, höchstens 80 % der Seite. Pfeiltasten ±24 px, Pos1 ganz breit, Ende ganz schmal.
- Die Breite wird je `storageKey` und App (`window.APP_BASE`) gemerkt. Doppelklick oder Enter am Griff setzt auf `width` (sonst 480 px) zurück.
- Ab 1100 px macht die Seite der Leiste Platz (`#bhs-main`), höchstens bis die Liste zu schmal würde; eine noch breitere Leiste liegt darüber.
- Bis 720 px Seitenbreite: ganze Seite mit „Zurück“, kein Griff.
- `title` und `body` sind HTML, der Aufrufer maskiert seine Daten.

## Rechte Spalte einer Seite

Für eine Seite mit fester rechter Spalte (kein Panel), etwa die Sendung in BH Versand:

```js
BHSideColumn.attach({ column: grid.querySelector('.side'), storageKey: 'meineapp-record',
  onWidth: (px) => { grid.style.gridTemplateColumns = px ? `minmax(0, 1fr) ${px}px` : ''; } });
```

Der Elternknoten der Spalte braucht `position: relative`. Grenzen, Tasten, Merken und Zurücksetzen wie bei der rechten Leiste; bis 720 px kein Griff. Nach jedem Neuzeichnen der Seite neu aufrufen; der alte Griff verschwindet mit der alten Spalte.

## Feldarten

```html
<input class="bh-input" name="on" data-kind="date">   <!-- Kalender, 05.01.2027 -->
<input class="bh-input" name="at" data-kind="time">   <!-- Uhr, 09:30 -->
<input class="bh-input" name="sum" data-kind="euro">  <!-- Euro-Zeichen, 1.234,50 -->
<input class="bh-input" name="iban" data-kind="iban"> <!-- Viererblöcke -->
```

- Wirkt von selbst, auch auf Felder, die erst später gezeichnet werden; `placeholder="TT.MM.JJJJ"` allein zählt als Datum.
- Beim Verlassen steht der Wert in der üblichen Schreibweise im Feld, bevor die App `change` hört. Was nicht passt, bleibt stehen; prüfen und melden muss weiter die App.
- `lib/assets.js`: `bh-field-kinds` bei den CSS-Modulen ergänzen.
