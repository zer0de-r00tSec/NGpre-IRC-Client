// Hauptprozess: Fenster, gemerkte Anmeldung und die Verbindung zum Docker.
import { app, BrowserWindow, Menu, clipboard, ipcMain, safeStorage, shell, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AuthError, CertificateError, Link } from './link.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const page = pathToFileURL(path.join(here, 'ui/index.html')).href;
if (process.env.NGPRE_PROFILE) app.setPath('userData', process.env.NGPRE_PROFILE);

let win = null;
let link = null;
let wanted = false;       // soll verbunden sein
let token = null;         // gilt für diese Sitzung, auch ohne "angemeldet bleiben"
let retry = null;

// ---------- gemerkte Daten ----------
const file = () => path.join(app.getPath('userData'), 'verbindung.json');

function load() {
  try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return {}; }
}

function save(changes) {
  const data = { ...load(), ...changes };
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(`${file()}.tmp`, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(`${file()}.tmp`, file());
  return data;
}

/** Nur mit echtem Schlüsselbund; sonst läge die Anmeldung lesbar auf der Platte. */
function canRemember() {
  if (!safeStorage.isEncryptionAvailable()) return false;
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text';
}

function storedToken() {
  const { token: sealed, expires } = load();
  if (!sealed || !canRemember() || expires * 1000 < Date.now()) return null;
  try { return safeStorage.decryptString(Buffer.from(sealed, 'base64')); } catch { return null; }
}

// ---------- Verbindung ----------
const tell = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };

async function open(auth) {
  const { host, port, pin } = load();
  link?.removeAllListeners();
  link?.close();
  const next = new Link();
  link = next;
  next.on('event', (ev) => {
    if (ev.ev === 'logout') { forget(); tell('status', { state: 'login', text: 'Du wurdest abgemeldet.' }); }
    tell('event', ev);
  });
  next.on('close', () => { if (link === next && wanted) reconnect(1000); });
  const ok = await next.connect({ host, port, pin, auth });
  token = ok.token;
  wanted = true;
  tell('status', { state: 'online' });
  return ok;
}

function reconnect(delay) {
  clearTimeout(retry);
  tell('status', { state: 'offline' });
  retry = setTimeout(async () => {
    try {
      await open({ token });
    } catch (error) {
      if (!wanted) return;
      if (error instanceof AuthError || error instanceof CertificateError) {
        if (error instanceof AuthError) forget();
        wanted = false;
        tell('status', { state: 'login', ...describe(error) });
      } else {
        reconnect(Math.min(delay * 2, 30000));
      }
    }
  }, delay);
}

function forget() {
  wanted = false;
  token = null;
  clearTimeout(retry);
  save({ token: null, expires: 0 });
}

function describe(error) {
  return error instanceof CertificateError
    ? { text: error.message, fingerprint: error.fingerprint, changed: error.changed }
    : { text: error.message };
}

const handlers = {
  async start() {
    const { host, port } = load();
    const info = { host: host || '', port: port || 7697, canRemember: canRemember() };
    const known = token || storedToken();
    if (!host || !known) return { ...info, state: 'login' };
    try {
      await open({ token: known });
      return { ...info, state: 'online' };
    } catch (error) {
      if (error instanceof AuthError) forget();
      if (error instanceof AuthError || error instanceof CertificateError) {
        return { ...info, state: 'login', ...describe(error) };
      }
      token = known;
      wanted = true;
      reconnect(2000);
      return { ...info, state: 'offline', ...describe(error) };
    }
  },
  async login({ host, port, password, remember, trust }) {
    host = String(host).trim().replace(/^\[(.*)\]$/, '$1');
    port = Number(port);
    if (!host || /[\s/]/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false, text: 'Bitte Adresse und Port prüfen.' };
    }
    const old = load();
    const same = old.host === host && old.port === port;
    save({ host, port, pin: trust || (same ? old.pin : null), token: null, expires: 0 });
    clearTimeout(retry);
    wanted = false;
    try {
      const keep = Boolean(remember) && canRemember();
      const ok = await open({ password: String(password), remember: keep, device: app.getName() });
      if (keep) save({ token: safeStorage.encryptString(ok.token).toString('base64'), expires: ok.expires });
      return { ok: true };
    } catch (error) {
      return { ok: false, ...describe(error) };
    }
  },
  async logout({ all }) {
    const going = link;
    wanted = false;
    try {
      await Promise.race([going.request('logout', { all: Boolean(all) }), new Promise((r) => { setTimeout(r, 2000); })]);
    } catch { /* die Gegenseite schließt sofort */ }
    going?.close();
    forget();
    tell('status', { state: 'login', text: 'Abgemeldet.' });
  },
  request: ({ op, args }) => link.request(op, args),
  copy: ({ text }) => clipboard.writeText(String(text)),
  link: ({ url }) => openExternal(url),
  quit: () => app.quit(),
  flash: () => { if (win && !win.isFocused()) win.flashFrame(true); },
};

function openExternal(url) {
  try {
    if (['http:', 'https:'].includes(new URL(url).protocol)) shell.openExternal(url);
  } catch { /* keine Adresse */ }
}

ipcMain.handle('ngpre', async (event, name, args = {}) => {
  if (event.senderFrame?.url.split('#')[0] !== page || !Object.hasOwn(handlers, name)) throw new Error('Nicht erlaubt');
  try {
    return { value: await handlers[name](args) };
  } catch (error) {
    return { error: error.message };      // ohne Electrons technischen Vorspann
  }
});

// ---------- Fenster ----------
function createWindow() {
  const { bounds } = load();
  // Ohne das lädt Chromium beim Start ein Wörterbuch von Google, auch mit spellcheck: false.
  session.defaultSession.setSpellCheckerEnabled(false);
  session.defaultSession.setSpellCheckerLanguages([]);
  win = new BrowserWindow({
    width: 1180, height: 760, ...bounds, minWidth: 640, minHeight: 400, show: false,
    title: 'NGpre IRC Client', backgroundColor: '#1e2126',
    icon: path.join(here, '../build/icon.png'),
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      spellcheck: false,        // würde Wörterbücher bei Google laden
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('focus', () => win.flashFrame(false));
  win.on('close', () => save({ bounds: win.getNormalBounds() }));
  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_, permission, done) => done(permission === 'notifications'));
  win.webContents.on('before-input-event', (e, input) => {
    const key = input.key.toLowerCase();
    if (!app.isPackaged && input.control && input.shift && key === 'i') win.webContents.toggleDevTools();
  });
  win.loadURL(page);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  // Die Menüleiste zeichnet die Oberfläche selbst. macOS braucht für Kopieren und Einfügen ein eigenes Menü.
  Menu.setApplicationMenu(process.platform === 'darwin'
    ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
