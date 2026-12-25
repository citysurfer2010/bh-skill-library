'use strict';
/** The host script against a fake docker: when does the flag appear, when does it go, and does it stay quiet. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, '../../photo-sync/disk-guard.sh');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-'));
const flag = path.join(dir, '.login-needed');
fs.writeFileSync(path.join(dir, 'docker'), `#!/usr/bin/env bash
case $1 in
  inspect) echo "\${FAKE_PAUSED:-false}" ;;
  exec) exit "\${FAKE_PAGE:-3}" ;;
  logs) printf '%s\\n' "$FAKE_LOG"; exit "\${FAKE_LOGS_EXIT:-0}" ;;
esac
`, { mode: 0o755 });
fs.writeFileSync(path.join(dir, 'df'), '#!/usr/bin/env bash\nprintf "Avail\\n20000000\\n"\n', { mode: 0o755 });

function run(log = '', env = {}) {
  const r = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, BH_ICLOUD_HOST_INBOX: dir, BH_ICLOUD_OWNER_UID: String(process.getuid()), FAKE_LOG: log, ...env } });
  assert.equal(r.stdout + r.stderr, '', 'the watch prints nothing');
  return fs.existsSync(flag);
}

const DONE = '2027-01-01 10:00:00 INFO     All photos and videos have been downloaded';
const DENIED = '2027-01-02 10:00:00 INFO     Authentication required for Account. (421)';
const LOGGED_IN = "2027-01-03 10:00:00 INFO     Great, you're all set up. The script can now be run without";

test('a refused login after the last success raises the flag, a later success removes it', () => {
  assert.equal(run(`${DONE}\n${DENIED}\n2027-01-03 INFO     Waiting for 86400 sec...`), true);
  assert.equal(fs.statSync(flag).mode & 0o777, 0o640);
  assert.equal(run(`${DENIED}\n${DONE}`), false);
  assert.equal(run('INFO     Two-factor authentication is required (2fa)'), true);
  assert.equal(run(`${DENIED}\n${LOGGED_IN}`), false);
  assert.equal(run(`${DENIED}\nINFO     Downloaded /data/inbox/a.jpg`), false);
});

test('a waiting login form raises the flag even without a log line', () => {
  assert.equal(run(DONE, { FAKE_PAGE: '0' }), true);
  assert.equal(run(''), false);
});

test('when nothing can be told, the flag stays as it is', () => {
  run(DENIED);
  assert.equal(run('', { FAKE_PAGE: '1' }), true);
  assert.equal(run(DONE, { FAKE_LOGS_EXIT: '1' }), true);
  assert.equal(run(DONE, { FAKE_PAUSED: 'true' }), true);
  assert.equal(run(DONE, { FAKE_PAGE: '1' }), false);
});

test('a link planted in the inbox is replaced, its target stays untouched', () => {
  const target = path.join(dir, 'target');
  fs.writeFileSync(target, 'keep', { mode: 0o600 });
  fs.rmSync(flag, { force: true });
  fs.symlinkSync(target, flag);
  assert.equal(run(DENIED), true);
  assert.equal(fs.lstatSync(flag).isSymbolicLink(), false);
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep');
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
});
