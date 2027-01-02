// Stil der Oberfläche: Schrift, Farben, Hintergrund. Liegt je Gerät in stil.json, Export und Import nutzen dasselbe Format.
export const FORMAT = 'ngpre-stil';
export const MAX_IMAGE = 12 * 1024 * 1024;
/** Farben der einzelnen Gruppen; style.css legt fest, wovon jede ohne eigene Wahl abstammt. */
const PARTS = ['time', 'nick', 'nick-own', 'say', 'own', 'hit', 'action', 'notice', 'announce', 'link', 'join', 'part', 'quit', 'rename', 'mode', 'kick', 'topic',
  'motd', 'server', 'info', 'error', 'st-q', 'st-a', 'st-o', 'st-h', 'st-v', 'st-n', 'away', 'tab', 'input', 'line-nick', 'line-day', 'line-new', 'line-pane', 'line-box'];
const KEYS = [...PARTS, 'bg', 'bg2', 'bg3', 'line', 'fg', 'dim', 'accent', 'accent-bg', 'hl', 'msg', 'bad', ...Array.from({ length: 16 }, (_, i) => `irc${i}`)];

/** Prüft einen Stil und lässt nur Bekanntes durch; fremde Dateien können so nichts einschleusen. */
export function checkStyle(raw) {
  if (!raw || typeof raw !== 'object' || raw.format !== FORMAT) throw new Error('Das ist keine Stil-Datei von NGpre-IRC-Client.');
  const range = (v, low, high, def) => (Number.isFinite(v) ? Math.min(high, Math.max(low, Math.round(v))) : def);
  const font = (v) => (typeof v === 'string' && /^[\p{L}\p{N} ._+-]{1,80}$/u.test(v) ? v : '');
  const colors = {};
  for (const key of KEYS) if (/^#[0-9a-f]{6}$/i.test(raw.colors?.[key])) colors[key] = raw.colors[key];
  const image = typeof raw.image === 'string' && raw.image.length <= MAX_IMAGE * 1.4
    && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(raw.image) ? raw.image : '';
  return {
    format: FORMAT, version: 1, theme: ['auto', 'dark', 'light'].includes(raw.theme) ? raw.theme : 'auto',
    font: font(raw.font), uiFont: font(raw.uiFont), status: raw.status !== false, colors, image,
    imageName: image && typeof raw.imageName === 'string' ? raw.imageName.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 120) : '',
    fit: ['cover', 'contain', 'stretch', 'tile', 'center'].includes(raw.fit) ? raw.fit : 'cover',
    zoom: range(raw.zoom, 10, 400, 100), x: range(raw.x, 0, 100, 50), y: range(raw.y, 0, 100, 50),
    veil: range(raw.veil, 0, 100, 0), opacity: range(raw.opacity, 30, 100, 100),
  };
}
export const emptyStyle = () => checkStyle({ format: FORMAT });

/** Bilddatei als data:-Adresse; der Inhalt entscheidet, nicht die Endung. */
export function imageUrl(data) {
  const hex = data.subarray(0, 12).toString('latin1');
  const type = hex.startsWith('\x89PNG') ? 'png' : hex.startsWith('\xff\xd8\xff') ? 'jpeg' : hex.startsWith('GIF8') ? 'gif'
    : hex.startsWith('RIFF') && hex.endsWith('WEBP') ? 'webp' : null;
  if (!type) throw new Error('Bitte ein Bild als PNG, JPG, WebP oder GIF wählen.');
  if (data.length > MAX_IMAGE) throw new Error('Das Bild ist größer als 12 MB.');
  return `data:image/${type};base64,${data.toString('base64')}`;
}
