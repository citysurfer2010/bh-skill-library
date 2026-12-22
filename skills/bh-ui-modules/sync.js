'use strict';
/**
 * Copies the modules of this skill into the apps listed in consumers.json (called by scripts/sync-ui-modules.sh).
 *   node sync.js [--check] [app…]       app: „dms“ or „apps/dms“
 * --check changes nothing; exit 1 when a copy differs, is missing, or an app holds a copy without being listed.
 * Target per kind: js → public/components, css → public/css, lib → lib. Environment BH_UI_ROOT: repo root (tests).
 */
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const ROOT = process.env.BH_UI_ROOT || path.join(HERE, '..', '..');
const TARGET = { js: 'public/components', css: 'public/css', lib: 'lib' };
const read = (f) => JSON.parse(fs.readFileSync(path.join(HERE, f), 'utf8'));

function run(argv) {
  const check = argv.includes('--check');
  const only = argv.filter((a) => a !== '--check').map((a) => (a.includes('/') ? a.replace(/\/$/, '') : `apps/${a}`));
  const { modules } = read('manifest.json');
  const consumers = read('consumers.json');
  const problems = [];
  const unknown = only.filter((a) => !consumers[a]);
  for (const a of unknown) problems.push(`${a}: steht nicht in skills/bh-ui-modules/consumers.json`);

  const apps = fs.existsSync(path.join(ROOT, 'apps')) ? fs.readdirSync(path.join(ROOT, 'apps')).map((a) => `apps/${a}`) : [];
  for (const app of new Set([...Object.keys(consumers), ...apps])) {
    if (only.length && !only.includes(app)) continue;
    const wanted = consumers[app] || [];
    for (const [name, spec] of Object.entries(modules)) {
      for (const [kind, dir] of Object.entries(TARGET)) {
        for (const file of spec[kind] || []) {
          const source = path.join(HERE, 'modules', file);
          const copy = path.join(ROOT, app, dir, file);
          const rel = path.relative(ROOT, copy);
          if (!wanted.includes(name)) {
            if (fs.existsSync(copy)) problems.push(`${rel}: Kopie ohne Eintrag „${name}“ in consumers.json`);
            continue;
          }
          const same = fs.existsSync(copy) && fs.readFileSync(copy).equals(fs.readFileSync(source));
          if (same) continue;
          if (check) problems.push(`${rel}: ${fs.existsSync(copy) ? 'weicht von der Quelle ab' : 'fehlt'}`);
          else { fs.mkdirSync(path.dirname(copy), { recursive: true }); fs.copyFileSync(source, copy); console.log(`kopiert: ${rel}`); }
        }
      }
      // the pinned version of a library the module needs
      if (!wanted.includes(name) || !spec.npm) continue;
      const pkg = path.join(ROOT, app, 'package.json');
      const deps = fs.existsSync(pkg) ? JSON.parse(fs.readFileSync(pkg, 'utf8')).dependencies || {} : {};
      for (const [dep, version] of Object.entries(spec.npm)) if (deps[dep] !== version) problems.push(`${app}/package.json: „${dep}“ muss fest auf ${version} stehen`);
    }
    for (const name of wanted) if (!modules[name]) problems.push(`${app}: Modul „${name}“ gibt es nicht`);
  }
  for (const p of problems) console.error(`FEHLER ${p}`);
  if (check && problems.length) console.error('Kopien erneuern mit scripts/sync-ui-modules.sh, Änderungen nur in skills/bh-ui-modules/modules.');
  return problems.length ? 1 : 0;
}

process.exitCode = run(process.argv.slice(2));
