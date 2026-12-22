'use strict';
/** Errors with an HTTP status; the message is shown to the user, `code` lets a client react. */
const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
module.exports = { fail };
