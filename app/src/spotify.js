// Steuert das Spotify auf diesem Rechner: Linux über MPRIS, macOS über AppleScript, Windows über Fenstertitel und Medientasten.
import { execFile } from 'node:child_process';
import { imageUrl } from './style.js';

const run = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 8000, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, out) => (error ? reject(error) : resolve(out.trim())));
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

const mpris = ['call', '--session', '--dest', 'org.mpris.MediaPlayer2.spotify', '--object-path', '/org/mpris/MediaPlayer2', '--method'];
const linux = {
  async now() { return metadata(await run('gdbus', [...mpris, 'org.freedesktop.DBus.Properties.GetAll', 'org.mpris.MediaPlayer2.Player'])); },
  do: (what) => run('gdbus', [...mpris, `org.mpris.MediaPlayer2.Player.${{ skip: 'Next', prev: 'Previous', play: 'Play', pause: 'Pause' }[what]}`]),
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

/** Nur Cover von Spotify selbst; alles andere wird nicht geladen. */
export function coverUrl(art) {
  try {
    const url = new URL(String(art).replace(/^https?:\/\/open\.spotify\.com\/image\//, 'https://i.scdn.co/image/'));
    return url.protocol === 'https:' && /(^|\.)(scdn\.co|spotifycdn\.com)$/.test(url.hostname) ? url.href : '';
  } catch { return ''; }
}

let cover = { url: '', data: '' };
async function load(url, get) {
  if (!url || cover.url === url) return url ? cover.data : '';
  cover = { url, data: '' };                 // auch nach einem Fehler nicht ständig neu versuchen
  try {
    const r = await get(url, { signal: AbortSignal.timeout(5000), credentials: 'omit' });
    const body = Buffer.from(await r.arrayBuffer());
    if (r.ok && body.length < 3e6) cover = { url, data: imageUrl(body) };
  } catch { /* dann ohne Cover */ }
  return cover.data;
}

/** what: now liefert den Titel, alles andere steuert. get lädt das Cover. */
export async function spotify(what, get) {
  let now;
  try {
    if (what !== 'now') { await player.do(what); return null; }
    now = await player.now();
  } catch { throw new Error(OFF); }
  return { ...now, art: await load(coverUrl(now.art), get), slow: process.platform === 'win32' };
}
