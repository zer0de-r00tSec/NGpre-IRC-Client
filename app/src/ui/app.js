import { $, closeMenus, dialog, el, menuOpen, openMenu, TOUCH } from './dom.js';
import * as D from './dialogs.js';
import { complete, links, parse, sortUsers, strip, time } from './format.js';
import { botItems, entries, COMMANDS, SLASH, words } from './menus.js';
import { announce } from './announce.js';
import { player } from './player.js';
import { statusOf, style } from './style.js';
import { lines as infoLines, SYSINFO } from './sysinfo.js';

const api = window.ngpre;
const { req } = D;
const PAGE = 200;
const KEEP = 1200;            // so viele Zeilen bleiben höchstens im Fenster

const S = {
  buffers: new Map(), servers: new Map(), users: new Map(), menus: new Map(), commands: [], dccs: new Map(), asks: [],
  config: null, active: 0, ui: { ...D.UI }, running: false, version: '',
};
const fail = (e) => note(e.message);
const ask = (op, args) => req(op, args).catch(fail);
const active = () => S.buffers.get(S.active);
const serverOf = (b) => (b?.open ? S.servers.get(b.srv) : null);

// ---------- Anmeldung ----------
const login = $('#login form');
let trust = null;

function showLogin({ text = '', fingerprint, changed, host, port, canRemember } = {}) {
  closeMenus();
  if ($('#dialog').open) $('#dialog').close();
  $('#main').hidden = true;
  $('#login').hidden = false;
  if (host) login.host.value = host;
  if (port) login.port.value = port;
  if (canRemember !== undefined) {
    login.remember.disabled = !canRemember;
    $('#noremember').hidden = canRemember;
  }
  $('#trust').hidden = !fingerprint;
  trust = null;
  if (fingerprint) {
    $('#trust p').textContent = changed
      ? 'Achtung: Das Zertifikat ist ein anderes als beim letzten Mal. Vertraue ihm nur, wenn du den Docker neu eingerichtet hast.'
      : 'Dein Docker hat ein eigenes Zertifikat. Bitte einmal prüfen:';
    $('#trust code').textContent = fingerprint;
    $('#trust button').onclick = () => { trust = fingerprint; login.requestSubmit(); };
  }
  $('#loginerror').textContent = fingerprint ? '' : text;
  (login.host.value ? login.password : login.host).focus();
}

login.addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = $('button.primary', login);
  button.disabled = true;
  $('#loginerror').textContent = '';
  try {
    const r = await api.call('login', {
      host: login.host.value, port: login.port.value, password: login.password.value, remember: login.remember.checked, trust,
    });
    if (r.ok) login.password.value = '';
    else showLogin(r);
  } catch (ex) {
    $('#loginerror').textContent = ex.message;
  }
  button.disabled = false;
});

// ---------- Zustand vom Docker ----------
function applyState(st) {
  const typed = active() && input.value;      // nach einer Unterbrechung soll Getipptes noch da sein
  const typedIn = S.active;
  S.buffers = new Map(st.buffers.map((b) => [b.id, { ...b, open: false, level: b.highlights ? 3 : b.unread ? 2 : 0 }]));
  S.servers = new Map(st.servers.map((s) => [s.srv, s]));
  S.users.clear();
  S.menus = new Map(st.menus.map((m) => [`${m.path}\n${m.label}`, m]));
  S.dccs = new Map(st.dccs.map((d) => [d.id, d]));
  S.running = st.running;
  S.version = st.version;
  S.gateway = st.gateway || '';
  for (const o of st.open) openBuffer(o);
  applyConfig(st.config);
  applyCommands(st.commands || { menus: [], errors: [] });     // fehlt bei älterem Docker
  $('#login').hidden = true;
  $('#main').hidden = false;
  banner();
  const last = S.buffers.get(S.back) || S.buffers.get(S.active) || S.buffers.get(Number(localStorage.active));
  const pick = last?.open ? last : [...S.buffers.values()].filter((b) => b.open)
    .sort((a, b) => (b.kind === 'channel') - (a.kind === 'channel'))[0];
  S.back = last && !last.open ? last.id : 0;     // dorthin zurück, sobald es wieder offen ist
  S.active = 0;
  if (typed && S.buffers.has(typedIn)) S.buffers.get(typedIn).draft = typed;
  else if ((last || pick) && sessionStorage.entwurf) {      // Web-App nach einem Update, siehe bridge.js
    (last || pick).draft = sessionStorage.entwurf;
    sessionStorage.removeItem('entwurf');
  }
  drawTree();
  if (pick) select(pick.id);
  st.asks.forEach(queueAsk);
}

function openBuffer(o) {
  const old = S.buffers.get(o.buffer) || { id: o.buffer, last_read: 0, last_line: 0, unread: 0, highlights: 0, level: 0 };
  S.buffers.set(o.buffer, { ...old, ...o, id: o.buffer, open: true });
}

function applyConfig(config) {
  S.config = config;
  S.ui = { ...D.UI, ...config.ui };
  const root = document.documentElement;
  style.apply();
  const light = S.ui.theme === 'light' || (S.ui.theme === 'auto' && matchMedia('(prefers-color-scheme: light)').matches);
  root.classList.toggle('light', light);
  root.style.setProperty('--size', `${S.ui.size}px`);
  root.style.setProperty('--tree', `${localStorage.tree || 190}px`);
  root.style.setProperty('--users', `${localStorage.users || 150}px`);
  $('#log').classList.toggle('notimes', !S.ui.times);
  drawUsers();
  drawHead();
  player(S.ui.player, { post: () => local('/np'), fail, setup: () => D.settings(S.config, spans, sysinfoSettings) });
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (S.config) applyConfig(S.config); });

const events = {
  state: applyState,
  config: (e) => applyConfig(e.config),
  core(e) {
    S.running = e.running;
    if (e.running) S.version = e.version;
    else {
      S.back = S.active;
      for (const b of S.buffers.values()) b.open = false;
      S.servers.clear(); S.users.clear(); S.menus.clear(); S.dccs.clear();
      drawTree();
    }
    banner();
  },
  'buffer.open': (e) => {
    const fresh = !S.buffers.get(e.buffer)?.open;
    openBuffer(e);
    drawTree();
    if (!active() || (fresh && !active().open) || S.back === e.buffer || S.wanted === e.name.toLowerCase()) {
      S.wanted = null;
      if (S.back === e.buffer) S.back = 0;
      select(e.buffer);
    }
    if (e.buffer === S.active) { drawHead(); loadUsers(); }
  },
  'buffer.close': (e) => {
    const b = S.buffers.get(e.buffer);
    if (!b) return;
    b.open = false;
    S.users.delete(b.id);
    if (S.active === b.id) {
      S.back ||= b.id;
      const next = [...S.buffers.values()].find((x) => x.open && x.network === b.network && x.kind === 'server')
        || [...S.buffers.values()].find((x) => x.open);
      if (next) select(next.id);
    }
    drawTree();
  },
  'buffer.delete': (e) => { S.buffers.delete(e.buffer); drawTree(); },
  line: onLine,
  read(e) {
    const b = S.buffers.get(e.buffer);
    if (!b) return;
    b.last_read = Math.max(b.last_read, e.line);
    if (b.last_read >= b.last_line) { b.unread = 0; b.level = 0; }
    drawTree();
  },
  counter(e) { if (S.buffers.has(e.buffer)) S.buffers.get(e.buffer).counter = e.on; drawTree(); },
  topic: (e) => { S.buffers.get(e.buffer).topic = e.topic; drawHead(); },
  modes: (e) => { S.buffers.get(e.buffer).modes = e.modes; drawHead(); },
  parted: (e) => { S.buffers.get(e.buffer).joined = false; S.users.get(e.buffer)?.clear(); drawUsers(); drawTree(); },
  'user.add': onUser, 'user.update': onUser,
  'user.del': (e) => { S.users.get(e.buffer)?.delete(e.nick); drawUsers(); },
  'user.clear': (e) => { S.users.get(e.buffer)?.clear(); drawUsers(); },
  server: onServer, nick: onServer,
  lag(e) { const s = S.servers.get(e.srv); if (s) { s.lag = e.ms; drawLag(); } },
  modules: () => S.modulesChanged?.(),
  'server.close': (e) => { S.servers.delete(e.srv); drawTree(); },
  clear: (e) => { if (e.buffer === S.active) $('#log').replaceChildren(); },
  input: (e) => { if (e.buffer === S.active) { input.value = e.text; grow(); } },
  focus: (e) => select(e.buffer),
  commands: (e) => applyCommands(e.commands),
  menu: (e) => S.menus.set(`${e.path}\n${e.label}`, e),
  'menu.del': (e) => S.menus.delete(`${e.path}\n${e.label}`),
  message: (e) => note(strip(e.text)),
  open_url: (e) => api.call('link', { url: e.url }),
  open_networks: () => showNetworks(),
  search: (e) => openSearch(e.text || ''),
  ask: queueAsk,
  'ask.done': (e) => { S.asks = S.asks.filter((a) => a.id !== e.id); },
  dcc: (e) => S.dccs.set(e.id, e),
  'dcc.del': (e) => S.dccs.delete(e.id),
  'chanlist.start': () => { S.list = []; S.drawList = null; },
  'chanlist.item': (e) => {
    (S.list ||= []).push(e);
    if (!S.drawList) S.drawList = D.channels(S.list, (name) => insert(`/join ${name}`));
    clearTimeout(S.listTimer);
    S.listTimer = setTimeout(() => S.drawList?.(), 200);
  },
  'chanlist.end': () => { S.drawList?.(); S.list = null; S.drawList = null; },
  flash: () => api.call('flash'), beep: () => {}, typing: () => {}, rawlog: () => {}, logout: () => {},
};
api.onEvent((ev) => {
  if (ev.buffer && ev.ev !== 'buffer.open' && !S.buffers.has(ev.buffer)) return;
  events[ev.ev]?.(ev);
});

function onServer(e) {
  S.servers.set(e.srv, { ...S.servers.get(e.srv), ...e });
  drawTree();
  drawHead();
}

api.onStatus((st) => {
  S.offline = st.state === 'offline';
  if (st.state === 'login') { S.active = 0; showLogin(st); } else banner();
});

function banner() {
  const text = S.offline ? 'Verbindung zum Docker getrennt. Ich versuche es weiter.'
    : S.running ? '' : 'Der IRC-Kern im Docker startet gerade.';
  $('#banner').textContent = text;
  $('#banner').hidden = !text;
  input.disabled = Boolean(S.offline);
}

let noteTimer;
function note(text) {
  $('#banner').textContent = text;
  $('#banner').hidden = false;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(banner, 6000);
}

async function queueAsk(a) {
  S.asks.push(a);
  if (S.asking) return;
  S.asking = true;
  while (S.asks.length) {
    const next = S.asks[0];
    await D.ask(next).catch(fail);      // eslint-disable-line no-await-in-loop -- nacheinander fragen
    S.asks = S.asks.filter((x) => x !== next);
  }
  S.asking = false;
}

// ---------- Baum links ----------
const title = (b) => b.name || b.network || 'NGpre';
const shown = () => {
  const open = [...S.buffers.values()].filter((b) => b.open || b.id === S.active);
  const nets = [...new Set(open.map((b) => b.network))].sort((a, b) => a.localeCompare(b));
  const rank = { server: 0, notices: 1, snotices: 1, channel: 2, query: 3 };
  return nets.flatMap((n) => open.filter((b) => b.network === n)
    .sort((a, b) => rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name)));
};

let treeQueued = false;
/** Zahl der ungelesenen Nachrichten: je Fenster eingestellt, sonst wie für alle. */
const counts = (b) => Boolean(b.counter ?? S.ui.counter);
function drawTree() {
  if (treeQueued) return;
  treeQueued = true;
  requestAnimationFrame(() => {
    treeQueued = false;
    $('#tree').replaceChildren(...shown().map((b) => {
      const srv = serverOf(b);
      const dead = !b.open || (b.kind === 'server' ? b.network && !srv?.connected : !b.joined || !srv?.connected);
      const cls = `button.tab.${b.kind}${b.id === S.active ? '.active' : ''}${dead ? '.closed' : ''}${b.level ? `.l${b.level}` : ''}`;
      return el(cls, {
        role: 'treeitem', title: title(b), onclick: () => { S.back = 0; select(b.id); },
        oncontextmenu: (e) => { e.preventDefault(); openMenu(tabMenu(b), e.clientX, e.clientY); },
      }, b.unread && counts(b) ? el('span.badge', {}, String(b.unread)) : null, title(b));
    }));
  });
}

// ---------- Verlauf ----------
const log = $('#log');
const V = { first: 0, last: 0, older: false, newer: false, busy: false, live: [], run: 0 };
const atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 30;
const day = (ts) => new Date(ts * 1000).toDateString();
const daySep = (ts) => el('div.day', { 'data-day': day(ts) },
  new Date(ts * 1000).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));

function spans(raw) {
  return parse(raw).flatMap((p) => links(p.text).map((part) => {
    const node = el(part.url ? 'a' : 'span', part.url ? { 'data-url': part.url, title: part.url } : {}, part.text);
    if (p.fg) node.style.color = p.fg;
    if (p.bg) node.style.background = p.bg;
    if (p.bold) node.style.fontWeight = 'bold';
    if (p.italic) node.style.fontStyle = 'italic';
    if (p.under || p.strike) node.style.textDecoration = `${p.under ? 'underline ' : ''}${p.strike ? 'line-through' : ''}`;
    return node;
  }));
}

// Nickspalte: so breit wie der längste Nick im Fenster, oder so, wie die Linie gezogen wurde
let widest = 0;
let fitQueued = false;
const columns = () => Number(localStorage.nickcol) || Math.max(6, Math.min(24, widest)) + 1;
function fitColumn() {
  const end = atEnd();
  document.documentElement.style.setProperty('--nickcol', `${columns()}ch`);
  if (end && !V.newer) log.scrollTop = log.scrollHeight;
}
function fit(who) {
  const n = [...strip(who)].length;
  if (n > widest) {
    widest = n;
    if (!fitQueued) { fitQueued = true; requestAnimationFrame(() => { fitQueued = false; fitColumn(); }); }
  }
  return spans(who);
}
const lineAt = () => { const who = log.querySelector('.ln .who'); return who ? who.getBoundingClientRect().right : -99; };
const nearLine = (e) => Math.abs(e.clientX - lineAt()) <= 4;
log.addEventListener('pointermove', (e) => { if (!log.onpointermove) log.classList.toggle('edge', nearLine(e)); });
log.addEventListener('pointerleave', () => { if (!log.onpointermove) log.classList.remove('edge'); });
log.addEventListener('pointerdown', (e) => {
  if (e.button || !nearLine(e)) return;
  e.preventDefault();
  const from = e.clientX;
  const start = columns();
  const ch = (log.querySelector('.ln .who').getBoundingClientRect().width - 10) / start;
  log.setPointerCapture(e.pointerId);
  log.onpointermove = (m) => {
    if (Math.abs(m.clientX - from) < 3 && !log.moved) return;
    log.moved = true;
    localStorage.nickcol = Math.max(4, Math.min(60, start + (m.clientX - from) / ch)).toFixed(1);
    fitColumn();
  };
  log.onpointerup = () => { log.onpointermove = null; log.onpointerup = null; log.onpointercancel = null; log.moved = false; };
  log.onpointercancel = log.onpointerup;
});
log.addEventListener('dblclick', (e) => { if (nearLine(e)) { e.preventDefault(); delete localStorage.nickcol; fitColumn(); } });

function lineEl(ln) {
  const tab = ln.text.indexOf('\t');
  const who = tab < 0 ? '' : ln.text.slice(0, tab);
  const kind = ln.kind || (/^</.test(strip(who)) ? 'say' : '');      // ältere Zeilen nennen ihre Art nicht
  return el(`div.ln${ln.level === 3 ? '.hl' : ''}${kind ? `.k-${kind}` : ''}`, { 'data-id': ln.id, 'data-ts': ln.ts },
    el('time', { title: new Date(ln.ts * 1000).toLocaleString('de-DE') }, time(ln.ts, S.ui.timeformat)),
    el('span.who', {}, fit(who)), el('span.msg', {}, spans(ln.text.slice(tab + 1))));
}

/** Zeilen mit Datumstrennern; prev ist der Tag der Zeile davor. */
function build(lines, prev = null) {
  const frag = document.createDocumentFragment();
  for (const ln of lines) {
    const d = day(ln.ts);
    if (d !== prev) frag.append(daySep(ln.ts));
    prev = d;
    frag.append(lineEl(ln));
  }
  return frag;
}
const lastDay = () => { const n = [...log.querySelectorAll('.ln')].at(-1); return n ? day(Number(n.dataset.ts)) : null; };

async function select(id, around = 0) {
  const old = active();
  const b = S.buffers.get(id);
  if (!b) return;
  if (old) { old.draft = input.value; markRead(); }
  if (S.active !== id) { input.value = b.draft || ''; grow(); }
  S.active = id;
  localStorage.active = S.back || id;
  V.run += 1;
  const { run } = V;
  Object.assign(V, { busy: true, live: [], newer: false });
  drawTree();
  drawHead();
  loadUsers();
  if (b.open) ask('focus', { buffer: id });
  let page;
  try {
    page = around ? await req('history', { buffer: id, before: around + 40, limit: PAGE })
      : await req('history', { buffer: id, limit: PAGE });
  } catch (e) { if (run === V.run) { V.busy = false; fail(e); } return; }
  if (run !== V.run) return;
  widest = 0;
  log.replaceChildren(build(page.lines));
  fitColumn();
  V.first = page.lines[0]?.id || 0;
  V.last = page.lines.at(-1)?.id || 0;
  V.older = page.more;
  V.newer = Boolean(around) && V.last < b.last_line;
  V.busy = false;
  const seen = b.last_read;
  if (!around && seen && seen < V.last && seen >= V.first) {
    [...log.querySelectorAll('.ln')].find((n) => Number(n.dataset.id) > seen)?.before(el('div.mark', {}, 'Neu'));
  }
  flushLive();
  if (around) {
    const hit = log.querySelector(`[data-id="${around}"]`);
    hit?.classList.add('hl');
    hit?.scrollIntoView({ block: 'center' });
  } else {
    log.scrollTop = log.scrollHeight;
  }
  onScroll();
  if (!TOUCH) input.focus();       // am Handy ginge sonst bei jedem Wechsel die Tastatur auf
}

function flushLive() {
  const lines = V.live.filter((l) => l.id > V.last);
  V.live = [];
  if (!lines.length || V.newer) return;
  const stick = atEnd();
  log.append(build(lines, lastDay()));
  V.last = lines.at(-1).id;
  V.first ||= lines[0].id;
  if (stick) {
    trim();
    log.scrollTop = log.scrollHeight;
  }
}

function trim() {
  const all = log.querySelectorAll('.ln');
  if (all.length <= KEEP) return;
  const keep = all[all.length - KEEP + 200];
  while (log.firstChild !== keep) log.firstChild.remove();
  keep.before(daySep(Number(keep.dataset.ts)));
  V.first = Number(keep.dataset.id);
  V.older = true;
}

let liveQueued = false;
function onLine(e) {
  const b = S.buffers.get(e.buffer);
  b.last_line = e.id;
  const here = b.id === S.active;
  if (here) {
    V.live.push(e);
    if (!V.busy && !liveQueued) {
      liveQueued = true;
      requestAnimationFrame(() => { liveQueued = false; if (!V.busy) { flushLive(); onScroll(); } });
    }
  }
  const looking = here && document.hasFocus() && !V.newer && atEnd();
  if (!looking && e.level) {
    if (e.level > b.level) b.level = e.level;
    if (e.level >= 2) b.unread += 1;
    drawTree();
  }
  if (S.ui.notify && !document.hasFocus() && (e.level === 3 || (e.level === 2 && b.kind === 'query'))) {
    const [who, ...rest] = strip(e.text).split('\t');
    const n = new Notification(`${b.network || 'NGpre'}${b.kind === 'channel' ? ` ${b.name}` : ''}`, {
      body: `${bareNick(who)} - ${rest.join(' ')}`.slice(0, 250), silent: false,
    });
    n.onclick = () => { window.focus(); select(b.id); };
    api.call('flash');
  }
}

async function loadMore(older) {
  if (V.busy || !(older ? V.older : V.newer)) return;
  V.busy = true;
  const { run } = V;
  const page = await req('history', { buffer: S.active, limit: PAGE, ...(older ? { before: V.first } : { after: V.last }) }).catch(() => null);
  if (run !== V.run) return;
  V.busy = false;
  if (!page) return;
  const { lines } = page;
  if (older) {
    V.older = page.more && lines.length > 0;
    if (lines.length) {
      const from = log.scrollHeight - log.scrollTop;      // gleiche Stelle halten
      const head = log.firstChild;
      if (head?.dataset?.day === day(lines.at(-1).ts)) head.remove();
      log.prepend(build(lines));
      V.first = lines[0].id;
      log.scrollTop = log.scrollHeight - from;
    }
  } else {
    V.newer = page.more;
    if (lines.length) { log.append(build(lines, lastDay())); V.last = lines.at(-1).id; }
    if (!V.newer) flushLive();
  }
  onScroll();
}

let readTimer;
let pendingRead = null;
function onScroll() {
  $('#tobottom').hidden = atEnd() && !V.newer;
  if (log.scrollTop < 300) loadMore(true);
  if (V.newer && atEnd()) loadMore(false);
  const b = active();
  if (b && !V.newer && !V.busy && document.hasFocus() && atEnd() && b.last_line && (b.last_read < b.last_line || b.level)) {
    clearTimeout(readTimer);
    pendingRead = { buffer: b.id, line: V.last };
    readTimer = setTimeout(markRead, 300);
  }
}
/** Meldet, was zu sehen war; beim Fensterwechsel sofort. */
function markRead() {
  clearTimeout(readTimer);
  if (pendingRead && !S.offline) req('read', pendingRead).catch(() => {});
  pendingRead = null;
}
log.addEventListener('scroll', onScroll, { passive: true });
window.addEventListener('focus', onScroll);
window.addEventListener('resize', onScroll);
$('#tobottom').addEventListener('click', () => { if (V.newer) select(S.active); else log.scrollTop = log.scrollHeight; });
log.addEventListener('click', (e) => {
  const { url } = e.target.dataset;
  if (url) api.call('link', { url });
});
log.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const picked = String(getSelection());
  const { url } = e.target.dataset;
  const line = e.target.closest('.ln');
  const who = line && bareNick($('.who', line).textContent);
  const known = who && S.users.get(S.active)?.has(who);
  openMenu([
    { label: 'Kopieren', off: !picked && !line, run: () => api.call('copy', { text: picked || line.innerText.replace(/\n/g, ' ') }) },
    ...(url ? [{ label: 'Adresse öffnen', run: () => api.call('link', { url }) }, { label: 'Adresse kopieren', run: () => api.call('copy', { text: url }) }] : []),
    { label: 'Danach suchen', off: !picked, run: () => openSearch(picked) },
    ...(known ? ['-', { label: who, items: nickMenu(who) }] : []),
    '-', ...yaml('text').map((m) => ({ label: m.menu, items: put(m.items, '', true) })),
    { label: 'Channel', items: cmds('channel', '', true) }, { label: 'FiSH', items: fishMenu() },
  ], e.clientX, e.clientY);
});

// ---------- Suche ----------
const searchBox = $('#search');
const searchInput = $('input[type=search]', searchBox);
function openSearch(text = '') {
  searchBox.hidden = false;
  searchInput.value = text;
  searchInput.focus();
  if (text) runSearch();
}
async function runSearch(before = 0) {
  const text = searchInput.value.trim();
  if (!text) return;
  V.run += 1;
  const { run } = V;
  Object.assign(V, { busy: true, older: false, newer: true });
  const here = $('input[type=checkbox]', searchBox).checked;
  const r = await ask('search', { text, buffer: here ? S.active : 0, before });
  if (!r || run !== V.run) return;
  if (!before) log.replaceChildren();
  $('.note', log)?.remove();
  for (const ln of r.lines) {
    const node = lineEl(ln);
    node.classList.add('hit');
    const b = S.buffers.get(ln.buffer);
    node.title = `${b ? title(b) : ''}, ${new Date(ln.ts * 1000).toLocaleString('de-DE')}`;
    node.addEventListener('click', () => { searchBox.hidden = true; select(ln.buffer, ln.id); });
    log.append(node);
  }
  log.append(el('div.note', {}, r.next ? el('button', { onclick: () => runSearch(r.next) }, 'Weiter suchen')
    : log.querySelector('.ln') ? 'Keine weiteren Treffer.' : 'Nichts gefunden.'));
}
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); runSearch(); }
  if (e.key === 'Escape') closeSearch();
});
function closeSearch() { searchBox.hidden = true; select(S.active); }
$('[data-do=close]', searchBox).addEventListener('click', closeSearch);

// ---------- Kopfzeile und Nickliste ----------
function drawHead() {
  const b = active();
  if (!b) return;
  const srv = serverOf(b);
  const head = $('#topic');
  head.replaceChildren(...(b.topic ? spans(b.topic) : [el('span.hint', {}, b.kind === 'server' ? srv?.host || title(b) : title(b))]));
  head.title = strip(b.topic || '') + (b.modes ? `\n${b.modes}` : '');
  $('#nick').textContent = srv?.nick || S.config?.identity.nick || '';
  document.title = `${title(b)} - NGpre-IRC-Client`;
  drawModes(b, srv);
  drawLag();
}

const MODES = {
  n: 'Keine Nachrichten von außen', t: 'Topic nur durch Ops', m: 'Moderiert', s: 'Geheim', p: 'Privat', i: 'Nur mit Einladung', k: 'Schlüssel', l: 'Nutzerzahl begrenzt',
  c: 'Keine Farben', C: 'Keine CTCPs', D: 'Joins erst zeigen, wenn jemand schreibt', d: 'Es gibt noch verborgene Joins', f: 'Flutschutz', F: 'Flutschutz-Profil', G: 'Schimpfwörter filtern', H: 'Verlauf für neue Nutzer',
  K: 'Kein /knock', L: 'Umleitung, wenn voll', M: 'Schreiben nur mit Registrierung oder Voice', N: 'Keine Nickwechsel', O: 'Nur IRC-Operatoren', P: 'Dauerhaft', Q: 'Keine Kicks', r: 'Registriert', R: 'Betreten nur mit Registrierung',
  S: 'Farben entfernen', T: 'Keine Notices', V: 'Keine Einladungen', z: 'Nur mit TLS', Z: 'Alle nutzen TLS',
};
const COMMON = 'ntmsipkl';            // immer zu sehen, andere nur wenn gesetzt
const FIXED = 'drZ';                 // setzt nur der Server
/** Alle Modi, die der Server kennt, als [Buchstabe, Art]; Art B braucht immer einen Wert, C nur beim Setzen. */
function knownModes(srv, on) {
  const [, b = 'k', c = 'l', d = 'imnpst'] = (srv?.chanmodes || '').split(',').length > 3 ? srv.chanmodes.split(',') : [];
  const all = new Map([[b, 'B'], [c, 'C'], [d, 'D']].flatMap(([set, kind]) => [...set].map((m) => [m, kind])));
  for (const m of on) if (!all.has(m)) all.set(m, 'D');
  const order = Object.keys(MODES);
  const rank = (m) => (order.includes(m) ? order.indexOf(m) : 99);
  return [...all].sort(([x], [y]) => rank(x) - rank(y));
}
function drawModes(b, srv) {
  const bar = $('#modes');
  bar.hidden = !S.ui.modes || b.kind !== 'channel' || !b.joined;
  if (bar.hidden) return;
  const on = new Set((b.modes || '').split(' ')[0].replace('+', ''));
  const op = /[~&@%!.]/.test(S.users.get(b.id)?.get(srv?.nick)?.prefix || '');
  const all = knownModes(srv, on);
  const key = JSON.stringify([b.id, op, [...on], all]);
  if (bar.key === key) return;
  bar.key = key;
  const shown = ([m]) => on.has(m) || COMMON.includes(m);
  const rest = all.filter((mode) => !shown(mode) && !FIXED.includes(mode[0]));
  const more = el('button', {
    type: 'button', title: 'Weitere Modi setzen', 'aria-haspopup': 'menu',
    onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(rest.map(([m, kind]) => ({ label: `+${m}  ${MODES[m] || 'Eigener Modus des Servers'}`, run: () => setMode(b, m, true, kind) })), r.left, r.bottom); },
  }, '…');
  bar.replaceChildren(el('span.hint', {}, 'Modi'), ...all.filter(shown).map(([m, kind]) => {
    const fixed = FIXED.includes(m);
    return el(`button${on.has(m) ? '.on' : ''}`, {
      type: 'button', disabled: !op || fixed, title: `+${m}: ${MODES[m] || 'Eigener Modus des Servers'}${fixed ? ' (setzt der Server)' : op ? '' : ' (ändern nur als Op)'}`, 'aria-pressed': String(on.has(m)),
      onclick: () => setMode(b, m, !on.has(m), kind),
    }, m);
  }), ...(op && rest.length ? [more] : []));
}
async function setMode(b, m, on, kind) {
  let value = '';
  if (kind === 'B' || (kind === 'C' && on)) {
    const field = el('input', { type: m === 'l' ? 'number' : 'text', min: 1, required: true });
    if (!await dialog({ title: `+${m} ${MODES[m] || ''} in ${b.name}`, body: D.field(m === 'l' ? 'Höchstens so viele Nutzer' : m === 'k' ? (on ? 'Neuer Schlüssel' : 'Jetziger Schlüssel') : 'Wert', field), okText: on ? 'Setzen' : 'Entfernen' })) return;
    value = ` ${field.value.trim()}`;
  }
  ask('input', { buffer: b.id, text: `/mode ${b.name} ${on ? '+' : '-'}${m}${value}` });
}
function drawLag() {
  const srv = serverOf(active());
  const box = $('#lag');
  box.hidden = S.ui.lag === 'off' || !srv?.connected;
  if (box.hidden) return;
  const ms = srv.lag;
  const known = ms > 0;
  $('span', box).textContent = S.ui.lag === 'bar' ? '' : `Lag ${known ? (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`) : '–'}`;
  $('i', box).hidden = S.ui.lag === 'text';
  $('b', box).style.width = `${known ? Math.max(4, Math.min(100, Math.sqrt(ms / 3000) * 100)) : 0}%`;
  box.className = ms > 1500 ? 'bad' : ms > 500 ? 'warn' : '';
  box.title = known ? `Antwortzeit des IRC-Servers: ${ms} ms` : 'Noch nicht gemessen';
}
const bareNick = (who) => strip(who).replace(/^[<*\s@%+&~-]+|[>\s]+$/g, '');
$('#topic').addEventListener('click', (e) => { const { url } = e.target.dataset; if (url) api.call('link', { url }); });
$('#topic').addEventListener('dblclick', () => { const b = active(); if (b?.kind === 'channel') insert(`/topic ${strip(b.topic || '')}`); });

async function loadUsers() {
  const b = active();
  if (b?.kind === 'channel' && b.open && !S.users.has(b.id)) {
    const users = new Map();
    S.users.set(b.id, users);
    const r = await req('users', { buffer: b.id }).catch(() => null);
    r?.users.forEach((u) => { if (!users.has(u.nick)) users.set(u.nick, u); });
  }
  drawUsers();
}
function onUser(e) {
  const { ev, buffer, ...user } = e;
  S.users.get(buffer)?.set(user.nick, user);
  if (buffer === S.active) drawUsers();
}

let usersQueued = false;
let selNick = '';
function drawUsers() {
  if (usersQueued) return;
  usersQueued = true;
  requestAnimationFrame(() => {
    usersQueued = false;
    const b = active();
    const on = S.ui.users && b?.kind === 'channel';
    $('#users').classList.toggle('off', !on);
    if (b) drawModes(b, serverOf(b));
    if (!on) return;
    const list = sortUsers(S.users.get(b.id)?.values() || [], serverOf(b)?.nick_prefixes);
    const ops = list.filter((u) => u.prefix && !'+%'.includes(u.prefix)).length;
    $('#usercount').textContent = `${list.length} Nutzer, ${ops} Ops`;
    $('#userlist').replaceChildren(...list.map((u) => el(`button.user.${statusOf(u.prefix)}${u.away ? '.away' : ''}${u.nick === selNick ? '.sel' : ''}`, {
      'data-nick': u.nick, role: 'option', title: u.host ? `${u.nick}!${u.host}` : u.nick,
    }, el('b', {}, u.prefix || ''), u.nick)));
  });
}
const userlist = $('#userlist');
const pickUser = (e) => {
  const nick = e.target.closest('.user')?.dataset.nick;
  if (!nick) return null;
  selNick = nick;
  userlist.querySelectorAll('.user').forEach((n) => n.classList.toggle('sel', n.dataset.nick === nick));
  return nick;
};
userlist.addEventListener('click', pickUser);
userlist.addEventListener('dblclick', (e) => { const nick = pickUser(e); if (nick) { S.wanted = nick.toLowerCase(); send(`/query ${nick}`); } });
userlist.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const nick = pickUser(e);
  if (nick) openMenu([{ title: nick }, ...nickMenu(nick)], e.clientX, e.clientY);
});

// ---------- Menüs ----------
/** Schreibt einen Befehl in die Textzeile und markiert den ersten Platzhalter. */
function insert(text) {
  input.value = text;
  grow();
  input.focus();
  const m = /<[^>]+>/.exec(text);
  if (m) input.setSelectionRange(m.index, m.index + m[0].length);
  else input.setSelectionRange(text.length, text.length);
}
/** Vollständige Befehle sofort senden, sonst zum Ausfüllen in die Textzeile. */
function fire(text) {
  if (/<[^>]+>/.test(text)) { insert(text); return; }
  const query = /^\/query (\S+)$/.exec(text);
  if (query) S.wanted = query[1].toLowerCase();
  if (!local(text)) send(text);
}
const cmds = (group, nick = '', now = Boolean(nick)) => COMMANDS[group].map(({ label, hint, cmd }) => ({
  label, hint, run: () => (now ? fire : insert)(cmd.replaceAll('%s', nick)),
}));

const SPOTIFY = [['Was läuft gerade (sendet an den Channel)', '/np'], ['Weiter', '/play'], ['Pause', '/pause'], ['Nächster Titel', '/skip'], ['Voriger Titel', '/prev']];
/** Spotify läuft auf diesem Rechner und nicht im Docker, darum führt die App diese Befehle selbst aus. */
function spotify(what) {
  const buffer = S.active;
  const run = what === 'np' ? api.call('spotify', { what: 'now', source: localStorage.player || '' }).then((now) => {
    if (!now.title) throw new Error(now.text || 'Spotify spielt gerade nichts.');
    return req('input', { buffer, ...announce(S.ui.np, now) });
  }) : api.call('spotify', { what, source: localStorage.player || '' });
  run.catch(fail);
}
const loadInfo = (from) => (from === 'docker' ? req('sysinfo').then((r) => r.info) : api.call('sysinfo'));
async function sendInfo(list, open) {
  const b = active();
  if (open && !['channel', 'query'].includes(b?.kind)) throw new Error('Dafür muss ein Channel oder eine Unterhaltung offen sein.');
  for (const text of list) await req('input', open ? { buffer: b.id, text, plain: true } : { buffer: b.id, text: `/echo ${text}` });
}
const sysinfoSettings = () => D.sysinfo(S.config, { spans, load: loadInfo, version: () => S.appVersion });
/** Menüs und Module aus einem Paket in den Docker legen. */
async function install() {
  try {
    const pack = await api.call('pack.pick');
    if (!pack) return;
    const [menus, addons] = [Object.keys(pack.menus), Object.keys(pack.addons)];
    const ok = await dialog({
      title: pack.name, okText: 'Installieren',
      body: [el('p', {}, `${menus.length} Menüdateien, ${addons.length} Module${addons.length ? `: ${addons.join(', ')}` : ''}`),
        el('p.hint', {}, 'Dateien mit gleichem Namen werden ersetzt. Module dürfen im Docker alles, installiere nur Pakete, die du kennst.')],
      ok: () => D.req('pack.add', { buffer: S.active, menus: pack.menus, addons: pack.addons }),
    });
    if (!ok) return;
    // Der Docker lädt die Module selbst; hier nur nachsehen, ob sie wirklich laufen
    let missing = addons;
    for (let i = 0; i < 20 && missing.length; i += 1) {
      await new Promise((r) => { setTimeout(r, 250); });
      const on = new Set((await req('modules')).modules.map((m) => m.file));
      missing = addons.filter((file) => !on.has(file));
    }
    if (missing.length) throw new Error(`Menüs installiert, aber nicht geladen: ${missing.join(', ')}. Der Grund steht im Server-Fenster.`);
    note('Erweiterung installiert.');
  } catch (ex) { fail(ex); }
}
function sysinfo(args) {
  const want = args.toLowerCase().split(/\s+/);
  const pref = { ...SYSINFO, ...S.ui.sysinfo };
  const open = !want.includes('-e') && ['channel', 'query'].includes(active()?.kind);
  loadInfo(want.includes('docker') ? 'docker' : want.includes('pc') ? 'pc' : pref.from).then((i) => sendInfo(infoLines(i, pref, S.appVersion), open)).catch(fail);
}
/** Befehle, die diesen Rechner betreffen und darum nicht an den Docker gehen. */
function local(text) {
  const [, cmd, args = ''] = /^\/(np|skip|prev|play|pause|sysinfo)(?:\s+(.*))?$/is.exec(text.trim()) || [];
  if (!cmd) return false;
  if (cmd.toLowerCase() === 'sysinfo') sysinfo(args.trim()); else spotify(cmd.toLowerCase());
  return true;
}

function fishMenu() {
  const b = active();
  const key = { label: 'Schlüssel setzen', hint: '/setkey', run: () => insert(`/setkey ${b?.name || '<ziel>'} cbc:<schlüssel>`) };
  const del = { label: 'Schlüssel löschen', hint: '/delkey', run: () => insert(`/delkey ${b?.name || '<ziel>'}`) };
  const swap = (nick) => ({ label: nick, run: () => fire(`/keyx ${nick}`) });
  const me = serverOf(b)?.nick;
  const others = sortUsers(S.users.get(b?.id)?.values() || []).map((u) => u.nick).filter((n) => n !== me);
  return [b?.kind === 'query' ? { ...swap(b.name), label: `Schlüssel tauschen mit ${b.name}`, hint: '/keyx' }
    : { label: 'Schlüssel tauschen mit', items: others.slice(0, 300).map(swap) }, key, del, '-', ...cmds('fish', '', true)];
}
// Menüs aus YAML
const yaml = (place) => S.commands.filter((m) => m.where.includes(place));
const put = (items, nick = '', now = Boolean(nick)) => entries(items, (text, channel, sendNow) => {
  // Bot-Befehle gehören in einen Channel: vom Server-Fenster aus dorthin wechseln
  const to = active()?.kind === 'server' && channel
    && [...S.buffers.values()].find((b) => b.open && b.joined && b.name.toLowerCase() === channel.toLowerCase());
  if (to) select(to.id);
  // Rechtsklick sendet sofort; send in der YAML-Datei entscheidet sonst
  if (sendNow ?? now) fire(text); else insert(text);
}, { nick, channel: active()?.kind === 'channel' ? active().name : '' });
function applyCommands({ menus, errors }) {
  S.commands = menus;
  drawMenubar();
  if (errors.length) fail(new Error(`Menü übersprungen. ${errors.join(' | ')}`));
}
const scriptMenu = (test, nick = '') => [...S.menus.values()].filter((m) => m.cmd && test(m)).map((m) => ({
  label: m.cmd === 'SYSINFO' ? 'Systeminfo' : m.label.replaceAll('_', ''), check: m.state, off: !m.enable, run: m.cmd === 'SYSINFO' ? () => sysinfo('') : () => fire(`/${m.cmd.replaceAll('%s', nick)}`),
}));
const isNickMenu = (m) => m.path.startsWith('$NICK');
function nickMenu(nick) {
  const scripts = scriptMenu(isNickMenu, nick);
  const bot = botItems(S.commands, nick);
  return [...(bot.length ? [{ label: 'Befehle des Bots', items: put(bot, nick) }, '-'] : []),
    ...cmds('nick', nick), '-', { label: 'Channel-Rechte', items: cmds('op', nick) },
    ...yaml('nick').map((m) => ({ label: m.menu, items: put(m.items, nick) })),
    ...(scripts.length ? [{ label: 'Skripte', items: scripts }] : [])];
}
function tabMenu(b) {
  const srv = serverOf(b);
  const others = [...S.buffers.values()].some((x) => x.open && x.srv === b.srv && x.id !== b.id);
  const put = (text) => { select(b.id); insert(text); };
  return [
    { title: title(b) },
    ...(b.kind === 'server' && b.network ? [srv?.connected || srv?.connecting
      ? { label: 'Trennen', run: () => ask('disconnect', { network: b.network }) }
      : { label: 'Verbinden', run: () => ask('connect', { network: b.network }) }] : []),
    ...(b.kind === 'channel' ? [b.joined
      ? { label: 'Verlassen', hint: '/part', run: () => put(`/part ${b.name}`) }
      : { label: 'Betreten', hint: '/join', run: () => put(`/join ${b.name}`) }] : []),
    { label: 'Im Verlauf suchen', run: () => { select(b.id); openSearch(); } },
    { label: 'Als gelesen markieren', run: () => ask('read', { buffer: b.id, line: b.last_line }) },
    { label: 'Ungelesene zählen', check: counts(b), help: 'Nur für dieses Fenster. Für alle: Ansicht > Ungelesene zählen',
      run: () => { const on = !counts(b); ask('counter', { buffer: b.id, on: on === S.ui.counter ? null : on }); } },
    '-', { label: 'Schließen', off: !b.open || (b.kind === 'server' && others), run: () => ask('close', { buffer: b.id }) },
  ];
}

const takeOver = () => D.takeOver().then((text) => { if (text) note(text); }).catch(fail);
const showNetworks = () => D.networks(S.config, (network) => ask('connect', { network }));
function toggle(key) { ask('config.set', { ui: { ...S.config.ui, [key]: !S.ui[key] } }); }
const MENUBAR = [
  ['NGpre', () => [
    { label: 'Netze', hint: 'Strg+S', run: showNetworks },
    { label: 'Aus anderem Client übernehmen …', help: 'ZoiteChat, HexChat, XChat, mIRC, irssi, WeeChat', run: takeOver },
    '-',
    { label: 'Docker-Passwort ändern', run: D.password },
    { label: 'Abmelden', run: () => api.call('logout', {}) },
    { label: 'Alle Geräte abmelden', run: async () => { if (await confirm('Alle Geräte abmelden?', 'IRC bleibt verbunden. Jede App muss sich neu anmelden.')) api.call('logout', { all: true }); } },
    '-', { label: 'Beenden', run: () => api.call('quit') }]],
  ['Ansicht', () => [
    { label: 'Nickliste', check: S.ui.users, run: () => toggle('users') },
    { label: 'Channelmodi', check: S.ui.modes, run: () => toggle('modes') },
    { label: 'Ungelesene zählen', check: S.ui.counter, run: () => toggle('counter') },
    { label: 'Laganzeige', check: S.ui.lag !== 'off', run: () => ask('config.set', { ui: { ...S.config.ui, lag: S.ui.lag === 'off' ? 'both' : 'off' } }) },
    { label: 'Spotify-Player', check: S.ui.player, run: () => toggle('player') },
    { label: 'Uhrzeit', check: S.ui.times, run: () => toggle('times') },
    '-', { label: 'Im Verlauf suchen', hint: 'Strg+F', run: () => openSearch() },
    { label: 'Alte Verläufe', run: () => D.archive(S.buffers, select) }, { label: 'DCC', run: () => D.dccs(S.dccs) }]],
  ['Server', () => [
    ...(S.config?.networks || []).map((n) => {
      const on = [...S.servers.values()].some((s) => s.network === n.name && (s.connected || s.connecting));
      return { label: `${n.name} ${on ? 'trennen' : 'verbinden'}`, run: () => ask(on ? 'disconnect' : 'connect', { network: n.name }) };
    }), '-', { label: 'Netze bearbeiten', run: showNetworks }]],
  ['Channel', () => cmds('channel')],
  ['Nutzer', () => [...cmds('self'), '-', { label: 'Systeminfo', hint: '/sysinfo', run: () => sysinfo('') }, { label: 'Spotify', items: SPOTIFY.map(([label, cmd]) => ({ label, hint: cmd, run: () => fire(cmd) })) }]],
  ['Einstellungen', () => {
    const own = scriptMenu((m) => !isNickMenu(m));
    return [
      { label: 'Allgemein …', run: () => D.settings(S.config, spans, sysinfoSettings) },
      { label: 'Farben, Schrift und Hintergrund …', run: () => D.look(S.config) },
      { label: 'FiSH-Schlüssel …', run: () => D.fish(S, { run: (text) => send(text), nicks: allNicks }) },
      { label: 'Systeminfo …', run: sysinfoSettings },
      '-', { label: 'Module verwalten …', run: showModules },
      { label: 'Erweiterung installieren …', help: 'Menüs und Module aus einer .ngpre-paket-Datei', run: install },
      { label: 'Menüs und Module neu laden', help: 'Liest die Menüdateien neu und lädt neue Module aus data/addons', run: () => ask('menus.reload', { buffer: S.active }) },
      ...(own.length ? ['-', { title: 'Befehle der Module' }, ...own] : [])];
  }],
  ['Hilfe', () => [
    { label: 'Alle Befehle anzeigen', hint: '/help', help: 'Nur du siehst die Ausgabe', run: () => send('/help') },
    { label: 'Hilfe zu einem Befehl', hint: '/help <befehl>', run: () => insert('/help <befehl>') },
    { label: 'Projektseite', run: () => api.call('link', { url: 'https://github.com/zer0de-r00tSec/NGpre-IRC-Client' }) },
    { label: 'Über', run: about }]],
];
const allNicks = () => [...new Set([...S.users.values()].flatMap((u) => [...u.keys()]))];
const showModules = () => D.modules(S, { run: (text) => send(text), scripts: () => scriptMenu((m) => !isNickMenu(m)) });
const about = () => dialog({
  title: 'NGpre-IRC-Client', okText: null, cancelText: 'Schließen',
  // Das Bild ist app/build/icon.png, dieselbe Datei wie für die Programme
  body: [el('div.about', {}, el('img', { src: '../../build/icon.png', alt: '' }), el('p', {}, `App ${S.appVersion}, Docker ${S.gateway || 'älter als 0.3'}`)),
    el('p.hint', {}, `Eigener Fork: Der IRC-Kern stammt von ZoiteChat ${S.version} (Nachfolger von HexChat und XChat). Lizenz: GPL 2.0 oder neuer, ohne Gewährleistung.`),
    el('div.buttons', {}, ['https://github.com/zer0de-r00tSec/NGpre-IRC-Client', 'https://github.com/ZoiteChat/zoitechat'].map((url, i) => el('button', { type: 'button', onclick: () => api.call('link', { url }) }, i ? 'ZoiteChat' : 'Quelltext')))],
});
const confirm = (head, text) => dialog({ title: head, body: el('p', {}, text), okText: 'Ja' });
function drawMenubar() {
  closeMenus();
  const extra = new Map();
  for (const m of yaml('bar')) extra.set(m.menu, [...(extra.get(m.menu) || []), ...m.items]);
  const own = [...extra.keys()].filter((name) => !MENUBAR.some(([label]) => label === name));
  const all = MENUBAR.map(([label, items]) => [label, extra.has(label) ? () => [...items(), '-', ...put(extra.get(label))] : items]);
  all.splice(-2, 0, ...own.map((name) => [name, () => put(extra.get(name))]));   // vor Einstellungen und Hilfe
  $('#menubar').replaceChildren(...all.map(([label, items]) => {
    const show = (e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(items(), r.left, r.bottom, { by: e.currentTarget }); };
    return el('button', {
      type: 'button', role: 'menuitem', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
      onclick: (e) => { if (e.currentTarget.getAttribute('aria-expanded') === 'true') closeMenus(); else show(e); },
      onmouseenter: (e) => { if (menuOpen() && $('#menubar [aria-expanded=true]')) show(e); },
    }, label);
  }));
}

// ---------- Textzeile ----------
const input = $('#input');
function grow() {
  input.style.height = 'auto';
  input.style.height = `${input.scrollHeight + 2}px`;
}
input.addEventListener('input', grow);

async function send(text, plain = false) {
  const b = active();
  if (!b) return false;
  return (await ask('input', { buffer: b.id, text, plain })) !== undefined;
}

async function submit() {
  const b = active();
  const text = input.value.replace(/\n+$/, '');
  if (!b || !text.trim() || S.offline) return;
  if (local(text)) { input.value = ''; grow(); return; }
  const count = text.split('\n').length;
  if (count > 4 && !await confirm('Mehrere Zeilen senden?', `${count} Zeilen werden einzeln gesendet.`)) return;
  const m = /^\/(?:join|query|j|q)\s+([^\s,]+)/i.exec(text);
  if (m) S.wanted = m[1].toLowerCase();
  if (!await send(text)) return;
  b.sent = [...(b.sent || []), text].slice(-100);
  b.at = b.sent.length;
  if (S.active === b.id) { input.value = ''; grow(); } else b.draft = '';
  if (V.newer) select(S.active); else log.scrollTop = log.scrollHeight;
}

let tabs = null;
input.addEventListener('keydown', (e) => {
  const b = active();
  if (e.key !== 'Tab') tabs = null;
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    submit();
  } else if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    if (!tabs) {
      const upto = input.value.slice(0, input.selectionStart);
      const word = /\S*$/.exec(upto)[0];
      const found = complete(word, {
        nicks: sortUsers(S.users.get(S.active)?.values() || []).map((u) => u.nick).concat(b?.kind === 'query' ? [b.name] : []),
        channels: [...S.buffers.values()].filter((x) => x.kind === 'channel' && x.open).map((x) => x.name),
        commands: [...SLASH, ...words(S.commands)], first: word.length === upto.length,
      });
      if (!found.length) return;
      tabs = { found, at: -1, from: upto.length - word.length, rest: input.value.slice(input.selectionStart) };
    }
    tabs.at = (tabs.at + (e.shiftKey ? tabs.found.length - 1 : 1)) % tabs.found.length;
    const word = tabs.found[tabs.at];
    input.value = input.value.slice(0, tabs.from) + word + tabs.rest;
    input.setSelectionRange(tabs.from + word.length, tabs.from + word.length);
  } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && b?.sent && !input.value.slice(0, -1).includes('\n')) {
    e.preventDefault();
    if (b.at === b.sent.length) b.typed = input.value;
    b.at = Math.max(0, Math.min(b.sent.length, b.at + (e.key === 'ArrowUp' ? -1 : 1)));
    input.value = b.sent[b.at] ?? b.typed ?? '';
    grow();
  }
});
$('#entry').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
$('#nick').addEventListener('click', () => insert(`/nick ${$('#nick').textContent}`));

document.addEventListener('keydown', (e) => {
  if ($('#main').hidden || $('#dialog').open) return;
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'PageUp' || e.key === 'PageDown') {
    if (mod) {
      const all = shown();
      const at = all.findIndex((b) => b.id === S.active) + (e.key === 'PageUp' ? -1 : 1);
      select(all[(at + all.length) % all.length].id);
    } else log.scrollBy(0, (e.key === 'PageUp' ? -0.9 : 0.9) * log.clientHeight);
    e.preventDefault();
  } else if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); openSearch(); }
  else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); showNetworks(); }
  else if (mod && e.key === 'End') log.scrollTop = log.scrollHeight;
});

// ---------- Breite der Seitenleisten ----------
document.querySelectorAll('.grip').forEach((grip) => grip.addEventListener('pointerdown', (e) => {
  const { pane } = grip.dataset;
  const start = $(`#${pane}`).offsetWidth;
  const from = e.clientX;
  grip.setPointerCapture(e.pointerId);
  grip.onpointermove = (m) => {
    const w = Math.max(90, Math.min(420, start + (m.clientX - from) * (pane === 'tree' ? 1 : -1)));
    document.documentElement.style.setProperty(`--${pane}`, `${w}px`);
    localStorage[pane] = w;
  };
  grip.onpointerup = () => { grip.onpointermove = null; onScroll(); };
}));

// ---------- Start ----------
const info = await api.call('start');
S.appVersion = info.version;
style.start(info);
if (info.state === 'login') showLogin(info);
else if (info.state === 'offline') {
  $('#main').hidden = false;
  S.offline = true;
  banner();
}
