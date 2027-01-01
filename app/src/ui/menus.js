// Menüs der normalen Version. Ein Klick auf einen Befehl schreibt ihn in die Textzeile.
// <...> ist ein Platzhalter und wird dort gleich markiert. Per Rechtsklick wird alles ohne Platzhalter sofort gesendet.
// Die Befehle nach Bots und eigene Menüs kommen aus YAML-Dateien im Docker.

const c = (label, cmd) => ({ label, hint: cmd.split(' ')[0], cmd });

export const COMMANDS = {
  channel: [
    c('Channel betreten', '/join <#channel>'), c('Verlassen', '/part'), c('Neu betreten', '/cycle'),
    c('Topic ändern', '/topic <text>'), c('Modi ändern', '/mode <modi>'), c('Einladen', '/invite <nick>'),
    c('Channelliste', '/list'), c('Banliste', '/banlist'),
  ],
  user: [
    c('Privat schreiben', '/query <nick>'), c('Nachricht', '/msg <nick> <text>'), c('Notice', '/notice <nick> <text>'),
    c('Whois', '/whois <nick>'), c('Whowas', '/whowas <nick>'), c('Ping', '/ping <nick>'),
    c('Ignorieren', '/ignore <nick>!*@* ALL'), c('Nicht mehr ignorieren', '/unignore <nick>!*@*'),
  ],
  self: [
    c('Nick ändern', '/nick <nick>'), c('Aktion', '/me <text>'), c('Abwesend', '/away <grund>'), c('Wieder da', '/back'),
  ],
  fish: [
    c('Topic verschlüsselt', '/topic+ <text>'), c('Notice verschlüsselt', '/notice+ <ziel> <text>'), c('Gespeicherte Schlüssel', '/fishlim'),
  ],
  nick: [
    c('Privat schreiben', '/query %s'), c('Whois', '/whois %s %s'), c('Notice', '/notice %s <text>'),
    c('Ping', '/ping %s'), c('Version', '/ctcp %s VERSION'), c('Ignorieren', '/ignore %s!*@* ALL'), c('FiSH-Schlüssel tauschen', '/keyx %s'),
  ],
  op: [
    c('Op geben', '/op %s'), c('Op nehmen', '/deop %s'), c('Voice geben', '/voice %s'), c('Voice nehmen', '/devoice %s'),
    c('Kicken', '/kick %s <grund>'), c('Bannen', '/ban %s'), c('Kicken und bannen', '/kickban %s <grund>'),
  ],
};

export const SLASH = [...new Set(Object.values(COMMANDS).flat().map((x) => x.cmd.split(' ')[0]).concat(
  ['/ctcp', '/discon', '/server', '/newserver', '/say', '/quote', '/clear', '/set', '/lastlog', '/names', '/who', '/allserv',
    '/allchan', '/help', '/close', '/dcc', '/exec', '/quit', '/reconnect', '/wallops', '/echo',
    '/setkey', '/delkey', '/keyx', '/load', '/unload', '/reload', '/np', '/skip', '/prev', '/play', '/pause']))].sort();

// ---------- Menüs aus YAML ----------
/** Setzt %s (Nick) und %c (Channel) ein; ohne Wert bleibt ein Platzhalter zum Ausfüllen. */
export const fill = (cmd, { nick = '', channel = '' } = {}) => cmd.replace(/%[sc]/g,
  (p) => (p === '%s' ? nick || '<nick>' : channel || '<#channel>'));

/** Macht aus den YAML-Einträgen Menüeinträge. put(text, channel, send) schreibt in die Textzeile oder sendet. */
export const entries = (items, put, ctx, channel = '') => items.map((x) => {
  if (x === '-') return '-';
  const at = x.channel || channel;
  return x.items ? { label: x.label, help: x.help, items: entries(x.items, put, ctx, at) }
    : { label: x.label, help: x.help, hint: x.cmd.split(' ').find((w) => w.startsWith('!')) || x.cmd.split(' ')[0], run: () => put(fill(x.cmd, ctx), at, x.send) };
});

const walk = (items) => items.flatMap((x) => (x === '-' ? [] : [x, ...walk(x.items || [])]));
const plain = (nick) => nick.toLowerCase().replace(/_+$/, '');
/** Die Befehle eines Bots, wenn der Nick einer ist. */
export const botItems = (menus, nick) => menus.flatMap((m) => walk(m.items))
  .filter((x) => x.nicks?.some((n) => plain(n) === plain(nick))).flatMap((x) => x.items);
/** Befehle für die Tab-Taste. */
export const words = (menus) => [...new Set(menus.flatMap((m) => walk(m.items)).filter((x) => x.cmd)
  .map((x) => x.cmd.split(' ')[0]).filter((w) => /^[!/]./.test(w)))];
