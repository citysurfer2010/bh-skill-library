#!/usr/bin/env node
/**
 * bh-browser MCP server v26.12.3: a thin stdio bridge from the gateway to the browser worker (own container).
 * Tools: browser_open, read, fill, click, upload, screenshot, submit, login, download, close and the job tools (see tools.js).
 */
'use strict';
const readline = require('readline');
const { BY_NAME, SCHEMAS } = require('./tools');
const { hasKey, err } = require('./lib/client');

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  if (!line.trim()) return;
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const { method, id, params } = msg;
  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'bh-browser', version: '26.12.3' } } });
  if (method === 'notifications/initialized') return undefined;
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: hasKey() ? SCHEMAS : [] } });
  if (method === 'tools/call') {
    const tool = hasKey() ? BY_NAME[params?.name] : null;
    if (!tool) return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unbekanntes Tool: ${params?.name}` } });
    try { return send({ jsonrpc: '2.0', id, result: await tool.handler(params?.arguments || {}) }); } catch (e) { return send({ jsonrpc: '2.0', id, result: err(e.message) }); }
  }
  if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unbekannte Methode: ${method}` } });
  return undefined;
});
rl.on('close', () => process.exit(0));
process.stdin.on('error', () => {});
process.stderr.write('[bh-browser] v26.12.3 started\n');
