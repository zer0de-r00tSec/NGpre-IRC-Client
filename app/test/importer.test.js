import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { find, places, readFolder } from '../src/importer.js';

test('Andere Clients: finden und nur Bekanntes lesen', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ngpre-import-'));
  const put = (name, text = 'x') => { fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true }); fs.writeFileSync(path.join(home, name), text); };
  put('.config/hexchat/servlist.conf'); put('.config/hexchat/privat.txt'); put('.config/zoitechat/zoitechat.conf');
  put('.var/app/net.zoite.Zoitechat/config/zoitechat/servlist.conf'); put('.irssi/config'); put('.wine/drive_c/users/anna/AppData/Roaming/mIRC/MIRC.INI');
  const env = {};
  const got = find({ platform: 'linux', env, home });
  assert.deepEqual(got.map((f) => f.client), ['HexChat', 'ZoiteChat', 'irssi', 'mIRC']);
  const read = readFolder(got[0].folder, 'HexChat');
  assert.deepEqual([Object.keys(read.files), read.folder], [['servlist.conf'], path.join(home, '.config/hexchat')]);
  assert.deepEqual(Object.keys(readFolder(got[3].folder).files), ['mirc.ini']);
  assert.throws(() => readFolder(home));
  put('.irssi/config', 'x'.repeat(800 * 1024));
  assert.throws(() => readFolder(got[2].folder), /700 KB/);
  assert.equal(places({ platform: 'win32', env: { APPDATA: '/a' }, home })[3][1], path.join('/a', 'mIRC'));
  fs.rmSync(home, { recursive: true });
});
