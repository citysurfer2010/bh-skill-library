'use strict';
/** sync.js: copies, --check finds drift, missing files, unlisted copies and an unpinned library. The repo itself is in sync. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SYNC = path.join(__dirname, '..', 'sync.js');
const run = (args, root) => spawnSync(process.execPath, [SYNC, ...args], { env: { ...process.env, ...(root ? { BH_UI_ROOT: root } : {}) }, encoding: 'utf8' });
const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));

test('copies what is listed, --check turns red on every difference', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bhui-'));
  try {
    const pin = read('manifest.json').modules['bh-document-viewer'].npm;
    for (const [app] of Object.entries(read('consumers.json')).filter(([, list]) => list.includes('bh-document-viewer'))) {
      fs.mkdirSync(path.join(root, app), { recursive: true });
      fs.writeFileSync(path.join(root, app, 'package.json'), JSON.stringify({ dependencies: pin }));
    }
    assert.equal(run(['--check'], root).status, 1, 'nothing there yet');
    assert.equal(run([], root).status, 0);
    assert.equal(run(['--check'], root).status, 0);
    const copy = path.join(root, 'apps/cases/public/components/bh-side-drawer.js');
    fs.appendFileSync(copy, '// local change\n');
    const red = run(['--check'], root);
    assert.equal(red.status, 1);
    assert.match(red.stderr, /apps\/cases\/public\/components\/bh-side-drawer\.js: weicht von der Quelle ab/);
    assert.equal(run(['--check', 'dms'], root).status, 0, 'only the named app');
    assert.equal(run(['cases'], root).status, 0);
    assert.equal(run(['--check'], root).status, 0);
    const stray = path.join(root, 'apps/cases/public/css/bh-document-viewer.css');
    fs.mkdirSync(path.dirname(stray), { recursive: true }); fs.writeFileSync(stray, 'x');
    assert.match(run(['--check'], root).stderr, /Kopie ohne Eintrag/);
    fs.rmSync(stray);
    fs.writeFileSync(path.join(root, 'apps/dms/package.json'), JSON.stringify({ dependencies: { 'pdfjs-dist': '^6.5.438' } }));
    assert.match(run(['--check'], root).stderr, /fest auf 6\.5\.438/);
    assert.match(run(['--check', 'nirgends'], root).stderr, /consumers\.json/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('every file of the manifest exists and stays under 200 lines; the repo is in sync', () => {
  for (const [name, spec] of Object.entries(read('manifest.json').modules)) {
    for (const file of [...(spec.js || []), ...(spec.css || []), ...(spec.lib || [])]) {
      const text = fs.readFileSync(path.join(__dirname, '..', 'modules', file), 'utf8');
      assert.ok(text.split('\n').length <= 200, `${name}: ${file}`);
    }
  }
  if (!fs.existsSync(path.join(__dirname, '..', '..', '..', 'apps'))) return; // the skill alone, without the repo around it
  const r = run(['--check']);
  assert.equal(r.status, 0, r.stderr);
});
