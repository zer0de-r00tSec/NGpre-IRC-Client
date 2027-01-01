// Wendet den Stil dieses Geräts an.
const api = window.ngpre;
const root = document.documentElement;

export const BASIC = [['bg', 'Chat'], ['bg2', 'Leisten'], ['bg3', 'Knöpfe'], ['line', 'Linien'], ['fg', 'Text'], ['dim', 'Nebentext'],
  ['accent', 'Akzent'], ['accent-bg', 'Auswahl'], ['hl', 'Erwähnung'], ['msg', 'Neue Nachricht'], ['bad', 'Warnung']];
export const IRC = ['Weiß', 'Schwarz', 'Blau', 'Grün', 'Rot', 'Braun', 'Lila', 'Orange', 'Gelb', 'Hellgrün', 'Türkis', 'Cyan', 'Hellblau', 'Pink',
  'Grau', 'Hellgrau'].map((label, i) => [`irc${i}`, `${i} ${label}`]);
const EMPTY = { format: 'ngpre-stil', version: 1, theme: 'auto', font: '', uiFont: '', colors: {}, image: '', imageName: '', fit: 'contain', zoom: 100, x: 50, y: 50, panel: 100, opacity: 100 };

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
    transform: own ? '' : `scale(${s.zoom / 100})`,
  });
  box.wanted = s;
  if (own && s.image) imageSize(s.image).then((z) => { if (z && box.wanted === s) box.style.backgroundSize = `${(z.w * s.zoom * scale) / 100}px`; });
}

let faded = 100;
function paint(s) {
  for (const [key] of [...BASIC, ...IRC]) {
    if (s.colors[key]) root.style.setProperty(`--${key}`, s.colors[key]); else root.style.removeProperty(`--${key}`);
  }
  for (const [name, font] of [['--font', s.font], ['--uifont', s.uiFont]]) {
    if (font) root.style.setProperty(name, `"${font.replace(/["\\]/g, '')}"`); else root.style.removeProperty(name);
  }
  root.style.setProperty('--panel', `${s.image ? s.panel : 100}%`);
  wall(document.querySelector('#main > .wall'), s);
  const mini = document.querySelector('.mini > .wall');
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
