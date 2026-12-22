'use strict';
/** An error with the HTTP status the routes answer with; the message is shown to the user (German). field: the input it is about. */
const fail = (message, status = 400, field = undefined) => Object.assign(new Error(message), { status, field });

module.exports = { fail };
