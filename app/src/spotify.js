// Steuert das Spotify auf diesem Rechner: Linux über MPRIS, macOS über AppleScript, Windows über Fenstertitel und Medientasten.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { imageUrl } from './style.js';

// Im AppImage zeigt LD_LIBRARY_PATH auf die Bibliotheken des AppImages; Programme des Systems brauchen die eigenen.
const env = { ...process.env };
if (env.APPDIR && env.LD_LIBRARY_PATH) env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH.split(':').filter((p) => p && !p.startsWith(env.APPDIR)).join(':');
if (!env.LD_LIBRARY_PATH) delete env.LD_LIBRARY_PATH;
const run = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, { env, timeout: 8000, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, out) => (error ? reject(error) : resolve(out.trim())));
});
const OFF = 'Spotify läuft auf diesem Rechner nicht.';

/** Liest Texte und Textlisten aus der GVariant-Ausgabe von gdbus. */
export function metadata(text) {
  const unquote = (s) => s.slice(1, -1).replace(/\\(?:u([0-9a-f]{4})|U([0-9a-f]{8})|(.))/g,
    (_, u, U, c) => (u || U ? String.fromCodePoint(parseInt(u || U, 16)) : { n: '\n', t: '\t' }[c] ?? c));
  const str = '\'(?:[^\'\\\\]|\\\\.)*\'|"(?:[^"\\\\]|\\\\.)*"';
  const get = (key) => {
    const m = new RegExp(`'xesam:${key}': <(${str}|\\[(?:(?:${str})(?:, )?)*\\])>`).exec(text);
    return m ? [...m[1].matchAll(new RegExp(str, 'g'))].map((x) => unquote(x[0])).join(', ') : '';
  };
  const plain = (key) => { const m = new RegExp(`'${key}': <(${str})>`).exec(text); return m ? unquote(m[1]) : ''; };
  const micros = (key) => Number(new RegExp(`'${key}': <(?:u?int64 |uint32 )?(\\d+)>`).exec(text)?.[1] || 0) / 1e6;
  return {
    title: get('title'), artist: get('artist'), album: get('album'), playing: plain('PlaybackStatus') === 'Playing',
    art: plain('mpris:artUrl'), link: plain('xesam:url'), length: micros('mpris:length'), position: micros('Position'),
  };
}

/** Ruft eine D-Bus-Methode auf, mit gdbus oder, wo das fehlt, mit busctl. */
async function bus(dest, path, face, method, ...args) {
  try {
    return { text: await run('gdbus', ['call', '--session', '--dest', dest, '--object-path', path, '--method', `${face}.${method}`, ...args]) };
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return { json: JSON.parse(await run('busctl', ['--user', '--json=short', 'call', dest, path, face, method, ...(args.length ? ['s'.repeat(args.length), ...args] : [])]) || '{}').data?.[0] };
}
/** Dieselben Angaben aus der JSON-Ausgabe von busctl. */
export function fromJson(all) {
  const m = all.Metadata?.data || {};
  const get = (key) => [m[key]?.data ?? ''].flat().join(', ');
  return {
    title: get('xesam:title'), artist: get('xesam:artist'), album: get('xesam:album'), playing: all.PlaybackStatus?.data === 'Playing',
    art: get('mpris:artUrl'), link: get('xesam:url'), length: Number(get('mpris:length') || 0) / 1e6, position: Number(all.Position?.data || 0) / 1e6,
  };
}
const MPRIS = 'org.mpris.MediaPlayer2.';
const SPOTIFY = /^(spotify|ncspot|spot$|psst)/i;
const look = async (name) => {
  const get = (...args) => bus(MPRIS + name, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', ...args);
  const read = (r) => (r.json ? fromJson(r.json) : metadata(r.text));
  const all = await get('GetAll', `${MPRIS}Player`).then(read).catch(() => null);
  if (all?.title) return { ...all, source: name };
  // Manche Player geben nicht alles auf einmal heraus
  const [meta, state] = await Promise.all(['Metadata', 'PlaybackStatus'].map((key) => get('Get', `${MPRIS}Player`, key)));
  const now = meta.json ? fromJson({ Metadata: meta.json }) : metadata(meta.text);
  return { ...now, playing: state.json ? state.json.data === 'Playing' : /'Playing'/.test(state.text), source: name };
};
class Missing extends Error {
  constructor(text, players = []) { super(text); this.players = players; }
}
const linux = {
  async find(source) {
    let r;
    try { r = await bus('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames'); } catch (error) {
      throw new Missing(error.code === 'ENOENT' ? 'Dafür braucht die App das Programm gdbus (Paket glib2 oder libglib2.0-bin).' : 'Der D-Bus dieser Sitzung ist nicht erreichbar.');
    }
    const players = (r.json || [...r.text.matchAll(/'([^']+)'/g)].map((m) => m[1])).filter((n) => n.startsWith(MPRIS)).map((n) => n.slice(MPRIS.length)).sort();
    const name = source ? players.find((n) => n === source || n.startsWith(`${source}.`)) : players.find((n) => SPOTIFY.test(n));
    if (name) return { now: await look(name), players };
    if (!source) {
      // Spotify im Browser: nur an der Adresse zu erkennen
      for (const n of players) {
        const now = await look(n).catch(() => null);
        if (/^https:\/\/open\.spotify\.com\//.test(now?.link)) return { now, players };
      }
    }
    throw new Missing(source ? `${source} läuft gerade nicht.` : OFF, players);
  },
  async now(source) { const { now, players } = await this.find(source); return { ...now, players }; },
  async do(what, source) {
    const { now } = await this.find(source);
    await bus(MPRIS + now.source, '/org/mpris/MediaPlayer2', `${MPRIS}Player`, { skip: 'Next', prev: 'Previous', play: 'Play', pause: 'Pause' }[what]);
  },
};

const apple = (script) => run('osascript', ['-e', 'if application "Spotify" is not running then error "off"', '-e', `tell application "Spotify" to ${script}`]);
const mac = {
  async now() {
    const out = await apple(`return ${['name of current track', 'artist of current track', 'album of current track', 'player state as string',
      'artwork url of current track', 'spotify url of current track', 'duration of current track', 'player position'].map((x) => `(${x})`).join(' & linefeed & ')}`);
    const [title, artist, album, state, art, uri = '', length, position] = out.split('\n');
    const num = (s) => Number(String(s ?? '').replace(',', '.')) || 0;
    return { title, artist, album, playing: state === 'playing', art, link: uri.replace(/^spotify:track:/, 'https://open.spotify.com/track/'), length: num(length) / 1000, position: num(position) };
  },
  do: (what) => apple({ skip: 'next track', prev: 'previous track', play: 'play', pause: 'pause' }[what]),
};

const shell = (script) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
  Buffer.from(`$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;${script}`, 'utf16le').toString('base64')]);
const windowTitle = () => shell("$p=@(Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object MainWindowTitle);if(!$p){exit 3};$p[0].MainWindowTitle");
const playing = (title) => title.includes(' - ');      // pausiert steht dort nur "Spotify Premium"
const windows = {
  async now() {
    const text = await windowTitle();
    if (!text) throw new Error(OFF);
    if (!playing(text)) return { title: '', playing: false };
    const at = text.indexOf(' - ');
    return { artist: text.slice(0, at), title: text.slice(at + 3), album: '', playing: true };
  },
  async do(what) {
    const on = playing(await windowTitle());
    if ((what === 'play' && on) || (what === 'pause' && !on)) return;
    const key = { skip: 0xB0, prev: 0xB1, play: 0xB3, pause: 0xB3 }[what];
    await shell(`$k=Add-Type -Name K -PassThru -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k,byte s,uint f,System.UIntPtr e);';`
      + `$k::keybd_event(${key},0,1,[UIntPtr]::Zero);$k::keybd_event(${key},0,3,[UIntPtr]::Zero)`);
  },
};

const player = { linux, darwin: mac, win32: windows }[process.platform] || linux;

/** Nur Cover von Spotify selbst und Bilder auf diesem Rechner; alles andere wird nicht geladen. */
export function coverUrl(art) {
  try {
    const url = new URL(String(art).replace(/^https?:\/\/open\.spotify\.com\/image\//, 'https://i.scdn.co/image/'));
    if (url.protocol === 'file:' && !url.hostname) return url.href;
    return url.protocol === 'https:' && /(^|\.)(scdn\.co|spotifycdn\.com)$/.test(url.hostname) ? url.href : '';
  } catch { return ''; }
}

let cover = { url: '', data: '' };
async function load(url, get) {
  if (!url || cover.url === url) return url ? cover.data : '';
  cover = { url, data: '' };                 // auch nach einem Fehler nicht ständig neu versuchen
  try {
    if (url.startsWith('file:')) {
      const body = await fs.readFile(new URL(url));
      if (body.length < 3e6) cover = { url, data: imageUrl(body) };
      return cover.data;
    }
    const r = await get(url, { signal: AbortSignal.timeout(5000), credentials: 'omit' });
    const body = Buffer.from(await r.arrayBuffer());
    if (r.ok && body.length < 3e6) cover = { url, data: imageUrl(body) };
  } catch { /* dann ohne Cover */ }
  return cover.data;
}

/** what: now liefert den Titel oder, warum es keinen gibt; alles andere steuert. get lädt das Cover. */
export async function spotify(what, get, source = '') {
  const why = (error) => (error instanceof Missing ? error.message : OFF);
  if (what !== 'now') {
    try { await player.do(what, source); } catch (error) { throw new Error(why(error)); }
    return null;
  }
  try {
    const now = await player.now(source);
    return { ...now, found: true, art: await load(coverUrl(now.art), get), slow: process.platform === 'win32' };
  } catch (error) { return { found: false, title: '', text: why(error), players: error.players || [] }; }
}
