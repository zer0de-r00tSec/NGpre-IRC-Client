// Findet die Einstellungen anderer IRC-Clients auf diesem Rechner. Gelesen werden nur die Dateien aus FILES.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const XCHAT = ['servlist.conf', 'servlist_.conf', 'zoitechat.conf', 'hexchat.conf', 'xchat.conf', 'addon_fishlim.conf'];
const MIRC = ['mirc.ini', 'servers.ini', 'perform.ini', 'channels.ini', 'blow.ini'];
const IRSSI = ['config', 'blow.ini'];
const WEECHAT = ['irc.conf', 'sec.conf'];
/** Name, Dateien und die, ohne die es sich nicht lohnt. */
const KINDS = { ZoiteChat: [XCHAT, /^servlist_?\.conf$/], HexChat: [XCHAT, /^servlist_?\.conf$/], XChat: [XCHAT, /^servlist_?\.conf$/],
  mIRC: [MIRC, /^(mirc|servers)\.ini$/], irssi: [IRSSI, /^config$/], WeeChat: [WEECHAT, /^irc\.conf$/] };
const ALL = [...new Set([...XCHAT, ...MIRC, ...IRSSI, ...WEECHAT])];
const LIMIT = 700 * 1024;              // der Docker nimmt höchstens 1 MB je Anfrage, Base64 braucht ein Drittel mehr

const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
const files = (dir, names) => list(dir).filter((f) => names.includes(f.toLowerCase()) && fs.statSync(path.join(dir, f), { throwIfNoEntry: false })?.isFile());

/** Übliche Ordner je System, als [Client, Ordner]. */
export function places({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (platform === 'win32') {
    const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return [['ZoiteChat', 'ZoiteChat'], ['HexChat', 'HexChat'], ['XChat', 'X-Chat 2'], ['mIRC', 'mIRC']].map(([client, dir]) => [client, path.join(roaming, dir)]);
  }
  const config = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const flatpak = path.join(home, '.var/app');
  const wine = path.join(env.WINEPREFIX || path.join(home, '.wine'), 'drive_c');
  return [
    ['ZoiteChat', path.join(config, 'zoitechat')], ['HexChat', path.join(config, 'hexchat')], ['XChat', path.join(home, '.xchat2')],
    ...list(flatpak).flatMap((id) => [['ZoiteChat', path.join(flatpak, id, 'config/zoitechat')], ['HexChat', path.join(flatpak, id, 'config/hexchat')]]),
    ['irssi', path.join(home, '.irssi')], ['WeeChat', path.join(config, 'weechat')], ['WeeChat', path.join(home, '.weechat')],
    ...list(path.join(wine, 'users')).map((user) => ['mIRC', path.join(wine, 'users', user, 'AppData/Roaming/mIRC')]),
    ...['Program Files/mIRC', 'Program Files (x86)/mIRC'].map((dir) => ['mIRC', path.join(wine, dir)]),
  ];
}

export function find(where) {
  return places(where).filter(([client, dir]) => files(dir, KINDS[client][0]).some((f) => KINDS[client][1].test(f.toLowerCase())))
    .map(([client, folder]) => ({ client, folder }));
}

/** Liest einen Ordner für den Docker: { files: { name: base64 }, user, folder }. user und folder braucht ZoiteChat zum Entschlüsseln. */
export function readFolder(folder, client) {
  const names = files(folder, client ? KINDS[client][0] : ALL);
  if (!names.length) throw new Error(`In diesem Ordner liegen keine bekannten Dateien (${ALL.join(', ')}).`);
  const data = names.map((name) => [name.toLowerCase(), fs.readFileSync(path.join(folder, name))]);
  if (data.reduce((sum, [, d]) => sum + d.length, 0) > LIMIT) throw new Error('Die Dateien sind zusammen größer als 700 KB.');
  return { files: Object.fromEntries(data.map(([name, d]) => [name, d.toString('base64')])), user: os.userInfo().username, folder };
}
