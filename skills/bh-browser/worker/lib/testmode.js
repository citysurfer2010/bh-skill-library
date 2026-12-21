'use strict';
/**
 * The one switch that relaxes "https only" and "no private network", for the local test pages (127.0.0.1) only. It works
 * only with NODE_ENV=test; the image sets NODE_ENV=production and the worker refuses to start with the switch set.
 */
const NAME = 'BH_BROWSER_TEST_LOOPBACK';
const on = () => process.env[NAME] === '1' && process.env.NODE_ENV === 'test';
const loopback = (u) => on() && u.protocol === 'http:' && u.hostname === '127.0.0.1';
function refuseOutsideTests(env = process.env) {
  if (env[NAME] !== undefined && env.NODE_ENV !== 'test') throw new Error(`${NAME} ist nur in Tests erlaubt.`);
}
module.exports = { loopback, refuseOutsideTests, NAME };
