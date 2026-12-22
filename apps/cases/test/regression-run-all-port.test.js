'use strict';
/** run-all.sh: when its own instance does not come up (port taken), it stops and shows the server log; its port is below the ephemeral range. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { APP, tmpDir } = require('./helpers');

const script = fs.readFileSync(path.join(__dirname, 'run-all.sh'), 'utf8');

test('default port is below 32768 and outside 3300 to 3500', () => {
  const port = Number(/PORT="\$\{TEST_PORT:-(\d+)\}"/.exec(script)?.[1]);
  assert.ok(port > 3500 && port < 32768, `port ${port}`);
});

test('somebody else answers on the port: clear message and log, no suite runs', async () => {
  // a copy of the script next to an app that cannot start, so no real suite can ever run from here
  const app = tmpDir();
  fs.mkdirSync(path.join(app, 'test'));
  fs.copyFileSync(path.join(APP, 'test', 'run-all.sh'), path.join(app, 'test', 'run-all.sh'));
  fs.writeFileSync(path.join(app, 'server.js'), "console.error('Port belegt (Beispiel)'); process.exit(1);\n");
  const other = http.createServer((req, res) => res.end('{}'));
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  const out = await new Promise((resolve) => {
    const child = spawn('bash', [path.join(app, 'test', 'run-all.sh')], { env: { ...process.env, TEST_PORT: String(other.address().port) }, timeout: 60_000 });
    let text = '';
    child.stdout.on('data', (d) => { text += d; });
    child.on('close', (code) => resolve({ code, text }));
  });
  other.close();
  assert.notEqual(out.code, 0);
  assert.match(out.text, /eigene Testinstanz läuft nicht/);
  assert.match(out.text, /Port belegt \(Beispiel\)/);
  assert.doesNotMatch(out.text, /Validate|Coverage/);
});
