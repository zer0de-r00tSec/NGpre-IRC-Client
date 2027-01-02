import { announce, HELP, NP, SAMPLE } from './announce.js';
import { $, check, combo, dialog, el, field, palette, shutPalette } from './dom.js';
import { lines as infoLines, PARTS, SYSINFO } from './sysinfo.js';
import { cutImage, findMargins, FONTS, GROUPS, imageSize, IRC, loadFonts, style } from './style.js';
import { PALETTE, readColor, strip } from './format.js';

export { field };
const api = window.ngpre;
export const req = (op, args) => api.call('request', { op, args }).catch((e) => {
  throw /Unbekannter Befehl/.test(e.message) ? new Error('Das kann dein Docker noch nicht, er läuft mit einer älteren Version. Bitte aktualisiere ihn.') : e;
});

const LOGINS = [['none', 'Keine'], ['pass', 'Server-Passwort (BNC, ZNC)'], ['sasl', 'SASL'],
  ['scram-sha-256', 'SASL SCRAM-SHA-256'], ['scram-sha-512', 'SASL SCRAM-SHA-512'], ['sasl_external', 'SASL mit Zertifikat'],
  ['msg_nickserv', 'NickServ (/msg NickServ)'], ['nickserv', 'NickServ (/NICKSERV)'], ['challengeauth', 'Challengeauth (QuakeNet)']];

const lines = (text) => text.split('\n').map((s) => s.trim()).filter(Boolean);
const text = (value = '', props = {}) => el('input', { value, spellcheck: false, ...props });
const area = (value = [], rows = 3) => el('textarea', { rows, spellcheck: false, value: value.join('\n') });
const box = (checked) => el('input', { type: 'checkbox', checked: Boolean(checked) });

export function networks(config, connect) {
  const nets = structuredClone(config.networks).map((n) => ({ ...n, old_name: n.name }));
  let at = 0;
  const list = el('div.list');
  const form = el('div.stack');
  let collect = () => {};

  const draw = () => {
    list.replaceChildren(...nets.map((n, i) => el(`button.tab${i === at ? '.active' : ''}`, {
      type: 'button', onclick: () => { collect(); at = i; draw(); },
    }, n.name || '(neu)')));
    const n = nets[at];
    if (!n) { form.replaceChildren(el('p.hint', {}, 'Noch kein Netz angelegt.')); collect = () => {}; return; }
    const f = {
      name: text(n.name, { required: true }), servers: area(n.servers, 2), channels: area(n.channels, 2),
      commands: area(n.commands, 2), nick: text(n.nick, { placeholder: config.identity.nick }),
      user: text(n.user, { placeholder: config.identity.username }), realname: text(n.realname),
      login: el('select', {}, LOGINS.map(([value, label]) => el('option', { value }, label))),
      password: text('', { type: 'password', placeholder: n.has_password && n.password === undefined ? 'gespeichert' : '', autocomplete: 'off' }),
      autoconnect: box(n.autoconnect), allow_invalid_cert: box(n.allow_invalid_cert),
    };
    f.login.value = n.login || 'none';
    if (n.password) f.password.value = n.password;
    collect = () => {
      for (const k of ['name', 'nick', 'user', 'realname']) n[k] = f[k].value.trim();
      for (const k of ['servers', 'channels', 'commands']) n[k] = lines(f[k].value);
      n.login = f.login.value;
      n.autoconnect = f.autoconnect.checked;
      n.allow_invalid_cert = f.allow_invalid_cert.checked;
      if (f.password.value) n.password = f.password.value;
    };
    form.replaceChildren(...[
      field('Name', f.name),
      field('Server, einer pro Zeile (host:+port)', f.servers),
      field('Channels beim Verbinden (mit Schlüssel: #name,schlüssel)', f.channels),
      el('div.cols', {}, field('Nick (leer: eigener Standard)', f.nick), field('Benutzername', f.user),
        field('Anmeldung', f.login), field('Passwort', f.password), field('Realname', f.realname), el('div.stack', {},
          check('Beim Start automatisch verbinden', f.autoconnect), check('Ungültiges Zertifikat (nur eigener BNC)', f.allow_invalid_cert))),
      n.has_password && el('button', { type: 'button', onclick: () => { n.password = ''; n.has_password = false; collect(); n.password = ''; draw(); } }, 'Gespeichertes Passwort löschen'),
      field('Befehle nach dem Verbinden, ohne /', f.commands),
    ].filter(Boolean));
  };
  draw();

  const store = async () => {
    collect();
    await req('config.set', { networks: nets.map(({ has_password, ...n }) => n) });
  };
  return dialog({
    title: 'Netze', wide: true, ok: store,
    body: el('div.split', {}, el('div.stack', {}, list, el('div.buttons', {},
      el('button', { type: 'button', onclick: () => { collect(); nets.push({ name: '', servers: [], channels: [], commands: [] }); at = nets.length - 1; draw(); $('input', form).focus(); } }, 'Neu'),
      el('button', { type: 'button', onclick: () => { nets.splice(at, 1); at = Math.max(0, at - 1); draw(); } }, 'Entfernen'))), form),
    extra: [el('button', {
      type: 'button',
      async onclick() {
        const error = $('#dialog .error');
        try {
          await store();
          const { name } = nets[at];
          $('#dialog').close('ok');
          connect(name);
        } catch (ex) { error.textContent = ex.message; }
      },
    }, 'Speichern und verbinden')],
  });
}

export const UI = {
  theme: 'auto', size: 14, times: true, timeformat: 'HH:mm:ss', users: true, modes: true, counter: false, lag: 'both', notify: true, player: true, np: NP,
};

export function settings(config, spans, info) {
  const ui = { ...UI, ...config.ui };
  const { irc_conf_mode: quiet, ...core } = config.core;
  const f = {
    theme: el('select', {}, [['auto', 'Wie das System'], ['dark', 'Dunkel'], ['light', 'Hell']].map(([value, l]) => el('option', { value }, l))),
    size: text(ui.size, { type: 'number', min: 9, max: 28 }),
    timeformat: text(ui.timeformat), times: box(ui.times), users: box(ui.users), modes: box(ui.modes), counter: box(ui.counter), notify: box(ui.notify),
    lag: el('select', {}, [['both', 'Zahl und Balken'], ['text', 'Nur Zahl'], ['bar', 'Nur Balken'], ['off', 'Aus']].map(([value, l]) => el('option', { value }, l))),
    font: text(style.now.font, { placeholder: 'Standard' }), player: box(ui.player), np: text(ui.np, { placeholder: NP }),
    quiet: box(Number(quiet)),
    core: el('textarea', { rows: 6, spellcheck: false, placeholder: 'away_timeout = 60', value: Object.entries(core).map(([k, v]) => `${k} = ${v}`).join('\n') }),
  };
  f.theme.value = ui.theme;
  f.lag.value = ui.lag;
  const me = Object.fromEntries(Object.entries(config.identity).map(([k, v]) => [k, text(v)]));
  const sample = el('div.sample');
  const show = () => { const a = announce(f.np.value, SAMPLE); sample.replaceChildren(...(a.plain ? [] : ['* ', me.nick.value, ' ']), ...spans(a.plain ? a.text : a.text.slice(4))); };
  const source = el('select', {}, el('option', { value: '' }, 'Spotify (von selbst finden)'));
  const state = el('p.hint', {}, 'Suche Spotify …');
  const seek = async () => {
    const now = await api.call('spotify', { what: 'now', source: source.value }).catch((ex) => ({ text: ex.message }));
    const want = source.value || localStorage.player || '';
    const names = [...new Set([...(now.players || []), ...(want ? [want] : [])])];
    source.replaceChildren(el('option', { value: '' }, 'Spotify (von selbst finden)'), ...names.map((n) => el('option', { value: n }, n)));
    source.value = want;
    state.textContent = now.found ? `Gefunden${now.source ? ` (${now.source})` : ''}: ${now.title ? [now.artist, now.title].filter(Boolean).join(' – ') : 'es läuft gerade nichts'}`
      : `${now.text}${now.players?.length ? ` Andere Player, die gerade offen sind: ${now.players.join(', ')}.` : ' Starte Spotify auf diesem Rechner und schau noch einmal nach.'}`;
  };
  source.addEventListener('change', () => { localStorage.player = source.value; seek(); });
  if (localStorage.player) { source.append(el('option', { value: localStorage.player }, localStorage.player)); source.value = localStorage.player; }
  seek();
  f.np.addEventListener('input', show);
  show();
  return dialog({
    title: 'Einstellungen',
    body: [
      el('div.cols', {}, field('Schriftart im Chat', fontBox(f.font)), field('Schriftgröße', f.size),
        field('Farben', f.theme), field('Laganzeige', f.lag),
        field('Zeitformat', f.timeformat)),
      check('Uhrzeit anzeigen', f.times), check('Nickliste anzeigen', f.users), check('Channelmodi anzeigen', f.modes), check('Ungelesene Nachrichten zählen', f.counter),
      check('Bei Erwähnung oder privater Nachricht benachrichtigen', f.notify),
      check('Join, Part und Quit ausblenden', f.quiet),
      check('Spotify-Player oben rechts anzeigen', f.player),
      el('details', {}, el('summary', {}, 'Spotify: Player und Ansage (/np)'), el('div.stack', {}, field('Quelle auf diesem Rechner', source), state, el('div.buttons', {}, el('button', { type: 'button', onclick: seek }, 'Noch einmal suchen')), field('Vorlage', f.np), sample, el('p.hint', {}, HELP),
        el('div.buttons', {}, el('button', { type: 'button', onclick: () => { f.np.value = NP; show(); } }, 'Standard')))),
      el('details', {}, el('summary', {}, 'Nick und Name (wenn beim Netz nichts steht)'), el('div.cols', {}, field('Nick', me.nick), field('Zweiter Nick', me.nick2),
        field('Dritter Nick', me.nick3), field('Benutzername', me.username), field('Realname', me.realname))),
      el('details', {}, el('summary', {}, 'Erweitert'), field('Einstellungen des Kerns (name = wert, wie bei /set)', f.core)),
    ],
    extra: [el('button', { type: 'button', onclick: () => look(config) }, 'Farben und Hintergrund …'), el('button', { type: 'button', onclick: info }, 'Systeminfo …')],
    async ok() {
      const extra = {};
      for (const line of lines(f.core.value)) {
        const m = /^(\w+)\s*=\s*(.*)$/.exec(line);
        if (!m) throw new Error(`Zeile nicht verstanden: ${line}`);
        [, , extra[m[1]]] = m;
      }
      await style.set({ font: f.font.value.trim() });
      return req('config.set', {
        ui: {
          ...config.ui, theme: f.theme.value, size: Number(f.size.value) || UI.size,
          timeformat: f.timeformat.value || UI.timeformat, times: f.times.checked, users: f.users.checked, modes: f.modes.checked, counter: f.counter.checked, lag: f.lag.value, notify: f.notify.checked,
          player: f.player.checked, np: f.np.value.trim() || NP,
        },
        identity: Object.fromEntries(Object.entries(me).map(([k, i]) => [k, i.value.trim()])),
        core: { ...extra, irc_conf_mode: f.quiet.checked ? 1 : 0 },
      });
    },
  });
}

export function password() {
  const f = ['old', 'new', 'again'].map(() => text('', { type: 'password', required: true }));
  return dialog({
    title: 'Docker-Passwort ändern',
    body: [field('Altes Passwort', f[0]), field('Neues Passwort (mindestens 10 Zeichen)', f[1]), field('Neues Passwort wiederholen', f[2]),
      el('p.hint', {}, 'Danach müssen sich alle Geräte neu anmelden.')],
    okText: 'Ändern',
    async ok() {
      if (f[1].value !== f[2].value) throw new Error('Die neuen Passwörter sind verschieden.');
      await req('password', { old: f[0].value, new: f[1].value }).catch((e) => {
        if (e.message !== 'Verbindung getrennt.') throw e;      // Erfolg trennt sofort alle Geräte
      });
    },
  });
}

/** Alte Verläufe: öffnen oder löschen. */
export function archive(buffers, open) {
  const body = el('tbody');
  const draw = () => body.replaceChildren(...[...buffers.values()].filter((b) => !b.open && b.last_line).map((b) => el('tr', {
    onclick: () => { $('#dialog').close(); open(b.id); },
  }, el('td', {}, b.network || 'NGpre'), el('td', {}, b.name || 'Server'), el('td', {}, el('button', {
    type: 'button',
    async onclick(e) {
      e.stopPropagation();
      if (e.target.dataset.sure) { await req('buffer.delete', { buffer: b.id }); buffers.delete(b.id); draw(); } else {
        e.target.dataset.sure = 1;
        e.target.textContent = 'Wirklich löschen?';
      }
    },
  }, 'Löschen')))));
  draw();
  return dialog({
    title: 'Alte Verläufe', okText: null, cancelText: 'Schließen',
    body: body.childElementCount ? el('table', {}, body) : el('p.hint', {}, 'Es gibt keine geschlossenen Fenster mit Verlauf.'),
  });
}

export function channels(items, join) {
  const filter = text('', { type: 'search', placeholder: 'Filtern' });
  const body = el('tbody');
  const count = el('p.hint');
  const draw = () => {
    const needle = filter.value.toLowerCase();
    const hits = items.filter((i) => `${i.name} ${i.topic}`.toLowerCase().includes(needle)).sort((a, b) => b.users - a.users);
    count.textContent = `${hits.length} Channels${hits.length > 300 ? ', die größten 300 werden gezeigt' : ''}`;
    body.replaceChildren(...hits.slice(0, 300).map((i) => el('tr', { onclick: () => { $('#dialog').close(); join(i.name); } },
      el('td', {}, i.name), el('td', {}, String(i.users)), el('td', {}, strip(i.topic || '')))));
  };
  filter.addEventListener('input', draw);
  draw();
  dialog({
    title: 'Channelliste', wide: true, okText: null, cancelText: 'Schließen',
    body: [filter, count, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Channel'), el('th', {}, 'Nutzer'), el('th', {}, 'Topic'))), body)],
  });
  return draw;
}

const DCC_STATE = ['wartet', 'läuft', 'fehlgeschlagen', 'fertig', 'verbindet', 'abgebrochen'];
export function dccs(all) {
  const rows = [...all.values()].map((d) => el('tr', {}, el('td', {}, d.nick), el('td', {}, d.file || 'Chat'),
    el('td', {}, `${DCC_STATE[d.state] ?? ''}${d.size ? ` ${Math.floor((d.pos / d.size) * 100)} %` : ''}`),
    el('td', {}, el('span.buttons', {},
      d.state === 0 && d.type !== 0 && el('button', { type: 'button', onclick: () => req('dcc.accept', { dcc: d.id }) }, 'Annehmen'),
      el('button', { type: 'button', onclick: () => req('dcc.abort', { dcc: d.id }) }, 'Abbrechen')))));
  return dialog({
    title: 'DCC', okText: null, cancelText: 'Schließen',
    body: [el('p.hint', {}, 'DCC ist nicht verschlüsselt. Dateien landen im Docker unter data/downloads.'),
      rows.length ? el('table', {}, el('tbody', {}, rows)) : el('p', {}, 'Keine Übertragungen.')],
  });
}

/** Rückfrage vom Kern oder von einem Skript. */
export async function ask(a) {
  const yesno = a.kind === 'bool' || a.kind === 'confirm';
  const input = yesno ? null : text(a.default || '', { type: a.kind === 'password' ? 'password' : 'text' });
  const ok = await dialog({
    title: a.title || 'Frage', okText: yesno ? 'Ja' : 'OK', cancelText: yesno ? 'Nein' : 'Abbrechen',
    body: yesno ? el('p', {}, strip(a.prompt || '')) : field(strip(a.prompt || ''), input),
  });
  await req('answer', { ask: a.id, cancel: !ok, value: yesno ? '1' : input.value });
}

// ---------- Aussehen ----------
const fontBox = (input) => { loadFonts(); return combo(input, () => FONTS, (node, font) => { node.style.fontFamily = `"${font}"`; }); };

/** Kleines Abbild des Fensters mit denselben Farben. Jede Stelle trägt in data-key ihre Farbe; pick(key) bekommt sie beim Anklicken. */
function mini(pick) {
  const names = Object.fromEntries(GROUPS.flatMap(([, keys]) => keys));
  const own = (key, node) => { node.dataset.key = key; node.title = names[key]; return node; };
  const part = (key, label) => { const n = own(key, el('span', {}, label)); n.style.color = `var(--${key})`; return n; };
  const line = (who, ...msg) => el('p.l', {}, part('time', '20:15'), who, own('line-nick', el('i')), el('span', {}, msg));
  const events = (...list) => line(part(list[0][0], '*'), ...list.flatMap(([key, label], i) => [i ? ' · ' : '', part(key, label)]));
  const active = own('accent-bg', el('span', {}, '#NGPre.Talk'));
  active.style.background = 'var(--accent-bg)';
  const hit = own('hl', line(part('hit', '<Patrick>'), part('hit', 'zer0: schau mal hier')));
  hit.style.background = 'color-mix(in srgb, var(--hl) 14%, transparent)';
  const sep = (key, label, cls) => { const n = own(key, el(`p.sep${cls}`, {}, el('span', {}, label))); n.style.color = `var(--${key})`; return n; };
  const user = (status, label) => own(status, el(`span.${status}`, {}, label));
  // Die Trennlinien sind nur einen Pixel hoch, darum zählt auch knapp daneben
  const onLine = (e) => [...e.currentTarget.querySelectorAll('.bar, .foot')].some((n) => {
    const r = n.getBoundingClientRect();
    return Math.abs(e.clientY - (n.matches('.bar') ? r.bottom : r.top)) <= 2 && e.clientX >= r.left && e.clientX <= r.right;
  });
  return el('div.mini', { 'aria-hidden': 'true', onclick: (e) => pick(onLine(e) ? 'line-pane' : e.target.closest('[data-key]')?.dataset.key || 'bg') },
    own('bg2', el('div.bar', {}, part('fg', 'NGpre'), part('fg', 'Ansicht'), part('dim', 'Nebentext'), part('accent', 'Akzent'), part('bad', 'Warnung'), own('bg3', el('b', {}, 'Knopf')))),
    own('bg2', el('div.side', {}, part('tab', 'Netz'), active, part('tab', '#ruhig'), part('msg', '#neue'), part('hl', '#erwähnt'))),
    own('bg', el('div.text', {}, el('div.wall'), sep('line-day', 'Samstag', ''),
      events(['server', 'Verbunden'], ['motd', 'MOTD'], ['topic', 'Topic: NGPre Talk']), events(['join', 'Anna kommt'], ['mode', 'Op gibt Anna Voice']),
      line(part('nick', '<Anna>'), part('say', 'Hallo '), part('link', 'https://ngp.re')),
      line(part('nick-own', '<zer0>'), part('own', 'Hallo zurück')), hit, line(part('action', '* Anna'), part('action', 'winkt')),
      sep('line-new', 'Neu', '.new'),
      line(part('notice', '-Bot-'), part('notice', 'Notice nur an dich')), line(part('announce', '-Bot/#x-'), part('announce', 'Ansage an alle')),
      events(['part', 'Ann geht'], ['quit', 'Bernd hat Quit'], ['kick', 'Op kickt Troll']), events(['rename', 'Anna heißt Ann'], ['info', 'Whois'], ['error', 'Fehler']))),
    own('bg2', el('div.side.r', {}, part('dim', '7 Nutzer'), user('st-q', '~Chef'), user('st-a', '&Admin'), user('st-o', '@zer0'), user('st-h', '%Halb'), user('st-v', '+Anna'), user('st-n', 'Gast'), own('away', el('span.away', {}, 'Abwesend')))),
    own('bg2', el('div.foot', {}, own('line-box', el('div.in', {}, part('input', 'Textzeile'))))));
}

const PORT = 'Der Stil gilt für dieses Gerät. Mit Exportieren und Importieren nimmst du ihn auf andere mit.';
export function look(config) {
  const before = structuredClone(style.now);
  let now = structuredClone(style.now);
  const body = el('div.stack');
  const change = (part) => { Object.assign(now, part); style.preview(now); };
  const range = (key, min, max = 100) => el('input', { type: 'range', min, max, value: now[key], oninput: (e) => change({ [key]: Number(e.target.value) }) });
  const mark = (cell) => { $('.picked', body)?.classList.remove('picked'); cell.classList.add('picked'); };
  const draw = () => {
    shutPalette();
    const swatch = ([key, label, help]) => {
      const set = (value) => change({ colors: { ...now.colors, [key]: value } });
      const input = el('input', { type: 'color', value: now.colors[key] || style.color(key), oninput: (e) => set(e.target.value), onclick: (e) => { e.preventDefault(); open(); } });
      const cell = el('label', { title: help || label, 'data-swatch': key }, input, label);
      const open = () => {
        mark(cell);
        palette(cell, {
          colors: PALETTE, names: IRC.map(([, name]) => name), value: input.value, read: readColor,
          take: (value) => { input.value = value; set(value); },
          own: () => input.showPicker(),
          reset: () => { const { [key]: gone, ...rest } = now.colors; change({ colors: rest }); input.value = style.color(key); },
        });
      };
      return cell;
    };
    const font = (key) => { const i = text(now[key], { placeholder: 'Standard' }); i.addEventListener('change', () => change({ [key]: i.value.trim() })); return fontBox(i); };
    const fit = el('select', { onchange: (e) => { change({ fit: e.target.value, zoom: 100, x: 50, y: 50 }); draw(); } },
      [['contain', 'Ganzes Bild zeigen'], ['cover', 'Chat füllen (schneidet ab)'], ['stretch', 'Strecken'], ['center', 'Echte Größe'], ['tile', 'Kacheln']].map(([value, l]) => el('option', { value }, l)));
    fit.value = now.fit;
    const status = box(now.status !== false);
    status.addEventListener('change', () => change({ status: status.checked }));
    const about = el('span.hint', {}, now.image ? now.imageName || 'Bild' : 'Kein Bild gewählt');
    if (now.image) imageSize(now.image).then((z) => { if (z) about.append(` (${z.w} × ${z.h})`); });
    const cut = el('button', { type: 'button', hidden: true, title: 'Der Rand ist einfarbig oder durchsichtig. Ohne ihn füllt das Motiv den Chat.' }, 'Leeren Rand abschneiden');
    const { image } = now;
    if (image) {
      findMargins(image).then((m) => {
        cut.hidden = !m;
        cut.onclick = async () => { const next = await cutImage(image, m); change({ image: next, fit: 'cover', zoom: 100, x: 50, y: 50 }); draw(); };
      }).catch(() => {});
    }
    body.replaceChildren(...[
      el('div.cols', {}, field('Schriftart im Chat', font('font')), field('Schriftart der Oberfläche', font('uiFont'))),
      ...GROUPS.flatMap(([title, keys]) => [el('h3', {}, title), title === 'Nickliste' && check('Nicks nach Status färben', status), el('div.swatches', {}, keys.map(swatch))]),
      IRC.some(([key]) => now.colors[key]) && el('div.buttons', {}, el('button', { type: 'button', title: 'Dein Stil ändert noch die IRC-Farben 0 bis 15. Das setzt sie auf den Standard.',
        onclick: () => { change({ colors: Object.fromEntries(Object.entries(now.colors).filter(([key]) => !/^irc\d/.test(key))) }); draw(); } }, 'Eigene IRC-Farben entfernen')),
      el('h3', {}, 'Hintergrund'),
      el('div.buttons', {}, el('button', {
        type: 'button',
        async onclick() {
          try {
            const file = await api.call('style.image');
            if (file) { change({ image: file.image, imageName: file.name, fit: now.image ? now.fit : 'contain', zoom: 100, x: 50, y: 50 }); draw(); }
          } catch (ex) { $('#dialog .error').textContent = ex.message; }
        },
      }, now.image ? 'Anderes Bild' : 'Bild wählen'),
      now.image && el('button', { type: 'button', onclick: () => { change({ image: '', imageName: '', veil: 0 }); draw(); } }, 'Bild entfernen'), now.image && cut, about),
      now.image && el('div.cols', {}, field('Anpassen', fit), field('Größe', range('zoom', now.fit === 'cover' || now.fit === 'stretch' ? 100 : 10, 400)), field('Links bis rechts', range('x', 0)), field('Oben bis unten', range('y', 0)),
        field('Bild im Chat abschwächen (ganz links: volle Farben)', range('veil', 0))),
      style.canFade && field('Deckkraft des ganzen Fensters', range('opacity', 30)),
    ].filter(Boolean));
  };
  draw();
  const pick = (key) => {
    const cell = $(`[data-swatch="${key}"]`, body);
    cell.scrollIntoView({ block: 'nearest' });
    $('input', cell).click();                 // markiert das Feld und öffnet die Farbtafel
  };
  const act = (fn) => async () => { try { await fn(); } catch (ex) { $('#dialog .error').textContent = ex.message; } };
  let theme = null;
  const done = dialog({
    title: 'Schrift, Farben und Hintergrund', wide: true,
    body: [mini((key) => pick(key)), el('p.hint', {}, 'Klick in der Vorschau auf eine Stelle, dann öffnet sich die Farbtafel dazu. Die Zahlen sind die IRC-Farbcodes. Was du nicht änderst, folgt den Grundfarben.'), body],
    extra: [
      el('button', { type: 'button', title: PORT, onclick: act(async () => {
        const next = await api.call('style.import');
        if (next) { now = next; theme = next.theme; style.preview(now, theme); draw(); }
      }) }, 'Importieren'),
      el('button', { type: 'button', title: PORT, onclick: act(() => api.call('style.export', { style: { ...now, theme: theme || config.ui.theme || 'auto' } })) }, 'Exportieren'),
      el('button', { type: 'button', onclick: () => { now = style.empty(); style.preview(now); draw(); } }, 'Zurücksetzen')],
    async ok() {
      await style.set(now);
      if (theme && theme !== (config.ui.theme || 'auto')) await req('config.set', { ui: { ...config.ui, theme } });
    },
  }).then((ok) => { if (!ok) style.preview(before, config.ui.theme || 'auto'); });
  $('#dialog').classList.add('see');
  style.preview(now);
  return done;
}

const row = (...cells) => el('tr.plain', {}, cells.map((c) => el('td', {}, c)));
/** Knöpfe, die einen Befehl schicken und danach den Inhalt neu zeichnen. */
function tools(run, draw) {
  const error = (ex) => { $('#dialog .error').textContent = ex.message; };
  const button = (label, fn) => el('button', { type: 'button', onclick: fn }, label);
  const act = (cmd) => async () => { await run(cmd); setTimeout(() => draw().catch(error), 400); };
  return { error, button, act };
}
/** Zeigt ein Fenster, das sich bei Änderungen an den Modulen selbst neu zeichnet. */
async function live(S, title, body, draw, error) {
  S.modulesChanged = () => draw().catch(() => {});
  const shown = dialog({ title, wide: true, okText: null, cancelText: 'Schließen', body });
  await draw().catch(() => error(new Error('Dafür muss der Docker-Container auf 0.3 aktualisiert werden.')));
  await shown;
  S.modulesChanged = null;
}

export async function fish(S, { run, nicks }) {
  const body = el('div.stack');
  const target = text('', { placeholder: 'Nick oder #channel' });
  const key = text('', { type: 'password', placeholder: 'Schlüssel', autocomplete: 'off' });
  const mode = el('select', {}, ['CBC', 'ECB'].map((m) => el('option', { value: m.toLowerCase() }, m)));
  const targets = combo(target, nicks);
  const { error, button, act } = tools(run, () => draw());
  const need = (fn) => () => { if (target.value.trim() && !/\s/.test(target.value.trim())) fn(target.value.trim()); else error(new Error('Bitte einen Nick oder Channel eintragen.')); };
  async function draw() {
    const st = await req('modules');
    const on = st.modules.some((m) => m.file === 'fishlim.so');
    body.replaceChildren(
      on ? el('p.hint', {}, 'FiSH ist geladen. Nachrichten an diese Ziele gehen verschlüsselt raus.')
        : el('p', {}, el('b', {}, 'FiSH ist nicht geladen, alles geht unverschlüsselt raus. '), 'Laden kannst du es unter „Module verwalten …“.'),
      st.fish.length ? el('table', {}, el('tbody', {}, st.fish.map((f) => row(f.target, f.mode, el('span.buttons.right', {}, button('Löschen', act(`/delkey ${f.target}`)))))))
        : el('p.hint', {}, 'Noch keine Schlüssel gespeichert.'),
      el('div.row', {}, targets, key, mode),
      el('div.buttons', {}, button('Schlüssel setzen', need(async (t) => {
        if (!key.value) { error(new Error('Bitte einen Schlüssel eintragen.')); return; }
        await act(`/setkey ${t} ${mode.value}:${key.value}`)();
        key.value = '';
      })), button('Schlüssel tauschen', need((t) => act(`/keyx ${t} ${mode.value.toUpperCase()}`)()))),
    );
  }
  await live(S, 'FiSH-Schlüssel', body, draw, error);
}

// ---------- Aus anderem Client übernehmen ----------
/** Erst die Quelle, dann die Vorschau. Passwörter zeigt der Docker nie, nur dass es eins gibt. Liefert die Meldung danach. */
export async function takeOver() {
  const found = await api.call('import.find');
  let data = null;
  let seen = null;
  const load = async (args) => {
    const error = $('#dialog .error');
    error.textContent = '';
    try {
      const next = await api.call('import.read', args);
      if (!next) return;
      seen = await req('import.preview', next);
      data = next;
      $('#dialog').close('ok');
    } catch (ex) { error.textContent = ex.message; }
  };
  const first = await dialog({
    title: 'Aus anderem Client übernehmen', okText: null,
    body: [
      el('p', {}, 'Übernimmt Netze, Channels, Nicks, Passwörter und FiSH-Schlüssel aus ZoiteChat, HexChat, XChat, mIRC, irssi oder WeeChat. Dort ändert sich nichts.'),
      found.length ? el('div.stack.sources', {}, found.map((f, index) => el('button', { type: 'button', onclick: () => load({ index }) }, el('b', {}, f.client), el('small', {}, f.folder))))
        : el('p.hint', {}, 'In den üblichen Ordnern liegt nichts. Wähle die Einstellungen selbst aus.'),
      el('div.buttons', {}, el('button', { type: 'button', onclick: () => load({}) }, document.documentElement.classList.contains('touch') ? 'Dateien wählen …' : 'Anderen Ordner wählen …')),
      el('p.hint', {}, 'Bekannte Dateien: servlist.conf, zoitechat.conf, hexchat.conf und addon_fishlim.conf, mirc.ini, servers.ini, perform.ini, channels.ini und blow.ini, irc.conf und sec.conf, config von irssi.'),
    ],
  });
  if (!first) return '';

  const nets = seen.networks.map((n) => ({ ...n, tick: box(n.used) }));
  const rows = el('div.stack.take');
  const search = text('', { type: 'search', placeholder: 'Netz suchen' });
  const all = box(!nets.some((n) => n.used));
  const draw = () => {
    const want = search.value.trim().toLowerCase();
    const show = nets.filter((n) => (n.used || all.checked || n.tick.checked) && n.name.toLowerCase().includes(want));
    rows.replaceChildren(...show.map((n) => el('div', {}, check(el('b', {}, n.name), n.tick),
      el('p.hint', {}, [n.servers.slice(0, 2).join(', ') + (n.servers.length > 2 ? ` und ${n.servers.length - 2} weitere` : ''), n.nick && `Nick ${n.nick}`,
        n.channels.length && `${n.channels.slice(0, 6).join(', ')}${n.channels.length > 6 ? ` und ${n.channels.length - 6} weitere` : ''}`,
        n.password && 'mit Passwort', n.channel_keys && `Channel-Schlüssel: ${n.channel_keys}`, n.commands && `Befehle beim Verbinden: ${n.commands}`,
        n.autoconnect && 'verbindet beim Start des Dockers', n.exists && 'gibt es schon, wird nur ergänzt'].filter(Boolean).join(' · ')),
      n.notes.map((t) => el('p.warn', {}, t)))));
    if (!show.length) rows.append(el('p.hint', {}, 'Kein Netz gefunden.'));
  };
  search.addEventListener('input', draw);
  all.addEventListener('change', draw);
  draw();
  const who = ['nick', 'nick2', 'nick3', 'username', 'realname'].map((k) => seen.identity[k]).filter(Boolean);
  const identity = box(false);
  const fresh = seen.fish.filter((f) => !f.exists);
  const fishes = box(fresh.length > 0);
  const hidden = nets.filter((n) => !n.used).length;
  const names = () => nets.filter((n) => n.tick.checked).map((n) => n.name);
  let stored = 0;
  const done = await dialog({
    title: `Aus ${seen.client} übernehmen`, wide: true, okText: 'Übernehmen',
    body: [
      nets.length > 0 && el('h3', {}, 'Netze'),
      nets.length > 8 && search,
      hidden > 0 && hidden < nets.length && check(`Auch Netze ohne eigene Einstellungen zeigen (${hidden})`, all),
      nets.length > 0 && rows,
      who.length > 0 && el('h3', {}, 'Nick und Name'), who.length > 0 && check(`Als Standard für alle Netze setzen: ${who.join(', ')}`, identity),
      seen.fish.length > 0 && el('h3', {}, 'FiSH-Schlüssel'),
      fresh.length > 0 && check(`${fresh.length} Schlüssel übernehmen: ${fresh.slice(0, 20).map((f) => f.target).join(', ')}${fresh.length > 20 ? ' …' : ''}`, fishes),
      seen.fish.length > fresh.length && el('p.hint', {}, `Schon vorhanden und unverändert: ${seen.fish.filter((f) => f.exists).map((f) => f.target).join(', ')}`),
      ...seen.notes.map((t) => el('p.warn', {}, t)),
      el('p.hint', {}, 'Passwörter und Schlüssel speichert der Docker verschlüsselt. Verbunden wird jetzt noch nichts.'),
    ].filter(Boolean),
    async ok() {
      if (!names().length && !identity.checked && !(fishes.checked && fresh.length)) throw new Error('Es ist nichts ausgewählt.');
      stored = (await req('import.apply', { ...data, networks: names(), identity: identity.checked, fish: fishes.checked && fresh.length > 0 })).fish;
    },
  });
  data = null;
  if (!done) return '';
  const parts = [names().length && `${names().length} ${names().length === 1 ? 'Netz' : 'Netze'}`, identity.checked && 'Nick und Name', stored && `${stored} FiSH-Schlüssel`].filter(Boolean);
  return `Übernommen: ${parts.join(', ') || 'nichts Neues'}.`;
}

// ---------- Module ----------
export async function modules(S, { run, scripts }) {
  const body = el('div.stack');
  const { error, button, act } = tools(run, () => draw());
  // Ohne diese Module fehlt mehr als eine Anzeige, darum zweimal klicken
  const RISK = { 'fishlim.so': 'Ohne FiSH geht alles unverschlüsselt raus. Entladen?', 'python.so': 'Python-Addons enden mit. Entladen?', 'lua.so': 'Lua-Addons enden mit. Entladen?' };
  const off = (m) => button('Entladen', (e) => {
    if (RISK[m.file] && !e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = RISK[m.file]; return; }
    act(`/unload ${m.file}`)();
  });
  /** Schickt eine Datei von hier in den Docker und lädt sie. */
  async function add() {
    try {
      const file = await api.call('addon.pick');
      if (!file) return;
      const known = await req('addon.add', file);
      if (known?.exists) {
        error(new Error(known.text));
        $('#dialog .error').append(' ', button('Ersetzen', async () => {
          try { await req('addon.add', { ...file, replace: true }); $('#dialog .error').textContent = ''; await act(`/unload ${file.name}`)(); await act(`/load ${file.name}`)(); } catch (ex) { error(ex); }
        }));
        return;
      }
      $('#dialog .error').textContent = '';
      await act(`/load ${file.name}`)();
    } catch (ex) { error(ex); }
  }
  async function draw() {
    const st = await req('modules');
    const menu = scripts();
    body.replaceChildren(
      el('h3', {}, 'Geladen'),
      el('table', {}, el('tbody', {}, st.modules.map((m) => row(el('b', {}, m.name), strip(m.desc || ''),
        m.file ? el('span.buttons.right', {}, button('Neu laden', act(`/reload ${m.file}`)), off(m)) : el('span.hint', {}, 'fest eingebaut'))),
        st.builtin?.map((p) => { const f = p.split('/').pop(); return row(el('b', {}, f.replace('.so', '')), el('span.hint', {}, 'entladen'), el('span.buttons.right', {}, button('Laden', act(`/load ${p}`)))); }))),
      el('h3', {}, 'Weitere Addons'),
      st.files.length ? el('table', {}, el('tbody', {}, st.files.map((f) => row(f, el('span.buttons.right', {}, button('Laden', act(`/load ${f}`)))))))
        : el('p.hint', {}, 'Keine weiteren Addons gefunden (data/addons).'),
      el('div.buttons', {}, button('Addon vom Rechner hinzufügen …', add)),
      ...(menu.length ? [el('h3', {}, 'Befehle der Module'), el('div.buttons', {}, menu.map((m) => button(m.label, () => { $('#dialog').close(); m.run(); })))] : []),
    );
  }
  await live(S, 'Module', body, draw, error);
}

// ---------- Systeminfo ----------
/** Auswahl mit Vorschau. load(from) holt die Daten. */
export function sysinfo(config, { spans, load, version }) {
  const pref = { ...SYSINFO, ...config.ui?.sysinfo };
  const pick = (value, all) => { const s = el('select', {}, all.map(([v, l]) => el('option', { value: v }, l))); s.value = value; return s; };
  const from = pick(pref.from, [['pc', 'Dieser Rechner'], ['docker', 'Server mit dem Docker']]);
  const look = pick(pref.look, [['block', 'Mehrere Zeilen mit Balken'], ['line', 'Eine Zeile']]);
  const parts = PARTS.map(([key, label]) => [key, box(pref.parts.includes(key)), label]);
  const sample = el('div.sample', {}, 'Einen Moment …');
  const now = () => ({ parts: parts.filter(([, b]) => b.checked).map(([key]) => key), look: look.value, from: from.value });
  let info = null;
  const made = () => infoLines(info, now(), version());
  const draw = () => { if (info) sample.replaceChildren(...made().map((l) => el('div', {}, spans(l)))); };
  const fetch = async () => {
    info = null;
    sample.textContent = 'Einen Moment …';
    const want = from.value;
    try { const got = await load(want); if (want === from.value) { info = got; draw(); } } catch (ex) { sample.textContent = ex.message; }
  };
  const save = () => req('config.set', { ui: { ...config.ui, sysinfo: now() } });
  from.addEventListener('change', fetch);
  [look, ...parts.map(([, b]) => b)].forEach((n) => n.addEventListener('change', draw));
  fetch();
  return dialog({
    title: 'Systeminfo', wide: true, ok: save,
    body: [el('div.cols', {}, field('Von', from), field('Aussehen', look)), el('div.checks', {}, parts.map(([, b, label]) => check(label, b))), sample,
      el('p.hint', {}, 'Nutzer > Systeminfo und /sysinfo schreiben genau das in den Chat, /sysinfo -e zeigt es nur dir.')],
  });
}
