import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { metadata, sentence } from '../src/spotify.js';
import { checkStyle, emptyStyle, imageUrl } from '../src/style.js';

test('Stil: nur Bekanntes kommt durch', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const s = checkStyle({ format: 'ngpre-stil', font: 'Fira Code', uiFont: 'x"; } body{', colors: { bg: '#112233', fg: 'url(http://x)', boese: '#000000' },
    image: png, panel: 900, opacity: 1, fit: 'quatsch', extra: 1 });
  assert.deepEqual(s, { format: 'ngpre-stil', version: 1, theme: 'auto', font: 'Fira Code', uiFont: '', colors: { bg: '#112233' }, image: png, fit: 'cover', panel: 100, opacity: 30 });
  assert.equal(checkStyle({ format: 'ngpre-stil', image: 'https://example.org/x.png' }).image, '');
  assert.equal(checkStyle({ format: 'ngpre-stil', image: 'data:image/svg+xml;base64,AAAA' }).image, '');
  assert.throws(() => checkStyle({ colors: {} }));
  assert.deepEqual(checkStyle(emptyStyle()), emptyStyle());
  assert.match(imageUrl(Buffer.from('\x89PNG\r\n\x1a\n1234', 'latin1')), /^data:image\/png;base64,/);
  assert.throws(() => imageUrl(Buffer.from('<svg></svg>12')));
});

test('Spotify: Ausgabe von gdbus', () => {
  const m = metadata(`(<{'xesam:artist': <['Söhne', "D'Angelo"]>, 'xesam:album': <'Was \\'ne Platte'>, 'xesam:title': <"Rock 'n' Roll \\u2764">}>,)`);
  assert.deepEqual(m, { title: "Rock 'n' Roll ❤", artist: "Söhne, D'Angelo", album: "Was 'ne Platte" });
  assert.equal(sentence({ title: 'A\nB', artist: '', album: '' }), 'is listening to \x02A B\x0f');
});

test('App, Kern und Gateway tragen dieselbe Version', () => {
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const { version } = JSON.parse(read('../package.json'));
  assert.equal(read('../../core/VERSION').trim(), version);
  assert.match(read('../../gateway/ngpre_gateway/__init__.py'), new RegExp(`__version__ = "${version}"`));
});
