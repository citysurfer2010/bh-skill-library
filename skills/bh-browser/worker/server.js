'use strict';
/** bh-browser worker: the central browser for forms on the BH platform. Sends nothing without an explicit submit call. */
const fs = require('fs');
const testmode = require('./lib/testmode');
testmode.refuseOutsideTests(); // exits: the relaxed test mode must never run in operation
// Playwright's debug output would quote typed values.
delete process.env.DEBUG; delete process.env.PWDEBUG;
const { createApp } = require('./lib/app');
const { closeBankSessions } = require('./lib/pool');

const PORT = Number(process.env.PORT || 3810);
const token = (() => { try { return fs.readFileSync(process.env.TOKEN_FILE || '/run/bh-browser/token', 'utf8').trim(); } catch { return ''; } })();
const { server, jobs } = createApp({ token, dataDir: process.env.DATA_DIR || '/data' });
server.listen(PORT, '0.0.0.0', () => { console.log(`[bh-browser] läuft auf Port ${PORT}`); jobs.pump(); });
const stop = async () => {
  await closeBankSessions().catch(() => {});
  server.close(() => process.exit(0));
};
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, stop);
