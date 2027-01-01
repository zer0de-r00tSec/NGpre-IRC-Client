// Spotify-Ansage aus einer eigenen Vorlage.
export const NP = '/me hört gerade %B{titel}%O[ von %B{interpret}%O][ aus %I{album}%O]';
export const HELP = 'Platzhalter: {titel} {interpret} {album} {dauer} {position} {link}. Was in [ ] steht, fällt weg, wenn nichts dafür da ist. '
  + 'Formatierung: %B fett, %I kursiv, %U unterstrichen, %C4 Farbe 0 bis 15, %O zurücksetzen. Mit /me am Anfang wird es eine Aktion.';
export const SAMPLE = { title: 'Sonne', artist: 'Rammstein', album: 'Mutter', length: 272, position: 65, link: 'https://open.spotify.com/track/beispiel' };

export const clock = (s) => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '');
const clean = (s) => String(s ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim();
const CODES = { B: '\x02', I: '\x1d', U: '\x1f', O: '\x0f' };

/** Liefert {text, plain}; nur /me am Anfang gilt als Befehl, damit kein Titel einen auslösen kann. */
export function announce(template, now) {
  const source = clean(template) || NP;
  const values = { titel: now.title, title: now.title, interpret: now.artist, artist: now.artist, album: now.album, link: now.link, dauer: clock(now.length), position: clock(now.position) };
  const fill = (part) => part.replace(/\{(\w+)\}|%C(\d{1,2})|%([BIUO])/gi, (all, key, colour, code) => {
    if (code) return CODES[code.toUpperCase()];
    if (colour) return `\x03${colour.padStart(2, '0')}`;
    return Object.hasOwn(values, key.toLowerCase()) ? clean(values[key.toLowerCase()]) : all;
  });
  const body = source.replace(/^\/me\s+/i, '');
  const text = body.split(/(\[[^[\]]*\])/).map((part) => {
    if (!/^\[.*\]$/.test(part)) return fill(part);
    const keys = [...part.matchAll(/\{(\w+)\}/g)].map((m) => m[1].toLowerCase());
    return keys.length && keys.every((k) => !clean(values[k])) ? '' : fill(keys.length ? part.slice(1, -1) : part);
  }).join('');
  return body === source ? { text, plain: true } : { text: `/me ${text}`, plain: false };
}
