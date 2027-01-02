// Ersetzt am Handy den Hauptprozess der Desktop-App: dieselbe Schnittstelle window.ngpre, aber über HTTPS und WebSocket.
// Die Anmeldung liegt in einem Cookie, das kein Skript lesen kann.
import { checkStyle, emptyStyle, MAX_IMAGE } from './check-style.js';
import './touch.js';

const ANDROID_APP = navigator.userAgent.includes('NGpreAndroid');
const IOS = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const heard = { event: [], status: [] };
const tell = (what, data) => heard[what].forEach((fn) => fn(data));

// ---------- Verbindung ----------
let ws = null;
let wanted = false;             // soll verbunden sein
let retry = null;
let delay = 1000;
let next = 1;
let version = '';
let loaded = '';                // Version, aus der diese Seite stammt
const pending = new Map();

async function session() {
  const r = await fetch('/session', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('Der Docker ist nicht erreichbar.');
  const s = await r.json();
  if (s.version) { loaded ||= s.version; version = s.version; }
  return s;
}

function open() {
  return new Promise((resolve, reject) => {
    const mine = new WebSocket(`wss://${location.host}/ws`);
    ws = mine;
    const slow = setTimeout(() => mine.close(), 15000);
    mine.onopen = () => { clearTimeout(slow); wanted = true; delay = 1000; tell('status', { state: 'online' }); resolve(); };
    mine.onmessage = ({ data }) => { if (ws === mine) receive(JSON.parse(data)); };
    mine.onclose = () => {
      clearTimeout(slow);
      reject(new Error('Keine Verbindung zum Docker.'));
      if (ws !== mine) return;
      drop();
      if (wanted) again();
    };
  });
}

/** Trennt sofort, auch wenn die Leitung längst tot ist und close nie käme. */
function drop() {
  const old = ws;
  ws = null;
  old?.close();
  for (const { no } of pending.values()) no(new Error('Verbindung getrennt.'));
  pending.clear();
}

function receive(msg) {
  if (msg.ev === 'reply') {
    const waiting = pending.get(msg.re);
    pending.delete(msg.re);
    if (msg.ok) waiting?.yes(msg); else waiting?.no(new Error(msg.text));
    return;
  }
  if (msg.ev === 'logout') ended('Du wurdest abgemeldet.');
  tell('event', msg);
}

function ended(text) {
  wanted = false;
  clearTimeout(retry);
  drop();
  tell('status', { state: 'login', text });
}

function again(now = false) {
  clearTimeout(retry);
  tell('status', { state: 'offline' });
  retry = setTimeout(async () => {
    try {
      const { ok } = await session();
      if (!wanted || ws || renew()) return;
      if (!ok) { ended('Anmeldung abgelaufen. Bitte neu anmelden.'); return; }
      await open();
    } catch {
      if (!wanted || ws) return;
      delay = Math.min(delay * 2, 30000);
      again();
    }
  }, now ? 0 : delay);
}

/** Nach einem Update des Dockers ist die offene Seite noch die alte: neu laden, sobald kein Fenster mehr offen ist. */
function renew() {
  const dialog = document.querySelector('#dialog');
  if (version === loaded) return false;
  if (dialog.open) { dialog.addEventListener('close', () => setTimeout(renew), { once: true }); return false; }
  const input = document.querySelector('#input');
  if (input.value) sessionStorage.entwurf = input.value;
  location.reload();
  return true;
}

function request(op, args = {}) {
  if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Nicht verbunden.'));
  const id = next++;
  return new Promise((yes, no) => {
    pending.set(id, { yes, no });
    ws.send(JSON.stringify({ ...args, op, id }));
  });
}

// Das Handy friert die App im Hintergrund ein. Danach sieht die Leitung oft offen aus, ist es aber nicht mehr.
async function wake() {
  if (document.hidden || !wanted) return;
  if (!ws) { delay = 1000; again(true); return; }
  if (ws.readyState !== WebSocket.OPEN) return;
  const mine = ws;
  const alive = await Promise.race([request('ping').then(() => true, () => false), new Promise((r) => { setTimeout(r, 4000, false); })]);
  if (!alive && ws === mine) { drop(); again(true); }
}
document.addEventListener('visibilitychange', wake);
window.addEventListener('online', wake);
window.addEventListener('pageshow', (e) => { if (e.persisted) wake(); });

// ---------- Stil: liegt je Gerät in IndexedDB, weil Bilder für localStorage zu groß sind ----------
function table(mode, run) {
  return new Promise((yes, no) => {
    const db = indexedDB.open('ngpre', 1);
    db.onupgradeneeded = () => db.result.createObjectStore('werte');
    db.onerror = () => no(db.error);
    db.onsuccess = () => {
      const t = db.result.transaction('werte', mode);
      const r = run(t.objectStore('werte'));
      t.oncomplete = () => { db.result.close(); yes(r.result); };
      t.onabort = () => { db.result.close(); no(t.error || new Error('Speichern fehlgeschlagen.')); };
    };
  });
}
async function loadStyle() {
  try { return checkStyle(await table('readonly', (s) => s.get('stil'))); } catch { return emptyStyle(); }
}

/** Muss direkt beim Antippen laufen, sonst öffnet das Handy keine Auswahl. */
function pick(accept = '', multiple = false) {
  return new Promise((resolve) => {
    const field = document.createElement('input');
    field.type = 'file';
    field.accept = accept;
    field.multiple = multiple;
    field.onchange = () => resolve(multiple ? (field.files.length ? [...field.files] : null) : field.files[0] || null);
    field.oncancel = () => resolve(null);
    field.click();
  });
}
async function readJson(file, limit) {
  if (file.size > limit) throw new Error('Die Datei ist zu groß.');
  try { return JSON.parse(await file.text()); } catch { throw new Error('Die Datei ist beschädigt.'); }
}
/** Fotos vom Handy sind oft riesig; verkleinert reichen sie für den Hintergrund. */
async function image(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('Bitte ein Bild als PNG, JPG, WebP oder GIF wählen.'); }
  const k = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(bitmap.width * k), height: Math.round(bitmap.height * k) });
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const png = file.type === 'image/png' ? canvas.toDataURL('image/png') : '';      // PNG behält durchsichtige Stellen
  return png && png.length < MAX_IMAGE / 3 ? png : canvas.toDataURL('image/jpeg', 0.9);
}

const texts = (x) => Object.fromEntries(Object.entries(x || {}).filter(([, v]) => typeof v === 'string'));
const NO_SPOTIFY = 'Den Spotify-Player gibt es nur in der Desktop-App.';

const handlers = {
  async start() {
    const info = { host: location.hostname, port: location.port || 443, canRemember: true, style: await loadStyle(), canFade: false };
    try {
      const { ok } = await session();
      if (!ok) return { ...info, version, state: 'login', text: '' };
      await open();
      return { ...info, version, state: 'online' };
    } catch (error) {
      wanted = true;
      again();
      return { ...info, version, state: 'offline', text: error.message };
    }
  },
  async login({ password, remember }) {
    let answer;
    try {
      const r = await fetch('/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ password, remember, device: IOS ? 'iPhone/iPad' : ANDROID_APP ? 'Android-App' : 'Web-App' }),
      });
      answer = await r.json();
    } catch { return { ok: false, text: 'Der Docker ist nicht erreichbar.' }; }
    if (!answer.ok) return { ok: false, text: answer.text };
    await session();
    await open();
    return { ok: true };
  },
  async logout({ all }) {
    await Promise.race([request('logout', { all: Boolean(all) }).catch(() => {}), new Promise((r) => { setTimeout(r, 2000); })]);
    ended('Abgemeldet.');
    session().catch(() => {});      // räumt das Cookie weg
  },
  request: ({ op, args }) => request(op, args),
  'style.save': ({ style }) => table('readwrite', (s) => s.put(checkStyle(style), 'stil')),
  'style.opacity': () => {},
  async 'style.export'({ style }) {
    if (ANDROID_APP) throw new Error('Exportieren geht in der Android-App nicht. Importieren schon.');
    const file = new File([JSON.stringify(checkStyle(style), null, 2)], 'mein.ngpre-stil', { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
    }
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return true;
  },
  async 'style.import'() {
    const file = await pick();
    return file && checkStyle(await readJson(file, MAX_IMAGE * 1.5));
  },
  async 'style.image'() {
    const file = await pick('image/*');
    return file && { name: file.name, image: await image(file) };
  },
  async 'addon.pick'() {
    const file = await pick();
    if (!file) return null;
    if (!/\.(py|lua)$/.test(file.name) || file.size > 512 * 1024) throw new Error('Bitte eine .py- oder .lua-Datei bis 512 KB wählen.');
    return { name: file.name, text: await file.text() };
  },
  async 'pack.pick'() {
    const file = await pick();
    if (!file) return null;
    const raw = await readJson(file, 4 * 1024 * 1024);
    if (raw?.format !== 'ngpre-paket') throw new Error('Das ist kein Paket für NGpre-IRC-Client.');
    return { name: String(raw.name || file.name).slice(0, 80), menus: texts(raw.menus), addons: texts(raw.addons) };
  },
  // eine Web-App darf nicht selbst suchen, darum wählt man die Dateien
  'import.find': () => [],
  async 'import.read'() {
    const chosen = await pick('', true);
    if (!chosen) return null;
    if (chosen.reduce((sum, f) => sum + f.size, 0) > 700 * 1024) throw new Error('Die Dateien sind zusammen größer als 700 KB.');
    const files = {};
    for (const f of chosen) files[f.name.toLowerCase()] = btoa(Array.from(new Uint8Array(await f.arrayBuffer()), (b) => String.fromCharCode(b)).join(''));
    return { files };
  },
  // mehr verrät ein Handy einer Web-App nicht
  sysinfo: () => ({
    os: IOS ? 'iPhone/iPad' : /Android/.test(navigator.userAgent) ? 'Android' : navigator.platform,
    screens: [`${Math.round(screen.width * devicePixelRatio)}x${Math.round(screen.height * devicePixelRatio)}`],
  }),
  spotify({ what }) {
    if (what !== 'now') throw new Error(NO_SPOTIFY);
    return { title: '', found: false, players: [], text: NO_SPOTIFY };
  },
  copy: ({ text }) => navigator.clipboard.writeText(String(text)),
  link({ url }) {
    if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener');
  },
  quit: () => tell('event', { ev: 'message', text: 'Zum Beenden die App einfach wegwischen. IRC bleibt im Docker verbunden.' }),
  flash: () => {},
};

window.ngpre = {
  async call(name, args = {}) { return handlers[name](args); },
  onEvent: (fn) => heard.event.push(fn),
  onStatus: (fn) => heard.status.push(fn),
};
// Im Hintergrund schläft die App, Meldungen kämen also nie an. Manche Handys kennen die Klasse gar nicht und brächen ab.
window.Notification = class { };

if (IOS && !navigator.standalone) {
  const hint = document.createElement('p');
  hint.className = 'hint install';
  hint.textContent = 'Als App nutzen: erst Teilen > Zum Home-Bildschirm wählen, dann über das neue Symbol starten und dort anmelden.';
  document.querySelector('#login .hint').after(hint);
}
