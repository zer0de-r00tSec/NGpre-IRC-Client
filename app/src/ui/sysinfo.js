// Macht aus den Systemdaten farbige Zeilen für den Chat.
export const PARTS = [['os', 'System'], ['cpu', 'Prozessor'], ['mem', 'Arbeitsspeicher'], ['gpu', 'Grafik und Bildschirm'], ['disk', 'Speicherplatz'], ['board', 'Mainboard'], ['uptime', 'Laufzeit']];
export const SYSINFO = { parts: ['os', 'cpu', 'mem', 'gpu', 'disk', 'uptime'], look: 'block', from: 'pc' };

const C = (n, text) => `\x03${String(n).padStart(2, '0')}${text}\x0f`;
const B = (text) => `\x02${text}\x0f`;
const num = (n, digits = 1) => n.toFixed(digits).replace(/[.,]0+$/, '').replace('.', ',');
export function size(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let n = bytes; let i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1024; i += 1; }
  return `${num(n, n < 100 ? 1 : 0)} ${units[i]}`;
}
export function span(seconds) {
  const d = Math.floor(seconds / 86400); const h = Math.floor((seconds % 86400) / 3600); const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d} ${d === 1 ? 'Tag' : 'Tage'} ${h} Std` : h ? `${h} Std ${m} Min` : `${m} Min`;
}
export function meter(percent, width = 10) {
  const p = Math.max(0, Math.min(100, percent));
  const full = Math.round((p / 100) * width);
  return `${full ? C(p >= 90 ? 4 : p >= 70 ? 7 : 3, '█'.repeat(full)) : ''}${full < width ? C(14, '░'.repeat(width - full)) : ''} ${B(`${Math.round(p)} %`)}`;
}
const cpuName = (s) => s.replace(/\((r|tm)\)|®|™| @ .*$/gi, '').replace(/\b(\d+-Core )?Processor\b|\bCPU\b/g, '').replace(/^(\S+) \1\b/, '$1').replace(/\s+/g, ' ').trim();
const gpuName = (s) => s.replace(/\((r|tm)\)|®|™/gi, '').replace(/^.*\[([^\]]+)\].*$/, '$1').replace(/\s+/g, ' ').trim();
const join = (...x) => x.filter(Boolean).join(' · ');
const share = (x) => `${size(x.used)} von ${size(x.total)}`;

/** Ein Eintrag je Zeile: [Name, Text, Prozent?] */
export function rows(i, parts) {
  const all = {
    os: [['System', join(i.os, i.kernel && `Kernel ${i.kernel}`.replace('Kernel Kernel', 'Kernel'), i.desktop, i.arch)]],
    cpu: i.cpu?.name ? [['CPU', join(cpuName(i.cpu.name), i.cpu.threads && (i.cpu.cores && i.cpu.cores !== i.cpu.threads ? `${i.cpu.cores} Kerne / ${i.cpu.threads} Threads` : `${i.cpu.threads} Kerne`),
      i.cpu.ghz && `${num(i.cpu.ghz)} GHz`), i.cpu.load]] : [],
    mem: i.mem?.total ? [['RAM', join(share(i.mem), i.swap?.total && `Swap ${share(i.swap)}`), (i.mem.used / i.mem.total) * 100]] : [],
    gpu: i.gpu?.length || i.screens?.length ? [['GPU', join(...(i.gpu || []).map((g) => `${gpuName(g.name)}${g.vram ? ` ${size(g.vram * 1048576)}` : ''}`), i.screens?.join(' + '))]] : [],
    disk: i.disk?.total ? [['Platten', join(share(i.disk), i.disk.count > 1 && `${i.disk.count} Laufwerke`), (i.disk.used / i.disk.total) * 100]] : [],
    board: i.board ? [['Board', i.board]] : [],
    uptime: i.uptime ? [['Online', join(`seit ${span(i.uptime)}`, i.load && `Last ${i.load.map((x) => num(x, 2)).join(' ')}`)]] : [],
  };
  return PARTS.filter(([key]) => parts.includes(key)).flatMap(([key]) => all[key]);
}

export function lines(info, { parts = SYSINFO.parts, look = SYSINFO.look } = {}, version = '') {
  const list = rows(info, parts).map((r) => r.map((x) => (typeof x === 'string' ? x.replace(/[\x00-\x1f\x7f]/g, ' ') : x)));
  const name = `NGpre-IRC-Client${version ? ` ${version}` : ''}`;
  if (look === 'line') return [`${C(12, '»')} ${B(name)} ${list.map(([k, text, p]) => `${C(12, '┃')} ${B(k)} ${text}${p === undefined ? '' : ` (${Math.round(p)} %)`}`).join(' ')}`];
  // System steht in der Titelzeile: eine Zeile weniger, denn der Server bremst viele Zeilen aus
  const head = list[0]?.[0] === 'System' ? ` · ${list.shift()[1]}` : '';
  return [`${C(12, '▛▀')} ${B(C(12, name))}${head}`, ...list.map(([k, text, p], n) => `${C(12, n === list.length - 1 ? '▙▄' : '▌ ')} ${B(k.padEnd(8))} ${text}${p === undefined ? '' : `  ${meter(p)}`}`)];
}
