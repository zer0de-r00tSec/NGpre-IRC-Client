// mIRC-Formatierung, Adressen und Zeit. Ohne DOM, damit es sich einfach testen lässt.

const BASE = ['#d3d7cf', '#2e3436', '#3465a4', '#4e9a06', '#cc0000', '#8f3902', '#5c3566', '#ce5c00', '#c4a000',
  '#73d216', '#11a879', '#58a19d', '#57799e', '#a04365', '#888a85', '#babdb6'];
const EXTENDED = ('470000 472100 474700 324700 004700 00472c 004747 002747 000047 2e0047 470047 47002a '
  + '740000 743a00 747400 517400 007400 007449 007474 004074 000074 4b0074 740074 740045 '
  + 'b50000 b56300 b5b500 7db500 00b500 00b571 00b5b5 0063b5 0000b5 7500b5 b500b5 b5006b '
  + 'ff0000 ff8c00 ffff00 b2ff00 00ff00 00ffa0 00ffff 008cff 0000ff a500ff ff00ff ff0098 '
  + 'ff5959 ffb459 ffff71 cfff60 6fff6f 65ffc9 6dffff 59b4ff 5959ff c459ff ff66ff ff59bc '
  + 'ff9c9c ffd39c ffff9c e2ff9c 9cff9c 9cffdb 9cffff 9cd3ff 9c9cff dc9cff ff9cff ff94d3 '
  + '000000 131313 282828 363636 4d4d4d 656565 818181 9f9f9f bcbcbc e2e2e2 ffffff').split(' ');

/** Alle 99 Farben, wie mIRC sie kennt: PALETTE[4] ist Rot. */
export const PALETTE = [...('ffffff 000000 00007f 009300 ff0000 7f0000 9c009c fc7f00 ffff00 00fc00 009393 00ffff 0000fc ff00ff 7f7f7f d2d2d2').split(' '), ...EXTENDED].map((c) => `#${c}`);
/** '4' oder '04' ist die IRC-Nummer, dazu '#ff0000', 'ff0000' und '#f00'. Liefert '#rrggbb' oder null. */
export function readColor(raw) {
  const t = raw.trim().toLowerCase();
  if (/^\d{1,2}$/.test(t)) return PALETTE[Number(t)] || null;
  const hex = /^(?:#([0-9a-f]{3})|#?([0-9a-f]{6}))$/.exec(t);
  return hex ? `#${hex[2] || [...hex[1]].map((c) => c + c).join('')}` : null;
}

/** Farbe zu einer mIRC-Nummer; 0 bis 15 (und 16 bis 31 doppelt) kommen aus dem Farbschema. */
export function color(n) {
  if (n < 32) return `var(--irc${n % 16}, ${BASE[n % 16]})`;
  return n < 99 ? `#${EXTENDED[n - 16]}` : null;
}

/** Zerlegt Text in Stücke gleicher Formatierung: [{text, bold, italic, under, strike, mono, fg, bg}] */
export function parse(raw) {
  const out = [];
  let st = {};
  let text = '';
  const push = () => { if (text) out.push({ text, ...st }); text = ''; };
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    const flag = { '\x02': 'bold', '\x1d': 'italic', '\x1f': 'under', '\x1e': 'strike', '\x11': 'mono' }[c];
    if (flag) {
      push();
      st = { ...st, [flag]: !st[flag] };
    } else if (c === '\x0f') {
      push();
      st = {};
    } else if (c === '\x16') {
      push();
      st = { ...st, fg: st.bg ?? 'var(--bg)', bg: st.fg ?? 'var(--fg)' };
    } else if (c === '\x03') {
      push();
      const m = /^(\d{1,2})(?:,(\d{1,2}))?/.exec(raw.slice(i + 1, i + 6));
      st = { ...st };
      if (m) {
        i += m[0].length;
        st.fg = color(Number(m[1])) ?? undefined;
        if (m[2]) st.bg = color(Number(m[2])) ?? undefined;
      } else { delete st.fg; delete st.bg; }
    } else if (c === '\x04') {
      push();
      const m = /^([0-9a-f]{6})(?:,([0-9a-f]{6}))?/i.exec(raw.slice(i + 1, i + 14));
      st = { ...st };
      if (m) {
        i += m[0].length;
        st.fg = `#${m[1]}`;
        if (m[2]) st.bg = `#${m[2]}`;
      } else { delete st.fg; delete st.bg; }
    } else if (c >= ' ' || c === '\t') {
      text += c;
    }
  }
  push();
  return out;
}

export const strip = (raw) => parse(raw).map((p) => p.text).join('');

/** Teilt Text an Adressen: [{text, url?}] */
export function links(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
    let url = m[0].replace(/[.,;:!?]+$/, '');
    while (url.endsWith(')') && url.split('(').length < url.split(')').length) url = url.slice(0, -1);
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: url, url });
    at = m.index + url.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

const two = (n) => String(n).padStart(2, '0');
export function time(ts, format = 'HH:mm:ss') {
  const d = new Date(ts * 1000);
  return format.replace(/HH|mm|ss|DD|MM|YYYY/g, (k) => ({
    HH: two(d.getHours()), mm: two(d.getMinutes()), ss: two(d.getSeconds()),
    DD: two(d.getDate()), MM: two(d.getMonth() + 1), YYYY: d.getFullYear(),
  }[k]));
}

/** Rang im Server-PREFIX (@+): kleiner steht weiter oben. */
export function sortUsers(users, prefixes = '@%+') {
  const rank = (u) => { const i = u.prefix ? prefixes.indexOf(u.prefix) : -1; return i < 0 ? 99 : i; };
  return [...users].sort((a, b) => rank(a) - rank(b)
    || a.nick.toLowerCase().localeCompare(b.nick.toLowerCase()));
}

/** Tab-Vervollständigung: liefert alle Kandidaten für das Wort vor dem Cursor. */
export function complete(word, { nicks, channels, commands, first }) {
  const low = word.toLowerCase();
  if (!low) return [];
  if (first && /^[/!]/.test(low)) return commands.filter((c) => c.startsWith(low)).map((c) => `${c} `);
  if (/^[#&+!]/.test(low)) return channels.filter((c) => c.toLowerCase().startsWith(low)).map((c) => `${c} `);
  return nicks.filter((n) => n.toLowerCase().startsWith(low)).map((n) => (first ? `${n}: ` : `${n} `));
}
