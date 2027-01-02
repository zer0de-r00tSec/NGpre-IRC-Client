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
  await app.evaluate(({ net }, png) => { net.fetch = async () => new Response(Buffer.from(png, 'base64')); }, fs.readFileSync(path.join(root, 'app/build/icon.png')).toString('base64'));   // kein Cover aus dem Netz
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return { app, page };
};
const errors = [];
const shot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const heard = async (what) => { for (let i = 0; i < 240 && !what.test(peer.heard); i += 1) await sleep(50); assert.match(peer.heard, what); };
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
    const box = page.locator('dialog .split > .stack').last();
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
    await page.hover('.popup >> text=Patrick-Star');
    await shot(page, '5-bots');
    await page.click('.popup >> text=Release anzeigen >> nth=0');
    assert.equal(await page.inputValue('#input'), '!pre <release>');
    await page.waitForSelector('.tab.active:has-text("#NGPre.Talk")');
    await page.fill('#input', '');
    peer.write('NICK N3wsB0t\r\n');
    await page.click('.user:has-text("N3wsB0t")', { button: 'right' });
    await page.hover('.popup >> text=Befehle des Bots');
    await page.click('.popup >> text=Alle Feeds');         // Rechtsklick sendet sofort
    await heard(/PRIVMSG N3wsB0t :!list/);
    assert.equal(await page.inputValue('#input'), '');
    fs.mkdirSync(`${dir}/config/menus`);
    fs.writeFileSync(`${dir}/config/menus/50-meins.yaml`, 'menu: Meins\nwhere: [bar, nick]\nitems: [{label: Gruß, cmd: "hallo %s in %c"}]\n');
    await page.click('#menubar >> text=Einstellungen');
    await page.click('.popup >> text=Menüs und Module neu laden');
    await page.click('#menubar >> text=Meins');
    await page.click('.popup >> text=Gruß');
    assert.equal(await page.inputValue('#input'), 'hallo <nick> in #NGPre.Talk');
    await page.click('.user:has-text("N3wsB0t")', { button: 'right' });
    await page.hover('.popup >> text=Meins');
    await page.click('.popup >> text=Gruß');
    await heard(/PRIVMSG #NGPre.Talk :hallo N3wsB0t in #NGPre.Talk/);
    await page.fill('#input', '!traced');
    await page.press('#input', 'Tab');
    assert.match(await page.inputValue('#input'), /^!tracedupe/);
    await page.fill('#input', '');
    peer.write('NICK peer\r\n');
    await page.waitForSelector('.user:has-text("peer")');
  });

  await step('Hilfe, Name und Schlüsseltausch direkt, nichts in der Textzeile', async () => {
    await page.fill('#input', '');
    await page.click('#menubar >> text=Hilfe');
    await page.click('.popup >> text=Alle Befehle anzeigen');
    await page.waitForSelector('.msg:has-text("User defined commands")');
    await page.click('#menubar >> text=Hilfe');
    await page.click('.popup >> text=Über');
    await page.waitForSelector('dialog:has-text("App 0.6.3, Docker 0.6.3")');
    await page.waitForFunction(() => document.querySelector('.about img').naturalWidth > 0);
    await page.click('dialog >> text=Schließen');
    await page.click('.user:has-text("peer")', { button: 'right' });
    await page.click('.popup >> text=FiSH-Schlüssel tauschen');
    await heard(/NOTICE peer :DH1080_INIT \S+ CBC/);
    await page.click('#log', { button: 'right' });
    await page.click('.popup >> text=Channel');
    await page.click('.popup >> text=Channelliste');
    await page.waitForSelector('dialog:has-text("#NGPre.Talk")');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog', { state: 'hidden' });
    peer.write('PRIVMSG zero :\x01VERSION\x01\r\n');
    await heard(/VERSION NGpre-IRC-Client 0\.6\.3/);
    assert.equal(await page.inputValue('#input'), '');
  });

  await step('Channelmodi, Lag und Nickliste', async () => {
    await page.click('.tab:has-text("#NGPre.Talk")');
    await page.waitForSelector('#modes button:not(:disabled)');
    await page.click('#modes button:text-is("t")');
    await heard(/MODE #NGPre.Talk \+t/);
    await page.waitForSelector('#modes button.on:text-is("t")');
    const modes = async () => (await page.$$eval('#modes button', (n) => n.map((x) => x.textContent))).join('');
    assert.equal(await modes(), 'ntmsikl…');              // gängige, dazu gesetzte
    await page.click('#modes >> text=…');
    await page.click('.popup >> text=+M');
    await page.waitForSelector('#modes button.on:text-is("M")');
    assert.equal(await modes(), 'ntmsiklM…');
    await page.click('#modes button:text-is("M")');
    await page.waitForSelector('#modes button:text-is("M")', { state: 'detached' });
    await page.waitForSelector('#lag:not([hidden])');
    await page.click('#menubar >> text=Ansicht');
    await page.click('.popup >> text=Laganzeige');
    await page.waitForSelector('#lag', { state: 'hidden' });
    await page.click('#menubar >> text=Ansicht');
    await page.click('.popup >> text=Laganzeige');
    await page.waitForSelector('#lag:not([hidden])');
  });

  await step('Nickspalte: automatisch breit, mit der Maus verschiebbar', async () => {
    const edge = () => page.evaluate(() => document.querySelector('#log .who').getBoundingClientRect().right);
    const width = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nickcol')));
    const longest = await page.evaluate(() => Math.max(...[...document.querySelectorAll('#log .who')].map((w) => [...w.textContent].length)));
    assert.equal(await width(), Math.max(6, Math.min(24, longest)) + 1);
    const cut = () => page.evaluate(() => [...document.querySelectorAll('#log .who')].filter((w) => w.scrollWidth > w.clientWidth).map((w) => w.textContent));
    assert.deepEqual(await cut(), []);
    const x = await edge();
    const y = (await page.locator('#log').boundingBox()).y + 200;
    await page.mouse.move(x, y);
    await page.waitForSelector('#log.edge');
    await page.mouse.down();
    await page.mouse.move(x + 50, y, { steps: 4 });
    await page.mouse.up();
    assert.ok(Math.abs(await edge() - x - 50) < 2);
    await page.mouse.dblclick(x + 50, y);
    await page.waitForFunction((want) => Math.abs(document.querySelector('#log .who').getBoundingClientRect().right - want) < 1, x);
  });

  await step('Module im eigenen Fenster', async () => {
    fs.writeFileSync(`${dir}/data/addons/probe.py`, "import hexchat\n__module_name__='Probe'\n__module_version__='1.0'\n__module_description__='Test'\n");
    await page.click('#menubar >> text=Bots');
    await page.hover('#menubar >> text=Einstellungen');          // wechselt beim Darüberfahren
    await page.waitForSelector('.popup >> text=Systeminfo');
    await page.click('.popup >> text=Module verwalten');
    await page.click('dialog tr:has-text("probe.py") >> text=Laden');
    await page.waitForSelector('dialog tr:has-text("Probe") >> text=Entladen');
    await shot(page, '6-module');
    await page.click('dialog tr:has-text("Probe") >> text=Entladen');
    await page.waitForSelector('dialog tr:has-text("probe.py") >> text=Laden');
    await page.click('dialog tr:has-text("Checksum") >> text=Entladen');
    await page.click('dialog tr:has-text("checksum") >> text="Laden"');
    await page.waitForSelector('dialog tr:has-text("Checksum") >> text=Entladen');
    fs.writeFileSync(`${dir}/mein.py`, "import hexchat\n__module_name__='Hochgeladen'\n__module_version__='1'\n__module_description__='x'\n");
    await ui.app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ filePaths: [`${d}/mein.py`] }); }, dir);
    await page.click('dialog >> text=Addon vom Rechner');
    await page.waitForSelector('dialog tr:has-text("Hochgeladen") >> text=Entladen');
    await page.click('dialog >> text=Addon vom Rechner');
    await page.waitForSelector('dialog .error:has-text("gibt es schon") >> text=Ersetzen');
    // Fenster an der Titelzeile verschieben
    const before = await page.locator('dialog').boundingBox();
    await page.mouse.move(before.x + 200, before.y + 15);
    await page.mouse.down();
    await page.mouse.move(before.x + 260, before.y + 55);
    await page.mouse.up();
    const after = await page.locator('dialog').boundingBox();
    assert.deepEqual([Math.round(after.x - before.x), Math.round(after.y - before.y)], [60, 40]);
    await page.click('dialog >> text=Schließen');
  });

  await step('FiSH-Schlüssel im eigenen Fenster', async () => {
    await page.click('#menubar >> text=Einstellungen');
    await shot(page, '6-menue');
    await page.click('.popup >> text=FiSH-Schlüssel');
    await page.waitForSelector('dialog >> text=FiSH ist geladen');
    await page.fill('dialog [placeholder^=Nick]', '#NGPre.Talk');
    await page.fill('dialog [placeholder=Schlüssel]', 'geheim');
    await page.click('dialog >> text=Schlüssel setzen');
    await page.waitForSelector('dialog tr:has-text("#NGPre.Talk"):has-text("CBC")');
    await shot(page, '6-fish');
    await page.click('dialog tr:has-text("#NGPre.Talk") >> text=Löschen');
    await page.waitForSelector('dialog >> text=Noch keine Schlüssel');
    await page.click('dialog [aria-label="Auswahl öffnen"]');
    await page.click('.drop >> text=peer');
    assert.equal(await page.inputValue('dialog [placeholder^=Nick]'), 'peer');
    await page.click('dialog >> text=Schließen');
  });

  await step('Stil ändern, exportieren, zurücksetzen, importieren', async () => {
    fs.copyFileSync(path.join(root, 'app/build/icon.png'), `${dir}/bild.png`);
    await ui.app.evaluate(({ dialog }, d) => {
      dialog.showSaveDialog = async () => ({ filePath: `${d}/a.ngpre-stil` });
      dialog.showOpenDialog = async (_, o) => ({ filePaths: [o.filters[0].name === 'Bilder' ? `${d}/bild.png` : `${d}/a.ngpre-stil`] });
    }, dir);
    const v = (name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
    const open = async () => { await page.click('#menubar >> text=Einstellungen'); await page.click('.popup >> text=Farben, Schrift'); };
    const old = await v('--accent');
    await open();
    const r = await page.locator('dialog').boundingBox();    // jedes Fenster startet in der Mitte
    const [w, h] = await page.evaluate(() => [innerWidth, innerHeight]);
    assert.ok(Math.abs(r.x + r.width / 2 - w / 2) < 2 && Math.abs(r.y + r.height / 2 - h / 2) < 2, JSON.stringify(r));
    await page.locator('[data-swatch=accent] input').fill('#ff00aa');
    await page.locator('dialog .combo input').first().fill('');
    await page.locator('dialog .combo button').first().click();
    await page.waitForSelector('.drop button >> nth=3');
    await shot(page, '7-schriften');
    await page.click('.drop >> text="DejaVu Serif"');
    await page.click('dialog >> text=Bild wählen');
    await page.waitForSelector('dialog >> text=Bild entfernen');
    await page.waitForSelector('dialog .hint:has-text("bild.png (1024 × 1024)")');
    await shot(page, '7-stil');
    // Klick in die Vorschau wählt das passende Farbfeld
    const spot = async (where, want, position) => {
      if (await page.locator('.palette').count()) await page.keyboard.press('Escape');      // liegt sonst darüber
      await page.click(`.mini ${where}`, position ? { position } : {});
      await page.waitForFunction((k) => { const c = document.querySelector('.picked'); return c?.dataset.swatch === k && document.querySelector('.palette'); }, want);
      assert.equal(await page.locator('.picked').count(), 1);
      assert.equal(await page.locator('.palette').count(), 1);
    };
    for (const [where, want] of [['>> text=Warnung', 'bad'], ['>> text=Knopf', 'bg3'], ['>> text=Textzeile', 'input'], ['>> text="#NGPre.Talk"', 'accent-bg'], ['>> text="<Anna>"', 'nick'], ['>> text="<zer0>"', 'nick-own'],
      ['>> text="20:15" >> nth=0', 'time'], ['>> text=Notice', 'notice'], ['>> text=Ansage', 'announce'], ['>> text=@zer0', 'st-o'], ['>> text=Samstag', 'line-day'],
      ['i >> nth=2', 'line-nick'], ['>> text=Fehler', 'error']]) await spot(where, want);
    await spot('.side.r', 'bg2', { x: 60, y: 190 });
    await spot('.foot', 'line-pane', { x: 100, y: 0 });
    await spot('.bar >> text=Warnung', 'bad');
    await shot(page, '7-palette');
    const bad = await v('--bad');
    await page.click('.palette .base >> text="4"');        // IRC-Farbe per Klick
    assert.equal(await v('--bad'), '#ff0000');
    await page.waitForSelector('.palette', { state: 'detached' });
    await spot('>> text=Warnung', 'bad');
    await page.fill('.palette input', 'quatsch');
    await page.press('.palette input', 'Enter');
    await page.waitForSelector('.palette .wrong');
    await page.fill('.palette input', '52');               // IRC-Nummer tippen
    await page.press('.palette input', 'Enter');
    assert.equal(await v('--bad'), '#ff0000');
    await spot('>> text=Warnung', 'bad');
    await page.click('.palette >> text=Standard');
    assert.equal(await v('--bad'), bad);
    await spot('>> text=Warnung', 'bad');
    await page.keyboard.press('Escape');                   // schließt nur die Farbtafel
    await page.waitForSelector('.palette', { state: 'detached' });
    assert.ok(await page.locator('dialog').isVisible());
    await page.click('dialog footer >> text=Exportieren');
    await page.click('dialog >> text=Abbrechen');
    await page.waitForFunction((want) => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === want, old);
    await open();
    await page.click('dialog footer >> text=Importieren');
    await page.waitForSelector('dialog >> text=Bild entfernen');
    await page.click('dialog >> text=Speichern');
    await page.waitForSelector('dialog', { state: 'hidden' });
    assert.equal(await v('--accent'), '#ff00aa');
    assert.equal(await v('--font'), '"DejaVu Serif"');
    assert.deepEqual(await page.evaluate(() => { const w = document.querySelector('#chat > .wall'); const l = document.querySelector('#log'); return [w.style.backgroundSize, w.clientWidth === l.offsetWidth, w.clientHeight === l.offsetHeight]; }), ['contain', true, true]);
    assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('#log')).backgroundColor), /(, 0|\/ 0)\)$/, 'kein Schleier über dem Bild im Chat');
    await shot(page, '8-bild');
    // Fenster füllen: ein breites, kurzes Motiv mit viel leerem Rand
    const art = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 1000; c.height = 800; const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 1000, 800); for (let i = 0; i < 20; i += 1) { g.fillStyle = i % 2 ? '#0f0' : '#0a0'; g.fillRect(i * 50, 0, 50, 200); } return c.toDataURL('image/png'); });
    fs.writeFileSync(`${dir}/bild.png`, Buffer.from(art.split(',')[1], 'base64'));
    await ui.app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ filePaths: [`${d}/bild.png`] }); }, dir);
    await open();
    await page.click('dialog >> text=Anderes Bild');
    await page.waitForSelector('dialog .hint:has-text("1000 × 800")');
    await page.selectOption('dialog .cols select', 'cover');
    await page.click('dialog >> text=Leeren Rand abschneiden');
    await page.waitForSelector('dialog .hint:has-text("1000 × 200")');
    await page.click('dialog >> text=Speichern');
    await page.waitForSelector('dialog', { state: 'hidden' });
    await shot(page, '15-fuellen');
    const area = await page.evaluate(() => { const r = document.querySelector('#chat').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
    const green = await ui.app.evaluate(async ({ BrowserWindow }, [l, t, r, b]) => {
      const img = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
      const { width } = img.getSize(); const k = width / BrowserWindow.getAllWindows()[0].getContentSize()[0]; const d = img.toBitmap();
      const at = (x, y) => { const i = (Math.floor(y * k) * width + Math.floor(x * k)) * 4; return d[i + 1] > d[i] + 15 && d[i + 1] > d[i + 2] + 15; };
      return [[l + 3, t + 3], [r - 20, t + 3], [l + 3, b - 3], [r - 20, b - 3], [l - 20, b - 9], [r + 20, b - 9], [l + 90, t - 4], [l + 9, b + 3]].map(([x, y]) => at(x, y));
    }, area);
    assert.deepEqual(green, [true, true, true, true, false, false, false, false], 'das Bild füllt den Chat und sonst nichts');
    await open();
    await page.click('dialog >> text=Zurücksetzen');
    await page.click('dialog >> text=Speichern');
    await page.waitForSelector('dialog', { state: 'hidden' });
    assert.equal(await v('--accent'), old);
    await page.click('#menubar >> text=Einstellungen');
    await page.click('.popup >> text=Allgemein');
    await shot(page, '9-einstellungen');
    await page.click('dialog >> text=Abbrechen');
    await page.click('#menubar >> text=NGpre');
    await page.click('.popup >> text=Netze');
    await shot(page, '10-netze');
    for (const sel of ['.body']) assert.ok(await page.evaluate((q) => { const b = document.querySelector(`dialog ${q}`); return b.scrollHeight <= b.clientHeight; }, sel), `Netze scrollt: ${sel}`);
    await page.click('dialog >> text=Abbrechen');
  });

  await step('Benachrichtigung: Netz, darunter Nutzer und Nachricht', async () => {
    await page.evaluate(() => {
      window.notes = [];
      window.Notification = class { constructor(title, o) { window.notes.push([title, o.body]); } };
      document.hasFocus = () => false;
    });
    peer.write('PRIVMSG zero :na du\r\nPRIVMSG #NGPre.Talk :zero: hier auch\r\n');
    await page.waitForFunction(() => window.notes.length === 2);
    assert.deepEqual(await page.evaluate(() => window.notes), [['Testnetz', 'peer - na du'], ['Testnetz #NGPre.Talk', 'peer - zero: hier auch']]);
    await page.evaluate(() => { delete document.hasFocus; });
    await page.click('.tab:has-text("peer")');
    await page.click('.tab:has-text("#NGPre.Talk")');
  });

  await step('Spotify auf diesem Rechner', async () => {
    if (!process.env.NGPRE_SPOTIFY) {
      await page.hover('#player.off');
      await page.waitForSelector('#card >> text=Player einstellen');
      await page.fill('#input', '/np');
      await page.press('#input', 'Enter');
      await page.waitForSelector('#banner:has-text("Spotify läuft auf diesem Rechner nicht")');
      return;
    }
    await page.waitForSelector('#player:not([hidden]) >> text=Anna, Bernd – Probelied', { timeout: 20000 });
    await page.waitForSelector('#player img');
    await page.hover('#player .song');
    await page.waitForSelector('#card >> text=Testalbum');
    await shot(page, '11-spotify');
    await page.click('#card >> text=In den Chat schreiben');
    await heard(/ACTION hört gerade \x02Probelied\x0f von \x02Anna, Bernd\x0f aus \x1dTestalbum\x0f/);
    await page.click('#player [title="Nächster Titel"]');
    await page.waitForSelector('#player >> text=Zweites Lied');
    await page.click('#player [title=Pause]');
    await page.waitForSelector('#player.paused [title=Weiter]');
    await page.click('#menubar >> text=Einstellungen');
    await page.click('.popup >> text=Allgemein');
    await page.click('dialog >> text=Spotify: Player');
    await page.waitForSelector('dialog .hint:has-text("Gefunden (spotify): Anna, Bernd")');
    await page.fill('dialog details[open] label:has-text("Vorlage") input', '♫ {titel} ({dauer})');
    await page.waitForSelector('dialog .sample:has-text("♫ Sonne (4:32)")');
    await shot(page, '12-ansage');
    await page.click('dialog >> text=Speichern');
    await page.waitForSelector('dialog', { state: 'hidden' });
    await page.fill('#input', '/np');
    await page.press('#input', 'Enter');
    await heard(/PRIVMSG #NGPre.Talk :♫ Zweites Lied \(4:32\)/);
  });

  await step('Systeminfo', async () => {
    await page.click('#menubar >> text=Einstellungen');
    await page.click('.popup >> text=Allgemein');
    await page.click('dialog >> text=Systeminfo …');
    await page.waitForSelector('dialog .sample:has-text("RAM"):has-text("seit")');
    await shot(page, '13-sysinfo');
    await page.selectOption('dialog select >> nth=0', 'docker');
    await page.waitForSelector('dialog .sample:has-text("Docker")');
    await page.click('dialog >> text=Speichern');
    await page.waitForSelector('dialog', { state: 'hidden' });
    await page.click('#menubar >> text=Nutzer');
    await page.click('.popup >> text=Systeminfo');
    await heard(/RAM.* von /);
    await shot(page, '14-sysinfo-chat');
  });

  await step('Erweiterung aus einem Paket', async () => {
    fs.writeFileSync(`${dir}/x.ngpre-paket`, JSON.stringify({ format: 'ngpre-paket', name: 'Probepaket', menus: { '60-p.yaml': 'menu: Paketmenü\nitems: [{label: a, cmd: "/a"}]' }, addons: { 'paket.py': "import hexchat\n__module_name__='Ausdempaket'\n__module_version__='1'\n__module_description__='x'\nprint('paket geladen')\n" } }));
    await ui.app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ filePaths: [`${d}/x.ngpre-paket`] }); }, dir);
    await page.click('#menubar >> text=Einstellungen');
    await page.click('.popup >> text=Erweiterung installieren');
    await page.click('dialog >> text="Installieren"');
    await page.waitForSelector('#menubar >> text=Paketmenü');
    assert.equal(await page.locator('.msg:has-text("paket geladen")').count(), 0);
    await page.click('.tab.server');                       // Meldungen der Module stehen im Server-Fenster
    await page.waitForSelector('.msg:has-text("paket geladen")');
    await page.click('.tab:has-text("#NGPre.Talk")');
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

  await step('Aus anderem Client übernehmen', async () => {
    const folder = `${dir}/cfg/zoitechat`;
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(`${folder}/servlist.conf`, 'v=2.19.1\n\nN=Ringnetz\nI=zero2\nP=ganzgeheim\nL=6\nF=8\nS=irc.ring.test/6667\nC=msg Bot hallo\nJ=#ring\nJ=#zu,channelpw\n\nN=Unbenutzt\nF=2\nS=irc.liste.test\n');
    fs.writeFileSync(`${folder}/zoitechat.conf`, 'irc_nick1 = zero2\nirc_user_name = zero\n');
    fs.writeFileSync(`${folder}/addon_fishlim.conf`, '[#ring]\nkey=fischgeheim\nmode=2\n');
    await ui.app.evaluate((_, d) => { process.env.XDG_CONFIG_HOME = d; }, `${dir}/cfg`);
    await page.click('#menubar >> text=NGpre');
    await page.click('.popup >> text=Aus anderem Client');
    await shot(page, '16-quelle');
    await page.click('dialog .sources button:has-text("ZoiteChat")');
    await page.waitForSelector('dialog .take >> text=Ringnetz');
    await shot(page, '16-vorschau');
    const shown = await page.evaluate(() => document.querySelector('dialog').innerHTML);
    for (const word of ['ganzgeheim', 'channelpw', 'fischgeheim']) assert.ok(!shown.includes(word), word);
    assert.equal(await page.locator('dialog .take >> text=Unbenutzt').count(), 0);
    await page.click('dialog >> text="Übernehmen"');
    await page.waitForSelector('dialog', { state: 'hidden' });
    await page.waitForSelector('text=Übernommen: 1 Netz, 1 FiSH-Schlüssel.');
    const yaml = fs.readFileSync(`${dir}/config/client.yaml`, 'utf8');
    assert.match(yaml, /irc\.ring\.test:\+6697/);
    for (const word of ['ganzgeheim', 'channelpw']) assert.ok(!yaml.includes(word), word);
    // Ordner selbst wählen: was schon da ist, wird nur ergänzt
    await ui.app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ filePaths: [d] }); }, folder);
    await page.click('#menubar >> text=NGpre');
    await page.click('.popup >> text=Aus anderem Client');
    await page.click('dialog >> text=Anderen Ordner');
    await page.waitForSelector('dialog .take >> text=gibt es schon');
    await page.waitForSelector('dialog >> text=Schon vorhanden und unverändert: #ring');
    await page.click('dialog >> text=Abbrechen');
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

  await step('Jede Gruppe hat ihre Farbe, die Nickliste färbt nach Status', async () => {
    peer.write('NOTICE #NGPre.Talk :ansage an alle\r\nNOTICE zero :nur an dich\r\nPRIVMSG #NGPre.Talk :ganz \x0304rot\x03 normal\r\n');
    await page.click('.tab:has-text("#NGPre.Talk")');
    await page.waitForSelector('.tab.active:has-text("#NGPre.Talk")');
    await page.fill('#input', 'eigene zeile');
    await page.press('#input', 'Enter');
    await page.waitForSelector('.k-own .msg:has-text("eigene zeile")');
    peer.write('PART #NGPre.Talk\r\nJOIN #NGPre.Talk\r\n');
    await page.waitForSelector('.k-join');
    const css = (sel, what = 'color') => page.evaluate(([q, w]) => getComputedStyle([...document.querySelectorAll(q)].at(-1))[w], [sel, what]);
    await page.waitForSelector('.k-announce .msg:has-text("ansage an alle")');
    await page.waitForSelector('.k-say .msg span >> text=rot');
    const red = await css('.k-say .msg span:nth-child(2)');
    await page.click('#menubar >> text=Einstellungen');
    await page.click('.popup >> text=Farben, Schrift');
    const set = { time: '#010101', nick: '#020202', say: '#030303', own: '#040404', announce: '#050505', join: '#060606', 'st-o': '#070707', 'line-nick': '#080808', 'nick-own': '#090909' };
    for (const [key, value] of Object.entries(set)) await page.locator(`[data-swatch="${key}"] input`).fill(value);
    const n = (i) => `rgb(${i}, ${i}, ${i})`;
    const seen = async () => [await css('.ln time'), await css('.k-say .who span'), await css('.k-say .msg span'), await css('.k-own .msg span'), await css('.k-announce .msg span'), await css('.k-join .msg span'),
      await css('.user.st-o'), await css('.ln .who', 'borderRightColor'), await css('.k-own .who span')];
    assert.deepEqual(await seen(), [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n));
    assert.equal(await css('.k-say .msg span:nth-child(2)'), red, 'eigene Farben einer Nachricht bleiben');
    assert.equal(await css('.mini .sep.new', 'color'), await page.evaluate(() => getComputedStyle(document.querySelector('.mini .sep.new'), '::before').borderTopColor));
    await shot(page, 'gruppen');
    await page.uncheck('dialog >> text=Nicks nach Status färben');
    assert.notEqual(await css('.user.st-o'), n(7));
    await page.click('dialog >> text=Abbrechen');
    await page.waitForFunction(() => !document.documentElement.classList.contains('c-own'));
    assert.notEqual(await css('.ln time'), n(1));
  });

  await step('Zähler ist aus, fett und Erwähnung bleiben, einschaltbar für alle oder ein Fenster', async () => {
    const tab = '.tab:has-text("#NGPre.Talk")';
    await page.click('.tab.query');
    peer.write('PRIVMSG #NGPre.Talk :addpre eins\r\nPRIVMSG #NGPre.Talk :addpre zwei\r\n');
    await page.waitForSelector(`${tab}.l2`);
    assert.equal(await page.evaluate((s) => getComputedStyle([...document.querySelectorAll('.tab')].find((t) => t.textContent.includes(s))).fontWeight, '#NGPre.Talk'), '600');
    peer.write('PRIVMSG #NGPre.Talk :zero: hallo\r\n');
    await page.waitForSelector(`${tab}.l3`);
    assert.equal(await page.locator('.badge').count(), 0);
    await page.click(tab, { button: 'right' });
    await shot(page, 'zaehler');
    await page.click('.popup >> text=Ungelesene zählen');
    await page.waitForSelector(`${tab} .badge:has-text("3")`);
    await page.click('#menubar >> text=Ansicht');
    await page.click('.popup >> text=Ungelesene zählen');      // für alle an
    await page.click(tab, { button: 'right' });
    await page.click('.popup >> text=Ungelesene zählen');      // dieses eine aus
    await page.waitForSelector(`${tab} .badge`, { state: 'detached' });
    await page.click(tab);
    await page.waitForSelector(`${tab}:not(.l3)`);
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
