'use strict';
/**
 * The tools of the browser service, named browser_<name> by the gateway. Reading, filling and navigation are open to
 * every caller. Sending (submit), uploads and screenshots are meant for the caller's own approval flow: a caller
 * must call submit only after the person has explicitly approved this very page (Zottel: a card with screenshot).
 */
const { call, ok } = require('./lib/client');

const S = (description) => ({ type: 'string', description });
const SESSION = S('Only for a portal signed in with browser_login: the session id from its result');
const REF = S('Reference of an element from the last open/read result (for example "f3")');
const STEP = { type: 'object', required: ['op'], properties: {
  op: { type: 'string', enum: ['open', 'fill', 'click', 'upload', 'read', 'screenshot'] },
  url: S('open: http or https address'),
  fields: { type: 'array', items: { type: 'object', properties: { ref: REF, label: S('Part of the field label instead of ref'), value: {} } }, description: 'fill: fields as {ref|label, value}' },
  ref: REF, text: S('click: text of the button instead of ref'), filename: S('upload: file name'), base64: S('upload: file content, base64'),
} };
const route = (path, pick) => async (args) => ok(await call(path, pick ? pick(args || {}) : args || {}));

const TOOLS = [
  { name: 'open', description: 'Open a web page in the user\'s own browser session and read it: title, url, visible text (shortened) and the form fields with a stable ref, label, type, required, options and current value, plus the buttons (kind navigate or submit). Only public http/https pages. If the page needs a login, captcha or code, the result has "blocker": the person has to do that herself.', inputSchema: { type: 'object', required: ['url'], properties: { url: S('http or https address'), session: SESSION } }, handler: route('/open') },
  { name: 'read', description: 'Read the current page again (same format as browser_open).', inputSchema: { type: 'object', properties: { session: SESSION } }, handler: route('/read') },
  { name: 'screenshot', description: 'INTERNAL, not for the model: screenshot of the current page as PNG (base64). Only the approval flow of the calling app uses it.', inputSchema: { type: 'object', properties: { jobId: S('Take the last screenshot of this job instead'), session: SESSION } }, handler: route('/screenshot') },
  { name: 'fill', description: 'Fill form fields: text, select (value or label), checkbox (ja/nein), radio (label), date (TT.MM.JJJJ). Each field is {ref, value} or {label, value}. Answers ok or an error per field. Never fills passwords or file fields.', inputSchema: { type: 'object', required: ['fields'], properties: { fields: STEP.properties.fields } }, handler: route('/fill') },
  { name: 'upload', description: 'INTERNAL, not for the model: put a file into a file field (max. 10 MB).', inputSchema: { type: 'object', required: ['ref', 'filename', 'base64'], properties: { ref: REF, filename: S('File name'), base64: S('Content, base64') } }, handler: route('/upload') },
  { name: 'click', description: 'Click a navigation button such as "Weiter" or "Zurück" (by ref or text). Buttons that send, order, pay or bind are refused: those only go through browser_submit.', inputSchema: { type: 'object', properties: { ref: REF, text: S('Text of the button instead of ref'), session: SESSION } }, handler: route('/click') },
  { name: 'submit', description: 'INTERNAL, only after the person explicitly approved this page (for example on a card with screenshot): presses the button that sends the form. Without jobId in the session of the user, with jobId on that job. expectUrl makes it refuse when the page changed since the approval.', inputSchema: { type: 'object', required: ['ref'], properties: { ref: REF, jobId: S('Job to submit; without it the open session'), expectUrl: S('Address of the page that was approved') } }, handler: route('/submit') },
  { name: 'login', description: 'INTERNAL, not for the model: only BH Keys calls it. Signs in to a portal with a sealed order (https only, one attempt, captcha and codes are never worked around). Result {state: logged_in | blocked | failed, reason, sent, session?, blockedHost?}. The signed-in session is separate, only for reading and downloading, and needs "session" in open, read, click, screenshot, close and download. You MUST call browser_close {session} when done; left alone it ends after 3 minutes.', inputSchema: { type: 'object', required: ['sealed'], properties: { sealed: S('Sealed login order from BH Keys') } }, handler: route('/login') },
  { name: 'download', description: 'INTERNAL, not for the model: download a PDF or picture (max. 10 MB) from the portal signed in with browser_login, by ref of a link or button (from browser_read, "links" and "buttons") or by url on the portal itself. Result {filename, mimeType, size, base64}.', inputSchema: { type: 'object', required: ['session'], properties: { session: SESSION, ref: REF, url: S('Address of the file on the signed-in portal, instead of ref') } }, handler: route('/download') },
  { name: 'close', description: 'Close the browser session of the user (frees memory).', inputSchema: { type: 'object', properties: { session: SESSION } }, handler: route('/close') },
  { name: 'job_start', description: 'Start a background job: steps run on their own in a queue while nobody waits, up to the point before sending. Returns a jobId. Steps: open, fill, click, upload, read, screenshot. The job stops before submitting, or at login/captcha/code, and then waits for the user. Fetch the result with browser_job_status. Optional webhookUrl (internal platform address, http) gets a short ping on every state change.', inputSchema: { type: 'object', required: ['steps'], properties: { steps: { type: 'array', items: STEP, description: 'At most 30 steps' }, goal: S('What the job is for, shown in the status'), webhookUrl: S('Optional: internal platform address that gets {jobId, user, state, reason}') } }, handler: route('/job/start') },
  { name: 'job_status', description: 'State of a job: queued, running, waiting_user (reason submit, login, captcha or code), done, failed, cancelled, expired. With last step, page (text, fields, buttons), screenshot and error. Only your own jobs.', inputSchema: { type: 'object', required: ['jobId'], properties: { jobId: S('Id from browser_job_start'), screenshot: { type: 'boolean', description: 'Include the screenshot, default true' } } }, handler: route('/job/status') },
  { name: 'job_list', description: 'Your own jobs, newest first (results are kept 7 days).', inputSchema: { type: 'object', properties: {} }, handler: route('/job/list') },
  { name: 'job_cancel', description: 'Cancel a job and close its page.', inputSchema: { type: 'object', required: ['jobId'], properties: { jobId: S('Id of the job') } }, handler: route('/job/cancel') },
];
const BY_NAME = Object.fromEntries(TOOLS.map((t) => [t.name, t]));
const SCHEMAS = TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));

module.exports = { TOOLS, BY_NAME, SCHEMAS };
