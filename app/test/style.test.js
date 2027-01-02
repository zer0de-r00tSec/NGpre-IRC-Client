import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { coverUrl, fromJson, metadata } from '../src/spotify.js';
import { disks } from '../src/sysinfo.js';
import { announce, NP } from '../src/ui/announce.js';
import { strip } from '../src/ui/format.js';
import { lines, SYSINFO } from '../src/ui/sysinfo.js';
import { checkStyle, emptyStyle, imageUrl } from '../src/style.js';

test('Stil: nur Bekanntes kommt durch', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const s = checkStyle({ format: 'ngpre-stil', font: 'Fira Code', uiFont: 'x"; } body{', colors: { bg: '#112233', fg: 'url(http://x)', boese: '#000000' },
    image: png, imageName: 'a\nb.png', zoom: 9999, x: -4, panel: 900, opacity: 1, fit: 'quatsch', extra: 1 });
  assert.deepEqual(s, { format: 'ngpre-stil', version: 1, theme: 'auto', font: 'Fira Code', uiFont: '', status: true, colors: { bg: '#112233' }, image: png, imageName: 'ab.png', fit: 'cover', zoom: 400, x: 0, y: 50, veil: 0, opacity: 30 });
  assert.equal(checkStyle({ format: 'ngpre-stil', image: 'https://example.org/x.png' }).image, '');
  assert.equal(checkStyle({ format: 'ngpre-stil', image: 'data:image/svg+xml;base64,AAAA' }).image, '');
  // Stile aus älteren Versionen behalten ihre Farben, auch die der Palette
  assert.deepEqual(checkStyle({ format: 'ngpre-stil', colors: { irc4: '#ff0000', 'line-nick': '#00ff00' } }).colors, { 'line-nick': '#00ff00', irc4: '#ff0000' });
  assert.equal(checkStyle({ format: 'ngpre-stil', status: false }).status, false);
  assert.throws(() => checkStyle({ colors: {} }));
  assert.deepEqual(checkStyle(emptyStyle()), emptyStyle());
  assert.match(imageUrl(Buffer.from('\x89PNG\r\n\x1a\n1234', 'latin1')), /^data:image\/png;base64,/);
  assert.throws(() => imageUrl(Buffer.from('<svg></svg>12')));
});

test('Spotify: Ausgabe von gdbus', () => {
  const m = metadata(`(<{'xesam:artist': <['Söhne', "D'Angelo"]>, 'xesam:album': <'Was \\'ne Platte'>, 'xesam:title': <"Rock 'n' Roll \\u2764">}>,)`);
  assert.deepEqual([m.title, m.artist, m.album], ["Rock 'n' Roll ❤", "Söhne, D'Angelo", "Was 'ne Platte"]);
  const all = metadata("({'Position': <int64 65000000>, 'PlaybackStatus': <'Playing'>, 'Metadata': <{'mpris:length': <uint64 272000000>, 'mpris:artUrl': <'https://i.scdn.co/image/ab'>, 'xesam:title': <'A'>}>},)");
  assert.deepEqual([all.position, all.length, all.playing, all.art], [65, 272, true, 'https://i.scdn.co/image/ab']);
  assert.equal(coverUrl('https://open.spotify.com/image/ab'), 'https://i.scdn.co/image/ab');
  for (const bad of ['http://i.scdn.co/x', 'https://scdn.co.example.org/x', 'file://nas/x.png', '']) assert.equal(coverUrl(bad), '');
});

test('Spotify: Ausgabe von busctl', () => {
  const now = fromJson({ PlaybackStatus: { type: 's', data: 'Playing' }, Position: { type: 'x', data: 65000000 }, Metadata: { type: 'a{sv}', data: {
    'xesam:title': { type: 's', data: 'A' }, 'xesam:artist': { type: 'as', data: ['B', 'C'] }, 'mpris:length': { type: 't', data: 272000000 } } } });
  assert.deepEqual([now.title, now.artist, now.album, now.playing, now.length, now.position], ['A', 'B, C', '', true, 272, 65]);
});

test('Spotify: eigene Ansage', () => {
  const now = { title: 'A\nB {album} %B', artist: '', album: 'C', length: 272, position: 5 };
  assert.deepEqual(announce(NP, now), { text: '/me hört gerade \x02A B {album} %B\x0f aus \x1dC\x0f', plain: false });
  assert.deepEqual(announce('%C4{Titel} ({dauer}) [live] [von {interpret}]{quatsch}', { ...now, title: '/quit' }), { text: '\x0304/quit (4:32) [live] {quatsch}', plain: true });
  assert.equal(announce('/quit {titel}', now).plain, true);
  assert.equal(announce('', now).text, announce(NP, now).text);
});

test('Systeminfo', () => {
  const info = { os: 'Arch Linux', kernel: '6.12', cpu: { name: 'AMD Ryzen 7 5800X 8-Core Processor', cores: 8, threads: 16, ghz: 4.7, load: 30 }, mem: { total: 34359738368, used: 8589934592 },
    gpu: [{ name: 'NVIDIA Corporation GA104 [GeForce RTX 3070]', vram: 8192 }], screens: ['2560×1440 @ 144 Hz'], uptime: 100000, disk: null };
  const text = lines(info, SYSINFO, '1').map(strip);
  assert.match(text[0], /NGpre-IRC-Client 1 · Arch Linux · Kernel 6\.12$/);
  assert.match(text[1], /CPU +AMD Ryzen 7 5800X · 8 Kerne \/ 16 Threads · 4,7 GHz +███░+ 30 %/);
  assert.match(text[2], /RAM +8 GB von 32 GB +███?░+ 25 %/);
  assert.match(text[3], /GPU +GeForce RTX 3070 8 GB · 2560×1440 @ 144 Hz/);
  assert.match(text[4], /seit 1 Tag 3 Std/);
  assert.equal(lines(info, { ...SYSINFO, look: 'line' }).length, 1);
  assert.deepEqual(disks([{ fs: '/dev/a', size: 5e9, used: 1, mount: '/' }, { fs: '/dev/a', size: 5e9, used: 1, mount: '/home' }, { fs: 'nas:x', size: 9e12, used: 1, mount: '/mnt' }]), { total: 5e9, used: 1, count: 1 });
});

test('App, Kern und Gateway tragen dieselbe Version', () => {
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const { version } = JSON.parse(read('../package.json'));
  assert.equal(read('../../core/VERSION').trim(), version);
  assert.match(read('../../gateway/ngpre_gateway/__init__.py'), new RegExp(`__version__ = "${version}"`));
});
