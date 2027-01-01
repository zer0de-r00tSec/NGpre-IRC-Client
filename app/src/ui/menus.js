// Menüs der normalen Version. Ein Klick auf einen Befehl schreibt ihn in die Textzeile.
// <...> ist ein Platzhalter und wird dort gleich markiert.
// Die Befehle nach Bots folgen in Schritt 3 aus YAML-Dateien.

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
    c('Schlüssel setzen', '/setkey <ziel> cbc:<schlüssel>'), c('Schlüssel löschen', '/delkey <ziel>'),
    c('Schlüssel tauschen', '/keyx <nick>'), c('Gespeicherte Schlüssel', '/fishlim'),
    c('Topic verschlüsselt', '/topic+ <text>'), c('Notice verschlüsselt', '/notice+ <ziel> <text>'),
  ],
  modules: [
    c('Modul laden', '/load <datei.py>'), c('Modul entladen', '/unload <datei.py>'), c('Modul neu laden', '/reload <datei.py>'),
    c('Python-Module', '/py list'), c('Lua-Module', '/lua list'),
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
    '/allchan', '/help', '/close', '/dcc', '/exec', '/quit', '/reconnect', '/wallops', '/echo']))].sort();
