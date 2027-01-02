// Bedient die Web-App in einem Browser, der ein Handy im Querformat nachahmt, mit echtem Kern und echtem IRC-Server.
// Braucht ngircd, NGPRE_CORE, python3 mit pyyaml, cryptography und aiohttp (NGPRE_PYTHON) und Playwright.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';

const { chromium, devices } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngpre-web-'));
const shots = process.env.NGPRE_SHOTS;
const PASSWORD = 'web-test-passwort';
const python = process.env.NGPRE_PYTHON || 'python3';
const kids = [];
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
async function up(port) {
  for (let i = 0; i < 100; i += 1) {
    if (await new Promise((r) => { const c = net.connect(port, '127.0.0.1', () => { c.destroy(); r(true); }); c.on('error', () => r(false)); })) return;
    await sleep(100);
  }
  throw new Error(`Port ${port} bleibt zu:\n${fs.readFileSync(`${dir}/gw.log`, 'utf8')}`);
}
const [irc, plain, port, webPort] = [await freePort(), await freePort(), await freePort(), await freePort()];
const env = { ...process.env, PYTHONPATH: path.join(root, 'gateway'), NGPRE_CONFIG: `${dir}/config`, NGPRE_DATA: `${dir}/data`, NGPRE_KEYS: `${dir}/keys`, NGPRE_PASSWORD: PASSWORD, SSL_CERT_FILE: `${dir}/irc.pem` };
const run = (cmd, args, log) => { const out = fs.openSync(`${dir}/${log}`, 'a'); const p = spawn(cmd, args, { env, stdio: ['ignore', out, out] }); kids.push(p); return p; };
await new Promise((r) => { run(python, ['-c', `from ngpre_gateway.crypto import ensure_certificate as e; from pathlib import Path as P; e(P('${dir}/irc.pem'), P('${dir}/irc.key'), ['localhost'])`], 'cert.log').on('exit', r); });
fs.writeFileSync(`${dir}/ngircd.conf`, `[Global]\nName=irc.test.local\nInfo=Test\nListen=127.0.0.1\nPorts=${plain}\nMotdPhrase=hi\n[Options]\nIdent=no\nPAM=no\nDNS=no\n[SSL]\nCertFile=${dir}/irc.pem\nKeyFile=${dir}/irc.key\nPorts=${irc}\n`);
fs.mkdirSync(`${dir}/config`);
fs.writeFileSync(`${dir}/config/gateway.yaml`, `listen: {host: 127.0.0.1, port: ${port}}\nweb: {enabled: true, port: ${webPort}}\n`);
fs.writeFileSync(`${dir}/config/client.yaml`, `identity: {nick: zero}\nnetworks: [{name: Testnetz, servers: ["localhost:+${irc}"], channels: ["#NGPre.Talk", "#zweiter"], autoconnect: true}]\n`);
run('ngircd', ['-n', '-f', `${dir}/ngircd.conf`], 'ircd.log');
await up(irc);
const gateway = () => run(python, ['-m', 'ngpre_gateway'], 'gw.log');
let gw = gateway();
await Promise.all([up(port), up(webPort)]);

const errors = [];
const step = async (name, fn) => { await fn(); console.log(`ok - ${name}`); };
let browser;
try {
  browser = await chromium.launch();
  const phone = await browser.newContext({ ...devices['iPhone 14 Pro landscape'], defaultBrowserType: undefined, ignoreHTTPSErrors: true, locale: 'de-DE' });
  const page = await phone.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
  const ids = await phone.newCDPSession(page);
  const press = async (sel, ms = 600) => {
    const b = await page.locator(sel).first().boundingBox();
    const at = [{ x: b.x + Math.min(60, b.width / 2), y: b.y + b.height / 2 }];
    await ids.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at });
    await sleep(ms);
    await ids.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  let peer;

  await step('Falsches Passwort wird abgelehnt, richtiges meldet an', async () => {
    await page.goto(`https://localhost:${webPort}/`);
    await page.waitForSelector('#login:not([hidden])');
    assert.equal(await page.isVisible('[name=host]'), false);
    await shot('web-1-anmeldung');
    await page.fill('[name=password]', 'ganz-falsches-passwort');
    await page.tap('button.primary');
    await page.waitForSelector('#loginerror:has-text("falsch")');
    errors.length = 0;                // der Browser meldet die 403 selbst
    await page.fill('[name=password]', PASSWORD);
    await page.check('[name=remember]');
    await page.tap('button.primary');
    await page.waitForSelector('#main:not([hidden])');
    assert.equal(await page.evaluate(() => document.cookie), '');
  });

  await step('Channel antippen, ohne dass die Tastatur aufgeht', async () => {
    await page.tap('.tab:has-text("#NGPre.Talk")');
    await page.waitForSelector('.user:has-text("zero")');
    assert.notEqual(await page.evaluate(() => document.activeElement.id), 'input');
  });

  await step('Schreiben und Empfangen', async () => {
    peer = tls.connect({ host: 'localhost', port: irc, rejectUnauthorized: false });
    peer.heard = '';
    peer.on('data', (d) => { peer.heard += d; if (/^PING/m.test(String(d))) peer.write(`PONG ${String(d).split(' ')[1]}`); });
    peer.on('error', () => {});
    peer.write('NICK peer\r\nUSER peer 0 * :peer\r\nJOIN #NGPre.Talk\r\n');
    await page.waitForSelector('.user:has-text("peer")');
    await page.tap('#input');
    await page.fill('#input', 'hallo vom handy');
    await page.tap('[aria-label=Senden]');
    await page.waitForSelector('.msg:has-text("hallo vom handy")');
    for (let i = 0; i < 100 && !peer.heard.includes('hallo vom handy'); i += 1) await sleep(50);
    assert.match(peer.heard, /PRIVMSG #NGPre.Talk :hallo vom handy/);
    await page.fill('#input', 'pe');
    await page.tap('[aria-label=Vervollständigen]');
    assert.match(await page.inputValue('#input'), /^peer/);
    await page.fill('#input', '');
    for (let i = 0; i < 14; i += 1) peer.write(`PRIVMSG #NGPre.Talk :Zeile ${i} mit etwas mehr Text, damit man sieht, wie viel auf ein Handy im Querformat passt\r\n`);
    peer.write('PRIVMSG #NGPre.Talk :zero: schau mal https://ngp.re/x\r\n');
    await page.waitForSelector('.ln.hl');
    await sleep(300);
    await shot('web-2-chat');
  });

  await step('Langes Drücken öffnet das Nickmenü, Antippen daneben schließt es', async () => {
    await press('.user:has-text("peer")');
    await page.waitForSelector('.popup .title:has-text("peer")');
    await shot('web-3-nickmenue');
    await page.tap('.popup >> text=Channel-Rechte');
    await page.waitForSelector('.popup >> text=Kicken');
    await page.touchscreen.tap(330, 180);
    await page.waitForSelector('.popup', { state: 'detached' });
    await press('.user:has-text("peer")', 100);
    assert.equal(await page.locator('.popup').count(), 0);
    await press('.ln.hl .msg');
    await page.waitForSelector('.popup >> text=Kopieren');
    assert.equal(await page.evaluate(() => window.ngpreBack()), true);
    assert.equal(await page.evaluate(() => window.ngpreBack()), false);
  });

  await step('Mit Tastatur bleibt Platz für den Chat, und er bleibt unten', async () => {
    const size = page.viewportSize();
    await page.tap('#input');
    await page.setViewportSize({ width: size.width, height: 190 });
    await page.waitForSelector('html.typing');
    await sleep(200);
    const r = await page.evaluate(() => { const l = document.querySelector('#log'); return { high: l.clientHeight, left: l.scrollHeight - l.scrollTop - l.clientHeight, end: document.querySelector('#entry').getBoundingClientRect().bottom }; });
    assert.ok(r.high > 110 && r.left < 30 && r.end <= 190, JSON.stringify(r));
    await shot('web-4-tastatur');
    await page.setViewportSize(size);
    await page.waitForSelector('html:not(.typing)');
  });

  await step('Seitenleisten ausklappen, Fenster passen ins Bild', async () => {
    await page.tap('#top [aria-label="Nickliste"]');
    assert.equal(await page.isVisible('#users'), false);
    await page.tap('#top [aria-label="Nickliste"]');
    await page.tap('#menubar >> text=Einstellungen');
    await page.tap('.popup >> text=Allgemein');
    await page.waitForSelector('dialog[open]');
    const box = await page.locator('dialog').boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height, JSON.stringify(box));
    assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'INPUT');
    await shot('web-5-einstellungen');
    await page.tap('dialog >> text=Abbrechen');
  });

  await step('Aus anderem Client übernehmen: Dateien wählen', async () => {
    await page.tap('#menubar >> text=NGpre');
    await page.tap('.popup >> text=Aus anderem Client');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.tap('dialog >> text=Dateien wählen')]);
    await chooser.setFiles([{ name: 'servlist.conf', mimeType: 'text/plain', buffer: Buffer.from('N=Handynetz\nF=12\nP=enc:AAAA\nS=irc.handy.test\nJ=#eins\n') }]);
    await page.waitForSelector('dialog .take >> text=Handynetz');
    await page.waitForSelector('dialog .warn:has-text("nur im Programm auf deinem Rechner lesbar")');
    await page.tap('dialog >> text=Abbrechen');
    await page.waitForSelector('dialog', { state: 'hidden' });
  });

  await step('Hintergrundbild bleibt auf dem Gerät gespeichert', async () => {
    await page.tap('#menubar >> text=Einstellungen');
    await page.tap('.popup >> text=Farben, Schrift');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.tap('dialog >> text=Bild wählen')]);
    await chooser.setFiles(path.join(root, 'app/build/icon.png'));
    await page.waitForSelector('dialog >> text=Anderes Bild');
    await page.tap('dialog >> text=Speichern');
    await page.waitForSelector('dialog', { state: 'hidden' });
    await page.reload();
    await page.waitForSelector('#main:not([hidden])');
    await page.waitForSelector('html.pic');
  });

  await step('Neustart des Dockers: verbindet neu, Getipptes bleibt stehen', async () => {
    await page.tap('.tab:has-text("#NGPre.Talk")');
    await page.waitForSelector('.tab.active:has-text("#NGPre.Talk")');
    await page.fill('#input', 'angefangener Satz');
    gw.kill('SIGTERM');
    await page.waitForSelector('#banner:has-text("getrennt")');
    await new Promise((r) => { if (gw.exitCode !== null) r(); else gw.on('exit', r); });
    gw = gateway();
    await up(webPort);
    await page.waitForSelector('#banner', { state: 'hidden', timeout: 40000 });
    await page.waitForSelector('.tab.active:has-text("#NGPre.Talk")');
    assert.equal(await page.inputValue('#input'), 'angefangener Satz');
    errors.length = 0;                // abgelehnte Verbindungen während des Neustarts
  });

  await step('Zähler je Channel mit langem Druck', async () => {
    await press('.tab:has-text("#zweiter")');
    await page.tap('.popup >> text=Ungelesene zählen');
    await page.waitForSelector('.popup', { state: 'detached' });
    await press('.tab:has-text("#zweiter")');
    await page.waitForSelector('.popup :text("✓ Ungelesene zählen")');
    await page.tap('#log');
  });

  await step('Nach einem Docker-Update lädt sich die offene Seite neu', async () => {
    await page.evaluate(() => { window.alt = true; });
    await page.route('**/session', async (route) => {
      const r = await route.fetch();
      await route.fulfill({ response: r, json: { ...await r.json(), version: '99.0' } });
    });
    gw.kill('SIGTERM');
    await page.waitForSelector('#banner:has-text("getrennt")');
    await new Promise((r) => { if (gw.exitCode !== null) r(); else gw.on('exit', r); });
    gw = gateway();
    await up(webPort);
    await page.waitForFunction(() => !window.alt, null, { timeout: 40000 });
    await page.waitForSelector('#main:not([hidden])');
    await press('.tab:has-text("#zweiter")');
    await page.waitForSelector('.popup :text("✓ Ungelesene zählen")');
    await page.tap('#log');
    await page.waitForFunction(() => document.querySelector('#input').value === 'angefangener Satz');
    await page.unroute('**/session');
    errors.length = 0;
  });

  await step('Hochkant kommt der Hinweis zum Drehen', async () => {
    const size = page.viewportSize();
    await page.setViewportSize({ width: 393, height: 780 });
    await page.waitForSelector('#turn', { state: 'visible' });
    await shot('web-6-drehen');
    await page.setViewportSize(size);
    await page.waitForSelector('#turn', { state: 'hidden' });
  });

  await step('Abmelden gilt sofort', async () => {
    await page.tap('#menubar >> text=NGpre');
    await page.tap('.popup >> text="Abmelden"');
    await page.waitForSelector('#login:not([hidden])');
    await page.reload();
    await page.waitForSelector('#login:not([hidden])');
  });
  peer.destroy();
  assert.deepEqual(errors, []);
  console.log('Alles in Ordnung');
} catch (error) {
  console.error(error);
  console.error(errors, fs.readFileSync(`${dir}/gw.log`, 'utf8').slice(-3000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  kids.forEach((k) => k.kill());
}
