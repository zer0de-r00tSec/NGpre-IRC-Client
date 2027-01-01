// Steuert das Spotify auf diesem Rechner: Linux über MPRIS, macOS über AppleScript, Windows über Fenstertitel und Medientasten.
import { execFile } from 'node:child_process';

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
  return { title: get('title'), artist: get('artist'), album: get('album') };
}

const mpris = ['call', '--session', '--dest', 'org.mpris.MediaPlayer2.spotify', '--object-path', '/org/mpris/MediaPlayer2', '--method'];
const linux = {
  async now() { return metadata(await run('gdbus', [...mpris, 'org.freedesktop.DBus.Properties.Get', 'org.mpris.MediaPlayer2.Player', 'Metadata'])); },
  do: (what) => run('gdbus', [...mpris, `org.mpris.MediaPlayer2.Player.${{ skip: 'Next', prev: 'Previous', play: 'Play', pause: 'Pause' }[what]}`]),
};

const apple = (script) => run('osascript', ['-e', 'if application "Spotify" is not running then error "off"', '-e', `tell application "Spotify" to ${script}`]);
const mac = {
  async now() {
    const [title, artist, album] = (await apple('return (name of current track) & linefeed & (artist of current track) & linefeed & (album of current track)')).split('\n');
    return { title, artist, album };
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
    if (!playing(text)) return { title: '' };
    const at = text.indexOf(' - ');
    return { artist: text.slice(0, at), title: text.slice(at + 3), album: '' };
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

/** Text für /me zu einem Titel. */
export function sentence({ title, artist, album }) {
  const clean = (s) => s.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  return `is listening to \x02${clean(title)}\x0f${artist ? ` by \x02${clean(artist)}\x0f` : ''}${album ? ` from \x02${clean(album)}\x0f` : ''}`;
}

export async function spotify(what) {
  try {
    if (what !== 'np') { await player.do(what); return null; }
    const now = await player.now();
    if (now.title) return sentence(now);
  } catch { throw new Error(OFF); }
  throw new Error('Spotify spielt gerade nichts.');
}
