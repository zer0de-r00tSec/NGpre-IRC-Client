import { $, check, dialog, el, field } from './dom.js';
import { strip } from './format.js';

const api = window.ngpre;
export const req = (op, args) => api.call('request', { op, args });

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
        field('Anmeldung', f.login), field('Passwort', f.password)),
      n.has_password && el('button', { type: 'button', onclick: () => { n.password = ''; n.has_password = false; collect(); n.password = ''; draw(); } }, 'Gespeichertes Passwort löschen'),
      field('Realname', f.realname),
      field('Befehle nach dem Verbinden, ohne /', f.commands),
      check('Beim Start automatisch verbinden', f.autoconnect),
      check('Ungültiges Zertifikat erlauben (nur für eigene BNCs)', f.allow_invalid_cert),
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

export function identity(config) {
  const f = Object.fromEntries(Object.entries(config.identity).map(([k, v]) => [k, text(v)]));
  return dialog({
    title: 'Nick und Name',
    body: [el('div.cols', {}, field('Nick', f.nick), field('Zweiter Nick', f.nick2), field('Dritter Nick', f.nick3),
      field('Benutzername', f.username)), field('Realname', f.realname),
    el('p.hint', {}, 'Gilt für neue Verbindungen. Den Nick sofort wechseln: /nick neuer_nick')],
    ok: () => req('config.set', { identity: Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value.trim()])) }),
  });
}

export const UI = {
  theme: 'auto', size: 14, times: true, timeformat: 'HH:mm:ss', nickcol: 15, users: true, notify: true,
};

export function settings(config) {
  const ui = { ...UI, ...config.ui };
  const { irc_conf_mode: quiet, ...core } = config.core;
  const f = {
    theme: el('select', {}, [['auto', 'Wie das System'], ['dark', 'Dunkel'], ['light', 'Hell']].map(([value, l]) => el('option', { value }, l))),
    size: text(ui.size, { type: 'number', min: 9, max: 28 }), nickcol: text(ui.nickcol, { type: 'number', min: 6, max: 40 }),
    timeformat: text(ui.timeformat), times: box(ui.times), users: box(ui.users), notify: box(ui.notify),
    quiet: box(Number(quiet)),
    core: el('textarea', { rows: 6, spellcheck: false, placeholder: 'away_timeout = 60', value: Object.entries(core).map(([k, v]) => `${k} = ${v}`).join('\n') }),
  };
  f.theme.value = ui.theme;
  return dialog({
    title: 'Einstellungen',
    body: [
      el('div.cols', {}, field('Farben', f.theme), field('Schriftgröße', f.size),
        field('Breite der Nickspalte (Zeichen)', f.nickcol), field('Zeitformat', f.timeformat)),
      check('Uhrzeit anzeigen', f.times), check('Nickliste anzeigen', f.users),
      check('Bei Erwähnung oder privater Nachricht benachrichtigen', f.notify),
      check('Join, Part und Quit ausblenden', f.quiet),
      field('Weitere ZoiteChat-Einstellungen (name = wert, wie bei /set)', f.core),
    ],
    ok() {
      const extra = {};
      for (const line of lines(f.core.value)) {
        const m = /^(\w+)\s*=\s*(.*)$/.exec(line);
        if (!m) throw new Error(`Zeile nicht verstanden: ${line}`);
        [, , extra[m[1]]] = m;
      }
      return req('config.set', {
        ui: {
          ...config.ui, theme: f.theme.value, size: Number(f.size.value) || UI.size, nickcol: Number(f.nickcol.value) || UI.nickcol,
          timeformat: f.timeformat.value || UI.timeformat, times: f.times.checked, users: f.users.checked, notify: f.notify.checked,
        },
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
