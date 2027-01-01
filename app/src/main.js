// Hauptprozess: Fenster, gemerkte Anmeldung und die Verbindung zum Docker.
import { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, net, safeStorage, shell, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { find, readFolder } from './importer.js';
import { AuthError, CertificateError, Link } from './link.js';
import { spotify } from './spotify.js';
import { sysinfo } from './sysinfo.js';
import { checkStyle, emptyStyle, imageUrl, MAX_IMAGE } from './style.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const page = pathToFileURL(path.join(here, 'ui/index.html')).href;
// Ordner der ersten Versionen behalten, sonst wären Anmeldung und Zertifikat weg
app.setPath('userData', process.env.NGPRE_PROFILE || path.join(app.getPath('appData'), 'NGpre IRC Client'));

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

function write(name, data) {
  fs.mkdirSync(path.dirname(name), { recursive: true });
  fs.writeFileSync(`${name}.tmp`, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(`${name}.tmp`, name);
}

function save(changes) {
  const data = { ...load(), ...changes };
  write(file(), data);
  return data;
}

// ---------- Stil ----------
const styleFile = () => path.join(app.getPath('userData'), 'stil.json');
function loadStyle() {
  try { return checkStyle(JSON.parse(fs.readFileSync(styleFile(), 'utf8'))); } catch { return emptyStyle(); }
}
const FILTER = [{ name: 'NGpre-Stil', extensions: ['ngpre-stil'] }];
async function pickFile(filters, limit) {
  const { filePaths: [name] } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  if (!name) return null;
  if (fs.statSync(name).size > limit) throw new Error('Die Datei ist zu groß.');
  return { name: path.basename(name), data: fs.readFileSync(name) };
}
const pick = async (...args) => (await pickFile(...args))?.data || null;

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
    const info = {
      host: host || '', port: port || 7697, canRemember: canRemember(), version: app.getVersion(),
      style: loadStyle(), canFade: process.platform !== 'linux',
    };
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
  'style.save': ({ style }) => { write(styleFile(), checkStyle(style)); },
  'style.opacity': ({ value }) => { win.setOpacity(Math.min(1, Math.max(0.3, Number(value) / 100 || 1))); },
  async 'style.export'({ style }) {
    const { filePath } = await dialog.showSaveDialog(win, { defaultPath: 'mein.ngpre-stil', filters: FILTER });
    if (!filePath) return false;
    fs.writeFileSync(filePath, JSON.stringify(checkStyle(style), null, 2));
    return true;
  },
  async 'style.import'() {
    const data = await pick(FILTER, MAX_IMAGE * 1.5);
    if (!data) return null;
    let raw;
    try { raw = JSON.parse(data.toString('utf8')); } catch { throw new Error('Die Datei ist beschädigt.'); }
    return checkStyle(raw);
  },
  async 'style.image'() {
    const file = await pickFile([{ name: 'Bilder', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }], MAX_IMAGE);
    return file && { name: file.name, image: imageUrl(file.data) };
  },
  async 'addon.pick'() {
    const file = await pickFile([{ name: 'Addons', extensions: ['py', 'lua'] }], 512 * 1024);
    return file && { name: file.name, text: file.data.toString('utf8') };
  },
  async 'pack.pick'() {
    const file = await pickFile([{ name: 'NGpre-Paket', extensions: ['ngpre-paket'] }], 4 * 1024 * 1024);
    if (!file) return null;
    let raw;
    try { raw = JSON.parse(file.data.toString('utf8')); } catch { raw = null; }
    const texts = (x) => Object.fromEntries(Object.entries(x || {}).filter(([, v]) => typeof v === 'string'));
    if (raw?.format !== 'ngpre-paket') throw new Error('Das ist kein Paket für NGpre-IRC-Client.');
    return { name: String(raw.name || file.name).slice(0, 80), menus: texts(raw.menus), addons: texts(raw.addons) };
  },
  'import.find': () => find(),
  async 'import.read'({ index }) {
    if (index !== undefined) {
      const it = find()[index];
      if (!it) throw new Error('Diese Einstellungen gibt es nicht mehr.');
      return readFolder(it.folder, it.client);
    }
    const { filePaths: [folder] } = await dialog.showOpenDialog(win, { title: 'Ordner mit den Einstellungen wählen', properties: ['openDirectory', 'showHiddenFiles'] });
    return folder ? readFolder(folder) : null;
  },
  sysinfo: () => sysinfo(),
  spotify: ({ what, source }) => {
    if (!['now', 'skip', 'prev', 'play', 'pause'].includes(what)) throw new Error('Unbekannter Befehl');
    return spotify(what, (...args) => net.fetch(...args), /^[\w.-]{0,100}$/.test(source ?? '') ? source : '');
  },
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
    title: 'NGpre-IRC-Client', backgroundColor: '#1e2126',
    icon: path.join(here, `../build/icon.${process.platform === 'win32' ? 'ico' : 'png'}`),
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      spellcheck: false,        // würde Wörterbücher bei Google laden
    },
  });
  const { opacity } = loadStyle();
  if (opacity < 100) win.setOpacity(opacity / 100);
  win.once('ready-to-show', () => win.show());
  win.on('focus', () => win.flashFrame(false));
  win.on('close', () => save({ bounds: win.getNormalBounds() }));
  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_, permission, done) => done(['notifications', 'local-fonts'].includes(permission)));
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
