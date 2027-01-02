// Wendet den Stil dieses Geräts an.
const api = window.ngpre;
const root = document.documentElement;

export const BASIC = [['bg', 'Chat'], ['bg2', 'Leisten'], ['bg3', 'Knöpfe'], ['line', 'Linien'], ['fg', 'Text'], ['dim', 'Nebentext'],
  ['accent', 'Akzent'], ['accent-bg', 'Auswahl'], ['hl', 'Erwähnung'], ['msg', 'Neue Nachricht'], ['bad', 'Warnung']];
export const GROUPS = [
  ['Oberfläche', [...BASIC.filter(([key]) => key !== 'line'), ['tab', 'Channelliste'], ['input', 'Textzeile']]],
  ['Chat', [['time', 'Uhrzeit'], ['nick', 'Nicks'], ['nick-own', 'Eigener Nick'], ['say', 'Nachrichten'], ['own', 'Eigene Nachrichten'], ['hit', 'Zeile mit Erwähnung'],
    ['action', 'Aktionen (/me)'], ['notice', 'Notice'], ['announce', 'Ansagen', 'Notice an den ganzen Channel und Wallops'], ['link', 'Links']]],
  ['Ereignisse', [['join', 'Betreten'], ['part', 'Verlassen'], ['quit', 'Quit'], ['rename', 'Nickwechsel'], ['mode', 'Modi'], ['kick', 'Kick'], ['topic', 'Topic'],
    ['motd', 'MOTD'], ['server', 'Server'], ['info', 'Abfragen', 'Whois, DCC, CTCP, Notify und Listen'], ['error', 'Fehler']]],
  ['Nickliste', [['st-q', '~ Owner'], ['st-a', '& Admin'], ['st-o', '@ Op'], ['st-h', '% Halbop'], ['st-v', '+ Voice'], ['st-n', 'Ohne Status'], ['away', 'Abwesend']]],
  ['Linien', [['line', 'Alle Linien', 'Gilt, solange eine Linie keine eigene Farbe hat'], ['line-nick', 'Neben den Nicks'], ['line-day', 'Datum'], ['line-new', 'Ungelesen'],
    ['line-pane', 'Zwischen Bereichen'], ['line-box', 'Knöpfe und Felder']]],
];
const ALL = GROUPS.flatMap(([, keys]) => keys);
/** Klasse für den Status in der Nickliste, aus dem Zeichen vor dem Nick. */
export const statusOf = (prefix) => `st-${{ '~': 'q', '&': 'a', '@': 'o', '%': 'h', '+': 'v' }[prefix] || (prefix ? 'o' : 'n')}`;
export const IRC = ['Weiß', 'Schwarz', 'Blau', 'Grün', 'Rot', 'Braun', 'Lila', 'Orange', 'Gelb', 'Hellgrün', 'Türkis', 'Cyan', 'Hellblau', 'Pink',
  'Grau', 'Hellgrau'].map((label, i) => [`irc${i}`, `${i} ${label}`]);
const EMPTY = { format: 'ngpre-stil', version: 1, theme: 'auto', font: '', uiFont: '', status: true, colors: {}, image: '', imageName: '', fit: 'contain', zoom: 100, x: 50, y: 50, veil: 0, opacity: 100 };

/** Schriften für die Auswahl; die installierten kommen dazu, sobald das System sie nennt. */
export const FONTS = ['Cascadia Mono', 'Consolas', 'Courier New', 'DejaVu Sans Mono', 'Fira Code', 'JetBrains Mono', 'Menlo', 'Segoe UI', 'Arial', 'Verdana'];
let asked = false;
export async function loadFonts() {
  if (asked || !window.queryLocalFonts) return;
  asked = true;
  try {
    const found = [...new Set((await window.queryLocalFonts()).map((f) => f.family))].sort((a, b) => a.localeCompare(b));
    if (found.length) FONTS.splice(0, FONTS.length, ...found);
  } catch { /* dann bleibt die kurze Liste */ }
}

/** Größe eines Bildes in Pixeln. */
const sizes = new Map();
export function imageSize(image) {
  if (!sizes.has(image)) {
    if (sizes.size > 8) sizes.clear();
    sizes.set(image, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = image;
    }));
  }
  return sizes.get(image);
}
/** Legt das Hintergrundbild in eine eigene Ebene; scale verkleinert es für die Vorschau. */
export function wall(box, s, scale = 1) {
  const at = `${s.x}% ${s.y}%`;
  const own = s.fit === 'tile' || s.fit === 'center';      // in echter Größe, darum Zoom über die Bildbreite
  Object.assign(box.style, {
    backgroundImage: s.image ? `url("${s.image}")` : '', backgroundPosition: at, transformOrigin: at,
    backgroundRepeat: s.fit === 'tile' ? 'repeat' : 'no-repeat',
    backgroundSize: { cover: 'cover', contain: 'contain', stretch: '100% 100%' }[s.fit] || 'auto',
    transform: own ? '' : `scale(${(s.fit === 'cover' || s.fit === 'stretch' ? Math.max(100, s.zoom) : s.zoom) / 100})`,      // Füllen heißt füllen
  });
  box.wanted = s;
  if (own && s.image) imageSize(s.image).then((z) => { if (z && box.wanted === s) box.style.backgroundSize = `${(z.w * s.zoom * scale) / 100}px`; });
}

const picture = (image) => new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = image; });
/** Findet leere Ränder (einfarbig oder durchsichtig). Liefert {x, y, w, h} in Anteilen oder null, wenn es nichts zu schneiden gibt. */
export function margins({ data, width, height }) {
  const px = (x, y) => { const i = (y * width + x) * 4; const a = data[i + 3] / 255; return [data[i] * a, data[i + 1] * a, data[i + 2] * a]; };
  const line = (row, n) => Array.from({ length: row ? width : height }, (_, k) => (row ? px(k, n) : px(n, k)));
  const scan = (row, from, to, step) => {
    const edge = line(row, from);
    const mean = [0, 1, 2].map((c) => edge.reduce((s, p) => s + p[c], 0) / edge.length);
    let n = from;
    for (; n !== to; n += step) {
      const own = line(row, n);
      if (own.filter((p) => p.some((v, c) => Math.abs(v - mean[c]) > 26)).length > own.length * 0.02) break;
    }
    return n;
  };
  const top = scan(true, 0, height, 1); const left = scan(false, 0, width, 1);
  if (top >= height || left >= width) return null;
  const bottom = scan(true, height - 1, -1, -1) + 1; const right = scan(false, width - 1, -1, -1) + 1;
  const box = { x: left / width, y: top / height, w: (right - left) / width, h: (bottom - top) / height };
  return box.w * box.h < 0.88 && box.w > 0.05 && box.h > 0.05 ? box : null;
}
export async function findMargins(image) {
  const img = await picture(image);
  const k = Math.min(1, 400 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = new OffscreenCanvas(Math.max(1, Math.round(img.naturalWidth * k)), Math.max(1, Math.round(img.naturalHeight * k)));
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, c.width, c.height);
  return margins(g.getImageData(0, 0, c.width, c.height));
}
export async function cutImage(image, { x, y, w, h }) {
  const img = await picture(image);
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * w); c.height = Math.round(img.naturalHeight * h);
  c.getContext('2d').drawImage(img, img.naturalWidth * x, img.naturalHeight * y, c.width, c.height, 0, 0, c.width, c.height);
  return c.toDataURL('image/webp', 0.93);
}

let faded = 100;
function paint(s) {
  for (const [key] of [...ALL, ...IRC]) {
    root.classList.toggle(`c-${key}`, Boolean(s.colors[key]));       // Gruppen ohne eigene Wahl behalten die Farben aus dem Text
    if (s.colors[key]) root.style.setProperty(`--${key}`, s.colors[key]); else root.style.removeProperty(`--${key}`);
  }
  for (const [name, font] of [['--font', s.font], ['--uifont', s.uiFont]]) {
    if (font) root.style.setProperty(name, `"${font.replace(/["\\]/g, '')}"`); else root.style.removeProperty(name);
  }
  root.style.setProperty('--veil', `${s.veil ?? 0}%`);
  root.classList.toggle('nostatus', s.status === false);
  root.classList.toggle('pic', Boolean(s.image));
  wall(document.querySelector('#chat > .wall'), s);
  const mini = document.querySelector('.mini .wall');
  if (mini) wall(mini, s, 0.35);
  if (style.canFade && s.opacity !== faded) { faded = s.opacity; api.call('style.opacity', { value: s.opacity }); }
}

export const style = {
  now: structuredClone(EMPTY),
  canFade: false,
  empty: () => structuredClone(EMPTY),
  start(info) { this.canFade = Boolean(info.canFade); this.now = info.style || this.now; faded = this.now.opacity; paint(this.now); },
  apply() { paint(this.now); },
  /** Zeigt einen Stil, ohne ihn zu speichern. */
  preview(s, theme) {
    if (theme) root.classList.toggle('light', theme === 'light' || (theme === 'auto' && matchMedia('(prefers-color-scheme: light)').matches));
    paint(s);
  },
  async set(changes) {
    const next = { ...this.now, ...changes };
    if (next.font && !/^[\p{L}\p{N} ._+-]{1,80}$/u.test(next.font)) throw new Error('Diese Schriftart hat ungültige Zeichen.');
    await api.call('style.save', { style: next });
    this.now = next;
    paint(next);
  },
  /** Gerade gültige Farbe als #rrggbb. */
  color: (key) => getComputedStyle(root).getPropertyValue(`--${key}`).trim(),
};
