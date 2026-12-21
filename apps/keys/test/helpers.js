'use strict';
/**
 * Boots the app in this process on a free port. DATA_DIR is always a throwaway folder, never the real database.
 * Without TRUST_PROXY_AUTH and DEV_USER_* every test starts from zero.
 */
const fs = require('fs');
const path = require('path');

const APP = path.join(__dirname, '..');
function tmpDir() {
  const base = process.env.TEST_TMP || path.join(APP, '.test-tmp');
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, 'case-'));
}
if (!process.env.DATA_DIR) process.env.DATA_DIR = tmpDir();
// Throwaway keys and act-as secret, never the real ones.
process.env.BH_KEYS_KEY ||= '11'.repeat(32);
process.env.BH_KEYS_BROWSER_KEY ||= '22'.repeat(32);
if (!process.env.BH_ACT_AS_FILE) {
  process.env.BH_ACT_AS_FILE = path.join(tmpDir(), 'act-as-secret');
  fs.writeFileSync(process.env.BH_ACT_AS_FILE, 'test-act-as-secret-0123456789abcdef');
}
// Nothing in a test may reach a real finance app or gateway.
process.env.BH_FINANCE_URL ||= 'http://127.0.0.1:9';
process.env.BH_MCP_URL ||= 'http://127.0.0.1:9/mcp';

function resetAuthEnv(env = {}) {
  for (const k of ['TRUST_PROXY_AUTH', 'DEV_USER_EMAIL', 'DEV_USER_ROLE', 'BH_KEYS_EDGE_SECRET']) delete process.env[k];
  Object.assign(process.env, env);
}

async function startApp() {
  resetAuthEnv({ TRUST_PROXY_AUTH: '1' });
  const app = require('../server');
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (url, { as, role, name, method = 'GET', body, headers = {}, ...rest } = {}) => fetch(base + url, {
    method,
    redirect: 'manual',
    headers: {
      ...(as ? { 'x-user-email': as } : {}),
      ...(role ? { 'x-user-role': role } : {}),
      ...(name ? { 'x-user-name': name } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    ...rest,
  });
  return { base, call, close: () => new Promise((r) => server.close(r)) };
}

const appHeaders = (email, extra = {}) => ({ 'x-act-as-secret': fs.readFileSync(process.env.BH_ACT_AS_FILE, 'utf8').trim(), 'x-act-as-email': email, 'x-app-name': 'testapp', ...extra });
const entry = (over = {}) => ({ name: 'Hausverwaltung Beispiel', url: 'https://portal.beispiel.de/login', username: 'kennung-erika.mustermann', password: 'Geheim!Passwort-4711', note: 'PIN-Notiz-9999', auto: false, ...over });

module.exports = { APP, tmpDir, resetAuthEnv, startApp, appHeaders, entry };
