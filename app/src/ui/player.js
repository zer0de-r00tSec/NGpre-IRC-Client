// Kleiner Spotify-Player oben rechts, mit Karte beim Darüberfahren.
import { $, el } from './dom.js';
import { clock } from './announce.js';

const api = window.ngpre;
let on = false;
let now = null;
let why = null;         // {text, players}, wenn nichts zu zeigen ist
const source = () => localStorage.player || '';
let at = 0;             // wann now gelesen wurde
let timer = null;
let card = null;
let leave = null;
let hooks = {};

const position = () => Math.min(now.length || Infinity, now.position + (now.playing ? (Date.now() - at) / 1000 : 0));
const button = (sign, label, fn) => el('button', { type: 'button', title: label, 'aria-label': label, onclick: fn }, sign);
const keys = () => [button('⏮', 'Voriger Titel', () => act('prev')), button(now.playing ? '⏸' : '▶', now.playing ? 'Pause' : 'Weiter', () => act(now.playing ? 'pause' : 'play')),
  button('⏭', 'Nächster Titel', () => act('skip'))];

async function act(what) {
  try {
    await api.call('spotify', { what, source: source() });
    if (what === 'play' || what === 'pause') { now.position = position(); at = Date.now(); now.playing = what === 'play'; draw(); }
  } catch (ex) { hooks.fail(ex); }
  plan(500);
}
function plan(ms) { clearTimeout(timer); if (on) timer = setTimeout(poll, ms); }
async function poll() {
  if (document.hidden) { plan(2000); return; }
  let next = null;
  try { next = await api.call('spotify', { what: 'now', source: source() }); } catch { /* läuft nicht */ }
  if (!on) return;
  now = next?.title ? next : null;
  why = now ? null : { text: next?.found ? 'Spotify ist offen, es läuft gerade kein Titel.' : next?.text || 'Spotify läuft auf diesem Rechner nicht.', players: next?.found ? [] : next?.players || [] };
  at = Date.now();
  draw();
  plan(!now || now.slow ? 10000 : 3000);
}

function draw() {
  const box = $('#player');
  box.hidden = !on || (!now && !why);
  if (box.hidden) { hide(); return; }
  if (!now) {
    box.className = 'off';
    if (box.key !== 'off') { box.key = 'off'; box.replaceChildren(el('div.song', {}, '♫', el('span', {}, 'Spotify'))); }
    if (card) fill();
    return;
  }
  const text = [now.artist, now.title].filter(Boolean).join(' – ');
  box.className = now.playing ? '' : 'paused';
  const key = JSON.stringify([text, now.playing, now.art.length]);
  if (box.key !== key) {
    box.key = key;
    box.replaceChildren(el('div.song', {}, now.art ? el('img', { src: now.art, alt: '' }) : '♫', el('span', {}, text)), ...keys());
  }
  if (card) fill();
}

function fill() {
  if (!now) {
    const text = [why.text, why.players.length ? `Auf diesem Rechner offen: ${why.players.join(', ')}. Unter „Player einstellen“ kannst du davon einen wählen.` : ''].filter(Boolean).join(' ');
    if (card.key === text) return;
    card.key = text;
    card.replaceChildren(el('p', {}, text), el('button', { type: 'button', onclick: () => { hide(); hooks.setup(); } }, 'Player einstellen'));
    return;
  }
  const key = JSON.stringify([now.title, now.artist, now.playing, now.art.length]);
  if (card.key !== key) {
    card.key = key;
    card.replaceChildren(...[now.art && el('img', { src: now.art, alt: 'Cover' }), el('h4', {}, now.title), now.artist && el('p', {}, now.artist), now.album && el('p.hint', {}, now.album),
      now.length > 0 && el('div.time', {}, el('span'), el('i', {}, el('b')), el('span', {}, clock(now.length))),
      el('div.keys', {}, keys()), el('button', { type: 'button', onclick: () => { hide(); hooks.post(); } }, 'In den Chat schreiben')].filter(Boolean));
  }
  if (now.length > 0) {
    $('.time span', card).textContent = clock(position()) || '0:00';
    $('.time b', card).style.width = `${(position() / now.length) * 100}%`;
  }
}
function show() {
  clearTimeout(leave);
  if (card || (!now && !why)) return;
  card = el('div', { id: 'card', onmouseenter: () => clearTimeout(leave), onmouseleave: later });
  const r = $('#player').getBoundingClientRect();
  Object.assign(card.style, { top: `${r.bottom + 4}px`, right: '8px' });
  document.body.append(card);
  fill();
  card.tick = setInterval(() => { if (now || why) fill(); }, 1000);
}
function hide() { clearTimeout(leave); if (card) { clearInterval(card.tick); card.remove(); card = null; } }
function later() { clearTimeout(leave); leave = setTimeout(hide, 250); }
$('#player').addEventListener('mouseenter', show);
$('#player').addEventListener('mouseleave', later);

/** Ein- oder ausschalten; post schreibt die Ansage, fail zeigt einen Fehler. */
export function player(wanted, h) {
  hooks = h;
  if (wanted === on) return;
  on = wanted;
  if (on) poll(); else { clearTimeout(timer); now = null; why = null; draw(); }
}
