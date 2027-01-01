// Was in diesem Rechner steckt. Ohne Rechnername, Adressen und Seriennummern.
import { uptime } from 'node:os';
import si from 'systeminformation';

const quick = (promise, fallback, ms = 6000) => Promise.race([promise, new Promise((r) => { setTimeout(r, ms, fallback); })]).catch(() => fallback);
const clean = (...parts) => parts.map((p) => String(p ?? '').trim()).filter((p) => p && !/^(default string|to be filled|unknown|not specified|none)/i.test(p)).join(' ');
const env = process.env;

/** Nur die Platten, auf denen System und eigene Dateien liegen, jede einmal. */
export function disks(list) {
  const seen = new Map();
  for (const f of list) {
    const local = /^(\/dev\/|[A-Z]:)/i.test(f.fs) || ['zfs', 'btrfs'].includes(String(f.type).toLowerCase());
    if (!local || !(f.size > 4e9) || /^\/(boot|snap|var\/lib|run\/(?!media))/.test(f.mount)) continue;
    if (!seen.has(f.fs)) seen.set(f.fs, f);
  }
  const all = [...seen.values()];
  return all.length ? { total: all.reduce((n, f) => n + f.size, 0), used: all.reduce((n, f) => n + f.used, 0), count: all.length } : null;
}

export async function sysinfo() {
  const [os, cpu, mem, gfx, fs, board, load] = await Promise.all([
    quick(si.osInfo(), {}), quick(si.cpu(), {}), quick(si.mem(), {}), quick(si.graphics(), {}), quick(si.fsSize(), []),
    quick(si.baseboard(), {}), quick(si.currentLoad(), {})]);
  const screens = (gfx.displays || []).filter((d) => d.currentResX || d.resolutionX)
    .map((d) => `${d.currentResX || d.resolutionX}×${d.currentResY || d.resolutionY}${d.currentRefreshRate > 1 ? ` @ ${Math.round(d.currentRefreshRate)} Hz` : ''}`);
  return {
    os: clean(os.distro, os.release === 'rolling' ? '' : os.release), kernel: os.platform === 'linux' ? os.kernel : os.build, arch: os.arch,
    desktop: clean(env.XDG_CURRENT_DESKTOP?.split(':').pop(), env.XDG_SESSION_TYPE && `(${env.XDG_SESSION_TYPE === 'wayland' ? 'Wayland' : env.XDG_SESSION_TYPE === 'x11' ? 'X11' : env.XDG_SESSION_TYPE})`),
    cpu: { name: clean(cpu.manufacturer, cpu.brand), cores: cpu.physicalCores || 0, threads: cpu.cores || 0, ghz: cpu.speedMax || cpu.speed || 0,
      load: Number.isFinite(load.currentLoad) ? Math.round(load.currentLoad) : undefined },
    mem: { total: mem.total || 0, used: (mem.total || 0) - (mem.available || 0) }, swap: { total: mem.swaptotal || 0, used: mem.swapused || 0 },
    gpu: (gfx.controllers || []).map((g) => ({ name: clean(g.name || g.model), vram: g.vram > 511 ? g.vram : 0 })).filter((g) => g.name),
    board: clean(board.manufacturer, board.model), disk: disks(fs), screens, uptime: Math.round(uptime()),
  };
}
