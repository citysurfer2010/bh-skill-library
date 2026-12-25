'use strict';
/**
 * Is the iCloud photo sync still running? It stood still for 16 days unnoticed. Once a day between 9 and 20 o'clock
 * (Berlin) Zottel asks the photo tool and tells the owner of the photos: one message per outage, one reminder after
 * three days. The tool is approved for the app account only, so it is called without a person.
 */
const { getDb } = require('./db');
const store = require('./store');
const gateway = require('./gateway');

const FROM_HOUR = 9;
const UNTIL_HOUR = 20;
const STALE_MS = 48 * 3600_000;
const REMIND_AFTER_DAYS = 3;
const RETRY_MS = 3600_000;
const TITLE = 'Foto-Abgleich';
const KEY = 'photo_watch';

const berlin = (at, options) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', ...options }).format(at);
const read = () => JSON.parse(getDb().prepare('SELECT value FROM settings WHERE key = ?').get(KEY)?.value || '{}');
const write = (state) => getDb().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(state));

const loginLink = () => `${String(process.env.BH_PUBLIC_URL || '').replace(/\/+$/, '')}/profile/icloud-photos/`;
const germanDay = (iso) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));
const stale = (s, at) => !!s.lastUploadAt && at.getTime() - Date.parse(s.lastUploadAt) > STALE_MS;

function message(s, reminder) {
  const last = s.lastUploadAt ? ` Letzter Upload: ${germanDay(s.lastUploadAt)}.` : '';
  const link = `[iCloud-Fotos öffnen](${loginLink()})`;
  let text;
  if (s.loginNeeded) text = `Der iCloud-Fotoabgleich steht: Apple verlangt eine neue Anmeldung (etwa alle 30 Tage).${last}\n\nNächster Schritt: neu anmelden, ${link}.`;
  else if (s.open > 0) text = `Heruntergeladene iCloud-Fotos kommen seit mehr als 48 Stunden nicht auf der Synology an.${last}\n\nNächster Schritt: prüfen, ob die Synology läuft. Stand der Anmeldung: ${link}.`;
  else text = `Seit mehr als 48 Stunden ist kein neues iCloud-Foto angekommen.${last}\n\nNächster Schritt: Anmeldung prüfen, ${link}. Wenn du in der Zeit nichts aufgenommen hast, ist nichts zu tun.`;
  return reminder ? `Erinnerung: ${text}` : text;
}

function post(email, content) {
  const chat = store.createRoutineChat(email, TITLE);
  store.addMessage(chat.id, { role: 'assistant', content });
  store.setUnread(chat.id, true);
}

let lastTry = 0;
/** Runs every minute; returns 'message', 'reminder' or null. A failed look is tried again an hour later. */
async function tick(at = new Date()) {
  const owner = String(process.env.BH_ICLOUD_PHOTOS_OWNER || '').trim().toLowerCase();
  if (!owner) return null;
  const hour = Number(berlin(at, { hour: '2-digit', hour12: false }));
  if (hour < FROM_HOUR || hour >= UNTIL_HOUR) return null;
  const day = berlin(at, { dateStyle: 'short' });
  if (read().checked === day || at.getTime() - lastTry < RETRY_MS) return null;
  lastTry = at.getTime();
  const status = JSON.parse(await gateway.callTool(null, 'icloudphotos_status', {}));
  const { since, reminded } = read();
  if (!status.loginNeeded && !stale(status, at)) { write({ checked: day }); return null; }
  const remind = !!since && !reminded && (Date.parse(day) - Date.parse(since)) / 86_400_000 >= REMIND_AFTER_DAYS;
  if (!since || remind) post(owner, message(status, remind));
  write({ checked: day, since: since || day, reminded: !!reminded || remind });
  if (!since) return 'message';
  return remind ? 'reminder' : null;
}

module.exports = { tick };
