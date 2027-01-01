import assert from 'node:assert/strict';
import test from 'node:test';
import { complete, links, PALETTE, parse, readColor, sortUsers, strip } from '../src/ui/format.js';

test('mIRC-Farben und Stile', () => {
  const p = parse('a\x0304,01rot\x03 \x02fett\x0f ende');
  assert.deepEqual(p.map((x) => x.text), ['a', 'rot', ' ', 'fett', ' ende']);
  assert.match(p[1].fg, /irc4/);
  assert.match(p[1].bg, /irc1/);
  assert.equal(p[2].fg, undefined);
  assert.equal(p[3].bold, true);
  assert.equal(strip('\x03123 \x04ff0000x'), '3 x');
});

test('Farbe als Nummer oder Wert', () => {
  assert.equal(PALETTE.length, 99);
  assert.deepEqual(['4', '04', '98', ' #AbC ', 'ff00aa', '#12345', '99', 'rot', 'abc'].map(readColor), ['#ff0000', '#ff0000', '#ffffff', '#aabbcc', '#ff00aa', null, null, null, null]);
});

test('Adressen ohne Satzzeichen am Ende', () => {
  assert.deepEqual(links('siehe https://a.de/b_(c)). Ok').filter((x) => x.url).map((x) => x.url), ['https://a.de/b_(c)']);
  assert.equal(links('javascript:alert(1)').some((x) => x.url), false);
});

test('Nickliste und Vervollständigung', () => {
  const users = [{ nick: 'zoe', prefix: '' }, { nick: 'Bob', prefix: '+' }, { nick: 'al', prefix: '@' }];
  assert.deepEqual(sortUsers(users).map((u) => u.nick), ['al', 'Bob', 'zoe']);
  const o = { nicks: ['Bob'], channels: ['#NGPre.Talk'], commands: ['/join'], first: true };
  assert.deepEqual(complete('bo', o), ['Bob: ']);
  assert.deepEqual(complete('bo', { ...o, first: false }), ['Bob ']);
  assert.deepEqual(complete('#ng', o), ['#NGPre.Talk ']);
  assert.deepEqual(complete('/j', o), ['/join ']);
});
