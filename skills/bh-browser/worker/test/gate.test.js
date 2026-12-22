'use strict';
/** The gate of a bank sign-in: forwards while open, nothing gets out once shut. Local test server only. */
process.env.NODE_ENV = 'test'; process.env.BH_BROWSER_TEST_LOOPBACK = '1';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const guard = require('../lib/guard');
const { createGate } = require('../lib/gate');

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const via = (proxy, url) => new Promise((resolve) => {
  http.get({ host: '127.0.0.1', port: proxy, path: url, agent: false }, (res) => { let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve(text)); }).on('error', () => resolve('refused'));
});
const connect = (proxy, target) => new Promise((resolve) => {
  const s = net.connect(proxy, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
  s.on('data', (d) => { s.destroy(); resolve(String(d).split('\r\n')[0]); });
  s.on('error', () => resolve('refused')); s.on('close', () => resolve('refused'));
});

test('forwards while open, refuses once shut, never reaches a private address', async (t) => {
  const seen = [];
  const site = http.createServer((q, r) => { seen.push(q.url); r.end('ok'); });
  const port = await listen(site);
  const gate = await createGate();
  t.after(() => { gate.stop(); site.close(); });
  const proxy = Number(new URL(gate.args[0].split('=')[1]).port);
  assert.ok(gate.args.includes('--proxy-bypass-list=<-loopback>'), 'addresses of this machine go through the gate too');
  assert.equal(await via(proxy, `http://127.0.0.1:${port}/a`), 'ok');
  assert.equal(await via(proxy, `http://${['10', '0', '0', '1'].join('.')}/x`), 'refused');
  assert.equal(await connect(proxy, `127.0.0.1:${port}`), 'refused', 'https to a local address');
  gate.shut();
  assert.equal(await via(proxy, `http://127.0.0.1:${port}/b`), 'refused');
  assert.equal(await connect(proxy, 'www.beispiel.de:443'), 'refused');
  assert.deepEqual(seen, ['/a']);
  assert.ok(gate.refused >= 3);
});

test('https goes through as a tunnel while open; shutting the gate cuts the open tunnel', async (t) => {
  const echo = net.createServer((s) => { s.on('error', () => {}); s.pipe(s); });
  const port = await listen(echo);
  guard.setExemption((u) => u.host === `127.0.0.1:${port}`);
  const gate = await createGate({ tunnelPorts: [port] });
  t.after(() => { guard.setExemption(); gate.stop(); echo.close(); });
  const tunnel = net.connect(Number(new URL(gate.args[0].split('=')[1]).port), '127.0.0.1');
  tunnel.on('error', () => {});
  const next = () => new Promise((r) => tunnel.once('data', (d) => r(String(d))));
  tunnel.write(`CONNECT 127.0.0.1:${port} HTTP/1.1\r\n\r\n`);
  assert.match(await next(), /^HTTP\/1\.1 200 /);
  tunnel.write('ping');
  assert.equal(await next(), 'ping');
  const closed = new Promise((r) => tunnel.once('close', r));
  gate.shut();
  await closed;
});

test('https leads to port 443 only', async (t) => {
  const echo = net.createServer((s) => { s.on('error', () => {}); s.pipe(s); });
  const port = await listen(echo);
  guard.setExemption((u) => u.hostname === '127.0.0.1');
  const gate = await createGate();
  t.after(() => { guard.setExemption(); gate.stop(); echo.close(); });
  assert.equal(await connect(Number(new URL(gate.args[0].split('=')[1]).port), `127.0.0.1:${port}`), 'refused');
});

test('connects to the address it has checked, not to what the name says a moment later', async (t) => {
  const seen = [];
  const site = http.createServer((q, r) => { seen.push(q.headers.host); r.end('ok'); });
  const port = await listen(site);
  const echo = net.createServer((s) => { s.on('error', () => {}); s.pipe(s); });
  const tls = await listen(echo);
  // A name only this look-up knows: getting there proves that its answer is used for the connection.
  guard.setLookup(async () => [{ address: '127.0.0.1' }]);
  guard.setExemption((u) => u.hostname === 'bank.beispiel.invalid');
  const gate = await createGate({ tunnelPorts: [tls] });
  t.after(() => { guard.setExemption(); guard.setLookup(); gate.stop(); site.close(); echo.close(); });
  const proxy = Number(new URL(gate.args[0].split('=')[1]).port);
  assert.equal(await via(proxy, `http://bank.beispiel.invalid:${port}/a`), 'ok');
  assert.deepEqual(seen, [`bank.beispiel.invalid:${port}`]);
  assert.match(await connect(proxy, `bank.beispiel.invalid:${tls}`), /^HTTP\/1\.1 200 /);
  // Public at the check, private when the connection is opened.
  guard.setExemption();
  let asked = 0;
  guard.setLookup(async () => [{ address: (asked += 1) === 1 ? '93.184.216.34' : '127.0.0.1' }]);
  assert.equal(await via(proxy, `http://wechsel.beispiel.invalid:${port}/b`), 'refused');
  assert.equal(asked, 2);
  assert.equal(seen.length, 1);
});
