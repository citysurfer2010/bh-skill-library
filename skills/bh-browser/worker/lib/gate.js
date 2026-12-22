'use strict';
/**
 * The only way out of the Chromium of a bank sign-in: a proxy on the loopback that can be shut. What the route guard
 * lets through is fetched by this service itself, not by the browser, so a signed-in bank page needs no network of its
 * own. Some requests of a page pass the route guard by (speculative loading, deferred and unload requests): they end
 * here. Open only while signing in, because the browser follows a redirect chain by itself.
 */
const http = require('http');
const net = require('net');
const guard = require('./guard');

/** tunnelPorts: where https may lead. */
async function createGate({ tunnelPorts = [443] } = {}) {
  let open = true;
  const sockets = new Set();
  const track = (s) => { sockets.add(s); s.on('error', () => s.destroy()); s.on('close', () => sockets.delete(s)); };
  const gate = { refused: 0 };
  // → the checked address to connect to, or null. Shut while looking it up counts.
  const address = async (url) => { const ip = open ? await guard.pin(url) : null; return open ? ip : null; };
  const refuse = (socket) => { gate.refused += 1; socket.destroy(); };

  const server = http.createServer(async (req, res) => {
    const ip = await address(req.url);
    if (!ip) return refuse(req.socket);
    const to = new URL(req.url);
    // The name goes where the request says, the connection to the checked address.
    const headers = { ...req.headers, host: to.host }; delete headers['proxy-connection'];
    const out = http.request({ host: ip, port: to.port || 80, path: `${to.pathname}${to.search}`, method: req.method, headers, agent: false }, (back) => { res.writeHead(back.statusCode, back.rawHeaders); back.pipe(res); });
    out.on('socket', track);
    out.on('error', () => req.socket.destroy());
    return req.pipe(out);
  });
  server.on('connection', track);
  server.on('connect', async (req, client, head) => {
    let port; try { port = Number(new URL(`https://${req.url}`).port || 443); } catch { return refuse(client); }
    const ip = tunnelPorts.includes(port) ? await address(`https://${req.url}`) : null;
    if (!ip) return refuse(client);
    const up = net.connect(port, ip, () => { client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
    track(up);
    up.on('close', () => client.destroy()); client.on('close', () => up.destroy());
    return undefined;
  });
  server.on('upgrade', (req, socket) => refuse(socket));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  server.unref();

  /** From now on nothing gets out, also not over connections that are already open. */
  gate.shut = () => { open = false; for (const s of sockets) s.destroy(); };
  gate.stop = () => { gate.shut(); server.close(); };
  // "<-loopback>" sends addresses of this machine through the proxy as well; no UDP around it.
  gate.args = [`--proxy-server=http://127.0.0.1:${server.address().port}`, '--proxy-bypass-list=<-loopback>', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'];
  return gate;
}

module.exports = { createGate };
