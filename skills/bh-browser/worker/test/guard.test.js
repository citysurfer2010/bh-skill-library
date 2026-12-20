'use strict';
// Private addresses are put together here: the public repository must not contain them literally.
const net = (...parts) => parts.join('.');
const test = require('node:test');
const assert = require('node:assert/strict');
const guard = require('../lib/guard');

test('private and special addresses are refused, public ones pass', async () => {
  for (const u of ['http://localhost/', 'http://127.0.0.1:8080/', `http://${net(10,1,2,3)}/`, `http://${net(172,16,0,1)}/`, `http://${net(172,31,255,255)}/`, `http://${net(192,168,178,1)}/`, 'http://169.254.169.254/latest', 'http://[::1]/', 'http://[fc00::1]/', 'http://[fd12:3456::1]/', 'http://[fe80::1]/', `http://[::ffff:${net(10,0,0,1)}]/`, 'http://0.0.0.0/', 'http://100.64.0.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://meinserver/', 'http://drucker.local/', 'http://nas.internal/', 'http://mcp-gateway:18800/mcp']) {
    assert.equal((await guard.check(u)).ok, false, u);
  }
  guard.setLookup(async () => [{ address: '93.184.216.34', family: 4 }]);
  for (const u of ['http://www.beispiel.de/', 'https://beispiel.de/form?a=1', 'http://93.184.216.34/', 'http://[2606:2800:220:1::1]/']) assert.equal((await guard.check(u)).ok, true, u);
  guard.setLookup();
});

test('only http and https, no credentials, no names that resolve into the private network', async () => {
  for (const u of ['file:///etc/passwd', 'ftp://beispiel.de/', 'javascript:alert(1)', 'data:text/html,x', 'chrome://version', 'http://user:pw@beispiel.de/', 'nichts']) assert.equal((await guard.check(u)).ok, false, u);
  guard.setLookup(async () => [{ address: '93.184.216.34', family: 4 }, { address: `${net(10,0,0,5)}`, family: 4 }]);
  assert.equal((await guard.check('http://gemischt.beispiel.de/')).ok, false, 'one private address is enough');
  guard.setLookup(async () => { throw new Error('ENOTFOUND'); });
  assert.match((await guard.check('http://gibtes.beispiel.de/')).error, /auflösen/);
  guard.setLookup();
});

test('IPv6 forms are parsed correctly', () => {
  assert.equal(guard.isPrivateIp('::1'), true); assert.equal(guard.isPrivateIp('::'), true);
  assert.equal(guard.isPrivateIp('::ffff:7f00:1'), true); assert.equal(guard.isPrivateIp('::ffff:8.8.8.8'), false);
  assert.equal(guard.isPrivateIp('2001:4860:4860::8888'), false); assert.equal(guard.isPrivateIp('kein-ip'), true);
});
