// Wendet den Stil dieses Geräts an.
const api = window.ngpre;
const root = document.documentElement;

export const BASIC = [['bg', 'Chat'], ['bg2', 'Leisten'], ['bg3', 'Knöpfe'], ['line', 'Linien'], ['fg', 'Text'], ['dim', 'Nebentext'],
  ['accent', 'Akzent'], ['accent-bg', 'Auswahl'], ['hl', 'Erwähnung'], ['msg', 'Neue Nachricht'], ['bad', 'Warnung']];
export const IRC = ['Weiß', 'Schwarz', 'Blau', 'Grün', 'Rot', 'Braun', 'Lila', 'Orange', 'Gelb', 'Hellgrün', 'Türkis', 'Cyan', 'Hellblau', 'Pink',
  'Grau', 'Hellgrau'].map((label, i) => [`irc${i}`, `${i} ${label}`]);
const EMPTY = { format: 'ngpre-stil', version: 1, theme: 'auto', font: '', uiFont: '', colors: {}, image: '', fit: 'cover', panel: 100, opacity: 100 };

/** Schriften für die Auswahl; die installierten kommen dazu, sobald das System sie nennt. */
export const FONTS = ['Cascadia Mono', 'Consolas', 'Courier New', 'DejaVu Sans Mono', 'Fira Code', 'JetBrains Mono', 'Menlo', 'Segoe UI', 'Arial', 'Verdana'];
let asked = false;
export async function loadFonts() {
  if (asked || !window.queryLocalFonts) return;
  asked = true;
  try {
    const found = [...new Set((await window.queryLocalFonts()).map((f) => f.family))].sort((a, b) => a.localeCompare(b));
    if (found.length) FONTS.splice(0, FONTS.length, ...found);
    document.querySelector('#fonts')?.replaceChildren(...FONTS.map((value) => Object.assign(document.createElement('option'), { value })));
  } catch { /* dann bleibt die kurze Liste */ }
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
  const main = document.querySelector('#main').style;
  main.backgroundImage = s.image ? `url("${s.image}")` : '';
  main.backgroundSize = { cover: 'cover', contain: 'contain' }[s.fit] || 'auto';
  main.backgroundRepeat = s.fit === 'tile' ? 'repeat' : 'no-repeat';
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
