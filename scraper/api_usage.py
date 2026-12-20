# scraper/api_usage.py
from __future__ import annotations

import fcntl
import json
import os
import tempfile
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

USAGE_PATH = Path("data/api_usage.json")
NY_TZ = ZoneInfo("America/New_York")


def _today_key() -> str:
    return datetime.now(NY_TZ).strftime("%Y-%m-%d")


def _read_usage() -> dict:
    if not USAGE_PATH.exists():
        return {"days": {}, "total": 0}
    try:
        return json.loads(USAGE_PATH.read_text())
    except ValueError as e:
        # Reading a damaged counter as zero would switch off every budget guard; stop the calls instead.
        raise RuntimeError(f"{USAGE_PATH} is unreadable; fix or restore it before making MarketCheck calls") from e


def _atomic_write(path: Path, payload: dict) -> None:
    """Write to a unique temp file, flush it to disk, then swap it in, so a power cut leaves the old file or the new one."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name, suffix=".tmp")
    try:
        with os.fdopen(fd, "w") as f:
            f.write(json.dumps(payload, indent=2, sort_keys=True))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise


def increment_call(n: int = 1) -> None:
    """Add n MarketCheck calls to today's total in data/api_usage.json:
    {"total": 123, "days": {"2026-02-27": {"total": 12}}}"""
    if n <= 0:
        return

    USAGE_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(USAGE_PATH.with_suffix(".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)  # the API and the pipeline both count calls
        usage = _read_usage()
        usage.setdefault("total", 0)
        day_obj = usage.setdefault("days", {}).setdefault(_today_key(), {"total": 0})
        usage["total"] += n
        day_obj["total"] = day_obj.get("total", 0) + n
        _atomic_write(USAGE_PATH, usage)


def month_total() -> int:
    """Calls recorded so far this calendar month (New York time, like the day keys)."""
    month = _today_key()[:7]
    return sum(int(d.get("total", 0)) for day, d in _read_usage().get("days", {}).items()
               if day.startswith(month))
