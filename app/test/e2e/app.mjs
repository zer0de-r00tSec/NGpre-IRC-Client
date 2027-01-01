// Startet IRC-Server (ngircd), Gateway mit Kern und die echte App und bedient sie.
// Braucht ngircd, python3 mit pyyaml und cryptography, den gebauten Kern (NGPRE_CORE) und einen Bildschirm (xvfb-run).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngpre-app-'));
const shots = process.env.NGPRE_SHOTS;
const PASSWORD = 'app-test-passwort';
const kids = [];
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
async function up(port) {
  for (let i = 0; i < 100; i += 1) {
    const ok = await new Promise((r) => { const c = net.connect(port, '127.0.0.1', () => { c.destroy(); r(true); }); c.on('error', () => r(false)); });
    if (ok) return;
    await sleep(100);
  }
  throw new Error(`Port ${port} bleibt zu`);
}

const [irc, plain, port] = [await freePort(), await freePort(), await freePort()];
const env = {
  ...process.env, PYTHONPATH: path.join(root, 'gateway'), NGPRE_CONFIG: `${dir}/config`, NGPRE_DATA: `${dir}/data`,
  NGPRE_KEYS: `${dir}/keys`, NGPRE_PASSWORD: PASSWORD, SSL_CERT_FILE: `${dir}/irc.pem`,
};
const run = (cmd, args, log) => { const p = spawn(cmd, args, { env, stdio: ['ignore', fs.openSync(`${dir}/${log}`, 'a'), fs.openSync(`${dir}/${log}`, 'a')] }); kids.push(p); return p; };
await new Promise((r) => {
  run('python3', ['-c', `from ngpre_gateway.crypto import ensure_certificate as e; from pathlib import Path as P; e(P('${dir}/irc.pem'), P('${dir}/irc.key'), ['localhost'])`], 'cert.log').on('exit', r);
});
fs.writeFileSync(`${dir}/ngircd.conf`, `[Global]\nName=irc.test.local\nInfo=Test\nListen=127.0.0.1\nPorts=${plain}\nMotdPhrase=hi\n[Options]\nIdent=no\nPAM=no\nDNS=no\n[SSL]\nCertFile=${dir}/irc.pem\nKeyFile=${dir}/irc.key\nPorts=${irc}\n`);
fs.mkdirSync(`${dir}/config`);
fs.writeFileSync(`${dir}/config/gateway.yaml`, `listen: {host: 127.0.0.1, port: ${port}}\n`);
fs.writeFileSync(`${dir}/config/client.yaml`, 'identity: {nick: zero}\nnetworks: []\n');
run('ngircd', ['-n', '-f', `${dir}/ngircd.conf`], 'ircd.log');
const gateway = () => run('python3', ['-m', 'ngpre_gateway'], 'gw.log');
let gw = gateway();
await Promise.all([up(irc), up(port)]);

// Playwright schaltet den Schlüsselbund ab; die letzte Angabe gewinnt
let electron = createRequire(import.meta.url)('electron');
if (process.env.NGPRE_KEYRING) {
  fs.writeFileSync(`${dir}/electron`, `#!/bin/sh\nexec '${electron}' "$@" --password-store=${process.env.NGPRE_KEYRING}\n`, { mode: 0o755 });
  electron = `${dir}/electron`;
}
const launch = async () => {
  const app = await _electron.launch({
    args: [path.join(root, 'app'), '--no-sandbox'],
    executablePath: electron,
    env: { ...process.env, NGPRE_PROFILE: `${dir}/profile` },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return { app, page };
};
const errors = [];
const shot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const step = async (name, fn) => { await fn(); console.log(`ok - ${name}`); };
let ui;
let peer;
try {
  ui = await launch();
  let { page } = ui;

  await step('Anmeldung prüft erst das Zertifikat', async () => {
    await page.fill('[name=host]', 'localhost');
    await page.fill('[name=port]', String(port));
    await page.fill('[name=password]', PASSWORD);
    await page.click('button.primary');
    const log = fs.readFileSync(`${dir}/gw.log`, 'utf8');
    assert.equal(await page.textContent('#trust code'), /Zertifikats: (\S+)/.exec(log)[1]);
    await shot(page, '1-anmeldung');
    await page.click('#trust button');
    await page.waitForSelector('#main:not([hidden])');
  });

  await step('Netz anlegen und verbinden', async () => {
    await page.click('#menubar >> text=NGpre');
    await page.click('.popup >> text=Netze');
    await page.click('dialog >> text=Neu');
    const box = page.locator('dialog .stack').last();
    await box.locator('input').first().fill('Testnetz');
    await box.locator('textarea').nth(0).fill(`localhost:+${irc}`);
    await box.locator('textarea').nth(1).fill('#NGPre.Talk');
    await shot(page, '2-netze');
    await page.click('text=Speichern und verbinden');
    await page.waitForSelector('.tab:has-text("#NGPre.Talk")');
    await page.click('.tab:has-text("#NGPre.Talk")');
    await page.waitForSelector('.user:has-text("zero")');
  });

  await step('Schreiben und Empfangen', async () => {
    peer = tls.connect({ host: 'localhost', port: irc, rejectUnauthorized: false });
    peer.heard = '';
    peer.on('data', (d) => { peer.heard += d; if (/^PING/m.test(String(d))) peer.write(`PONG ${String(d).split(' ')[1]}`); });
    peer.on('error', () => {});
    peer.write('NICK peer\r\nUSER peer 0 * :peer\r\nJOIN #NGPre.Talk\r\n');
    await page.waitForSelector('.user:has-text("peer")');
    await page.fill('#input', 'hallo aus der app');
    await page.press('#input', 'Enter');
    await page.waitForSelector('.msg:has-text("hallo aus der app")');
    for (let i = 0; i < 50 && !peer.heard.includes('hallo aus der app'); i += 1) await sleep(50);
    assert.match(peer.heard, /PRIVMSG #NGPre.Talk :hallo aus der app/);
    peer.write('PRIVMSG #NGPre.Talk :zero: schau \x0304<img src=x onerror=alert(1)>\x0f https://ngp.re/x.\r\n');
    await page.waitForSelector('.ln.hl .msg:has-text("<img src=x")');
    assert.equal(await page.textContent('.ln.hl a'), 'https://ngp.re/x');
  });

  await step('Menübefehl landet in der Textzeile, Platzhalter markiert', async () => {
    await page.click('.user:has-text("peer")', { button: 'right' });
    await page.hover('.popup >> text=Channel-Rechte');
    await shot(page, '3-rechtsklick');
    await page.click('.popup >> text=Kicken >> nth=0');
    assert.equal(await page.inputValue('#input'), '/kick peer <grund>');
    assert.equal(await page.evaluate(() => { const i = document.querySelector('#input'); return i.value.slice(i.selectionStart, i.selectionEnd); }), '<grund>');
    assert.doesNotMatch(peer.heard, / KICK /);
    await page.fill('#input', 'pe');
    await page.press('#input', 'Tab');
    assert.equal(await page.inputValue('#input'), 'peer: ');
    await page.fill('#input', '');
  });

  await step('Bot-Menüs aus YAML, eigene Datei ohne Neustart', async () => {
    await page.click('.tab.server');
    await page.click('#menubar >> text=Bots');
    await page.hover('.popup >> text=Suche (Patrick-Star)');
    await shot(page, '5-bots');
    await page.click('.popup >> text=Release anzeigen >> nth=0');
    assert.equal(await page.inputValue('#input'), '!pre <release>');
    assert.match(await page.textContent('.tab.active'), /#NGPre.Talk/);
    peer.write('NICK N3wsB0t\r\n');
    await page.click('.user:has-text("N3wsB0t")', { button: 'right' });
    await page.hover('.popup >> text=Befehle des Bots');
    await page.click('.popup >> text=Alle Feeds');
    assert.equal(await page.inputValue('#input'), '/msg N3wsB0t !list');
    fs.mkdirSync(`${dir}/config/menus`);
    fs.writeFileSync(`${dir}/config/menus/50-meins.yaml`, 'menu: Meins\nwhere: [bar, nick]\nitems: [{label: Gruß, cmd: "hallo %s in %c"}]\n');
    await page.click('#menubar >> text=Ansicht');
    await page.click('.popup >> text=Menüs neu laden');
    await page.click('#menubar >> text=Meins');
    await page.click('.popup >> text=Gruß');
    assert.equal(await page.inputValue('#input'), 'hallo <nick> in #NGPre.Talk');
    await page.click('.user:has-text("N3wsB0t")', { button: 'right' });
    await page.hover('.popup >> text=Meins');
    await page.click('.popup >> text=Gruß');
    assert.equal(await page.inputValue('#input'), 'hallo N3wsB0t in #NGPre.Talk');
    await page.fill('#input', '!traced');
    await page.press('#input', 'Tab');
    assert.match(await page.inputValue('#input'), /^!tracedupe/);
    await page.fill('#input', '');
    peer.write('NICK peer\r\n');
    await page.waitForSelector('.user:has-text("peer")');
  });

  await step('Verlauf lädt beim Hochscrollen nach und bleibt an der Stelle', async () => {
    const many = Array.from({ length: 450 }, (_, i) => `/echo zeile ${String(i).padStart(3, '0')}`);
    for (let i = 0; i < many.length; i += 150) await page.evaluate((t) => window.ngpre.call('request', { op: 'input', args: { buffer: Number(localStorage.active), text: t } }), many.slice(i, i + 150).join('\n'));
    await page.waitForSelector('.msg:has-text("zeile 449")');
    await page.click('.tab.server');
    await page.click('.tab:has-text("#NGPre.Talk")');
    await page.waitForSelector('.msg:has-text("zeile 449")');
    assert.equal(await page.locator('.msg:has-text("zeile 100")').count(), 0);
    for (let i = 0; i < 40 && !await page.locator('.msg:has-text("hallo aus der app")').count(); i += 1) {
      await page.evaluate(() => { document.querySelector('#log').scrollTop = 0; });
      await sleep(100);
    }
    await page.waitForSelector('.msg:has-text("hallo aus der app")');
    const nums = await page.$$eval('.ln .msg', (n) => n.map((x) => /^zeile (\d+)$/.exec(x.textContent)?.[1]).filter(Boolean));
    assert.deepEqual(nums, many.map((_, i) => String(i).padStart(3, '0')));
    await page.evaluate(() => { document.querySelector('#log').scrollTop = 200; });
    await sleep(100);
    const before = await page.evaluate(() => document.querySelector('#log').scrollTop);
    peer.write('PRIVMSG #NGPre.Talk :neue zeile unten\r\n');
    await page.waitForSelector('.msg:has-text("neue zeile unten")', { state: 'attached' });
    assert.equal(await page.evaluate(() => document.querySelector('#log').scrollTop), before);
    await page.click('#tobottom');
  });

  await step('Suche springt zur Stelle', async () => {
    await page.keyboard.press('Control+f');
    await page.fill('#search input', 'hallo aus');
    await page.press('#search input', 'Enter');
    await page.click('.ln.hit');
    await page.waitForSelector('.ln.hl .msg:has-text("hallo aus der app")');
    await page.click('#tobottom');
    await page.waitForSelector('.msg:has-text("neue zeile unten")');
  });

  await step('Private Nachricht öffnet Fenster mit Zähler', async () => {
    peer.write('PRIVMSG zero :psst\r\n');
    await page.waitForSelector('.tab.query.l2:has-text("peer"), .tab.query.l3:has-text("peer")');
    await page.click('.tab.query');
    await page.waitForSelector('.msg:has-text("psst")');
    await page.click('.tab:has-text("#NGPre.Talk")');
    await page.waitForSelector('.tab.query:not(.l2):not(.l3)');
    await shot(page, '4-chat');
  });

  await step('Docker-Neustart: App verbindet sich selbst wieder', async () => {
    gw.kill('SIGTERM');
    await new Promise((r) => { gw.on('exit', r); });
    await page.waitForSelector('#banner:has-text("getrennt")');
    gw = gateway();
    await up(port);
    // ohne "angemeldet bleiben" gilt die Anmeldung nur bis zum Neustart des Dockers
    await page.waitForSelector('#login:not([hidden])', { timeout: 35000 });
    await page.fill('[name=password]', 'falsch');
    await page.click('button.primary');
    await page.waitForSelector('#loginerror:has-text("falsch")');
    await page.fill('[name=password]', PASSWORD);
    await page.click('button.primary');
    await page.waitForSelector('#main:not([hidden])');
    await page.click('#menubar >> text=Server');
    await page.click('.popup >> text=Testnetz verbinden');
    await page.waitForSelector('.user:has-text("zero")');
    await page.waitForSelector('.msg:has-text("neue zeile unten")');
  });

  await step('Abmelden, IRC bleibt online', async () => {
    await page.click('#menubar >> text=NGpre');
    await page.click('.popup >> text="Abmelden"');
    await page.waitForSelector('#login:not([hidden])');
    peer.write('PRIVMSG #NGPre.Talk :waehrend du weg warst\r\n');
    await sleep(300);
    await ui.app.close();
    assert.doesNotMatch(fs.readFileSync(`${dir}/profile/verbindung.json`, 'utf8'), new RegExp(PASSWORD));
    ui = await launch();
    ({ page } = ui);
    assert.equal(await page.inputValue('[name=port]'), String(port));
    await page.fill('[name=password]', PASSWORD);
    await page.click('button.primary');
    await page.waitForSelector('.msg:has-text("waehrend du weg warst")');
  });

  // Nur mit Schlüsselbund, z. B. NGPRE_KEYRING=gnome-libsecret in einer Sitzung mit gnome-keyring
  if (await page.evaluate(() => !document.querySelector('[name=remember]').disabled)) {
    await step('30 Tage angemeldet bleiben', async () => {
      await page.click('#menubar >> text=NGpre');
      await page.click('.popup >> text="Abmelden"');
      await page.fill('[name=password]', PASSWORD);
      await page.check('[name=remember]');
      await page.click('button.primary');
      await page.waitForSelector('#main:not([hidden])');
      await ui.app.close();
      const stored = JSON.parse(fs.readFileSync(`${dir}/profile/verbindung.json`, 'utf8'));
      assert.ok(stored.token && stored.expires * 1000 > Date.now() + 29 * 86400e3);
      ui = await launch();
      ({ page } = ui);
      await page.waitForSelector('#main:not([hidden])');
      await page.click('#menubar >> text=NGpre');
      await page.click('.popup >> text="Abmelden"');
      await page.waitForSelector('#login:not([hidden])');
      assert.equal(JSON.parse(fs.readFileSync(`${dir}/profile/verbindung.json`, 'utf8')).token, null);
    });
  } else console.log('übersprungen - 30 Tage angemeldet bleiben (kein Schlüsselbund)');
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(error);
  if (ui) await ui.page.screenshot({ path: `${dir}/fehler.png` }).catch(() => {});
  console.error(`Spuren: ${dir}`, errors, fs.readFileSync(`${dir}/gw.log`, 'utf8').slice(-1500));
  process.exitCode = 1;
} finally {
  await ui?.app.close().catch(() => {});
  peer?.destroy();
  kids.forEach((k) => k.kill());
}
setTimeout(() => process.exit(), 1500).unref();
