'use strict';
/** An error the caller can act on. code: input | ref | handoff | submit | state | busy | notfound. */
class Fail extends Error { constructor(code, message) { super(message); this.code = code; } }
const STATUS = { input: 400, ref: 409, handoff: 409, submit: 409, state: 409, notfound: 404, busy: 503 };
module.exports = { Fail, STATUS };
