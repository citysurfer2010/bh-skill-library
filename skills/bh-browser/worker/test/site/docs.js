'use strict';
/** A document area as portals build it: files as buttons, previews of several kinds, folders without any role. */
const info = ' 14.10.2026 69.0 KB';
const button = (name, script) => `<button type="button" onclick="${script}">${name}${info}</button>`;

const body = `<style>.folder{cursor:pointer}</style>
<div id="preview"></div><p id="list"></p>
<div class="folder" id="annual"><span>Haus- / Jahresabrechnung</span> <span>(7)</span></div>
<div onclick="show('Protokolle')">Protokolle (0)</div>
<div tabindex="0" onclick="show('Plaene')">Wirtschaftspläne (3)</div>
<div aria-expanded="false" class="folder" onclick="this.setAttribute('aria-expanded', 'true'); show('Sonstiges')">Sonstiges</div>
<details><summary>Verträge</summary><p>Mietvertrag</p></details>
<div class="folder" onclick="show('Einstellungen')">Einstellungen</div>
<div class="folder" onclick="show('weg')">Alle löschen (3)</div>
<div class="folder" onclick="show('neu')">Jetzt kostenpflichtig bestellen (1)</div>
<div class="folder" onclick="show('leer')" style="width:20px;height:20px"></div>
<div class="folder"><div onclick="show('innen')">Innen (2)</div></div>
<div class="folder">${'Ein langer Kasten. '.repeat(20)}(9)</div>
${button('Jahresabrechnung 2025 WE 7.pdf', "location.href='/doc/abrechnung.pdf'")}
${button('Protokoll.pdf', "asBlob().then(u => { preview.innerHTML = '<iframe src=' + u + '></iframe>' })")}
${button('Wirtschaftsplan.pdf', 'asBlob().then(u => window.open(u))')}
${button('Anschreiben.pdf', "asData().then(d => { preview.innerHTML = '<embed src=data:application/pdf;base64,' + d + '>' })")}
${button('Hausordnung.pdf', 'dialog(false)')}
${button('Nachtrag.pdf', 'dialog(true)')}
${button('Zaehlerfoto.jpg', "asBlob('/doc/png').then(u => { preview.innerHTML = '<img src=' + u + '>' })")}
${button('Riesig.pdf', "asBlob('/doc/huge').then(u => { preview.innerHTML = '<iframe src=' + u + '></iframe>' })")}
${button('Leer.pdf', 'void 0')}
${button('Abrechnung.pdf löschen', "show('weg')")}
${button('Vertrag.pdf unterschreiben', "show('weg')")}
${button('Beleg.pdf hochladen', "show('weg')")}
${button('Tabelle.xlsx', "show('weg')")}
<button type="button" onclick="show('weg')">Unterlagen</button>
<form method="post" action="/send"><input name="q"><button>Formular.pdf</button></form>
<p>1 - 24 von 27</p>
<ul class="pages"><li><a href="#" onclick="show('Seite1'); return false">1</a></li><li><a href="#" onclick="show('Seite2'); return false">2</a></li><li><a href="javascript:void(0)" onclick="show('Weiterblaettern')">›</a></li></ul>
<nav><a href="#" onclick="show('Ende'); return false">»</a> <a href="#" onclick="show('Naechste'); return false">Nächste</a></nav>
<div><a href="#" onclick="show('frei'); return false">5</a></div>
<div><a href="#" onclick="show('jeSeite'); return false">Einträge pro Seite</a></div>
<script>
const show = (t) => { list.textContent = 'Geöffnet: ' + t; };
annual.addEventListener('click', () => show('Abrechnungen'));
const asData = (from = '/doc/json') => fetch(from).then((r) => r.json()).then((j) => j.data);
const asBlob = (from) => asData(from).then((d) => URL.createObjectURL(new Blob([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))])));
// A preview with its own button: a link to the file, or a script that builds and saves it.
const dialog = (link) => { preview.innerHTML = '<div role="dialog"><p>Vorschau</p>' + (link ? '<a href="/doc/abrechnung.pdf" download>Herunterladen</a>' : '<button type="button">Herunterladen</button>') + '</div>';
  preview.querySelector('button')?.addEventListener('click', () => asBlob().then((u) => { const a = document.createElement('a'); a.href = u; a.download = 'x.pdf'; a.click(); })); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') preview.innerHTML = ''; });
</script>`;

/** Three links per document, as some portals have them: far more than fit into a short list. */
const many = (n) => Array.from({ length: n }, (_, i) => `<div><a href="/doc/abrechnung.pdf?n=${i}"><span style="display:inline-block;width:9px;height:9px"></span></a> <a href="/doc/abrechnung.pdf?n=${i}">Beleg ${i}</a> <a href="/doc/abrechnung.pdf?n=${i}&amp;dl=1">Laden ${i}</a></div>`).join('')
  + '<a href="/doc/nur-symbol"><span style="display:inline-block;width:9px;height:9px"></span></a><a href="/doc/nur-symbol"><span style="display:inline-block;width:9px;height:9px"></span></a>';

/** → true when this module answered. */
function handle({ res, path, html, page, pdf, png }) {
  const json = (buf) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: buf.toString('base64') })); return true; };
  if (path === '/docs') { html(page('Dokumente', body)); return true; }
  if (path === '/many') { html(page('Viele', many(100))); return true; }
  if (path === '/too-many') { html(page('Sehr viele', many(300))); return true; }
  if (path === '/doc/json') return json(pdf);
  if (path === '/doc/png') return json(png);
  if (path === '/doc/huge') return json(Buffer.concat([pdf, Buffer.alloc(3000)]));
  return false;
}
module.exports = { handle };
