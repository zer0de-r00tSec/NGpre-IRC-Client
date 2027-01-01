"""What the server below the container is made of. No names, addresses or serial numbers."""
from __future__ import annotations

import asyncio
import os
import platform
import re
import shutil
from pathlib import Path
from typing import Any


def _read(name: str) -> str:
    try:
        return Path(name).read_text("utf-8", "replace")
    except OSError:
        return ""


def _ticks() -> tuple[int, int]:
    parts = [int(x) for x in _read("/proc/stat").split("\n", 1)[0].split()[1:9]]
    return sum(parts), sum(parts[3:5])              # all, idle


def parse_cpu(text: str) -> dict[str, Any]:
    get = lambda key: re.findall(rf"^{key}\s*:\s*(.+)$", text, re.M)
    cores = set(zip(get("physical id"), get("core id")))
    speeds = [float(x) for x in get("cpu MHz")]
    return {"name": (get("model name") or get("Model") or [platform.machine()])[0].strip(),
            "cores": len(cores), "threads": len(get("processor")), "ghz": round(max(speeds) / 1000, 2) if speeds else 0}


def parse_mem(text: str) -> dict[str, dict[str, int]]:
    kb = {k: int(v) * 1024 for k, v in re.findall(r"^(\w+):\s+(\d+)", text, re.M)}
    total, swap = kb.get("MemTotal", 0), kb.get("SwapTotal", 0)
    return {"mem": {"total": total, "used": total - kb.get("MemAvailable", 0)},
            "swap": {"total": swap, "used": swap - kb.get("SwapFree", 0)}}


async def sysinfo(data: Path) -> dict[str, Any]:
    cpu = parse_cpu(_read("/proc/cpuinfo"))
    try:
        top = float(_read("/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq")) / 1e6
        cpu["ghz"] = round(top, 2)
    except ValueError:
        pass
    try:
        before = _ticks()
        await asyncio.sleep(0.4)
        after = _ticks()
        cpu["load"] = round(100 * (1 - (after[1] - before[1]) / max(1, after[0] - before[0])))
    except (ValueError, IndexError):
        pass
    disk = shutil.disk_usage(data)
    board = " ".join(_read(f"/sys/class/dmi/id/board_{x}").strip() for x in ("vendor", "name")).strip()
    kernel = platform.release()
    return {"os": "Unraid" if "unraid" in kernel.lower() else "Docker", "kernel": kernel, "arch": platform.machine(), "cpu": cpu,
            **parse_mem(_read("/proc/meminfo")), "disk": {"total": disk.total, "used": disk.used}, "board": board,
            "uptime": int(float((_read("/proc/uptime").split() or ["0"])[0])), "load": [round(x, 2) for x in os.getloadavg()]}
