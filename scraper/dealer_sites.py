"""
scraper/dealer_sites.py — which dealer websites are reachable.

A listing's "View on the dealer's website" link is useless when the dealer's
whole site is down, which a live check found for about a quarter of dealer
sites. The pipeline checks each dealer host once a day (a TCP connect, no
page fetch) and the API hides listings on hosts down 3 checks in a row. Training is
unaffected: this only changes what the public site shows.
"""

import json
import socket
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from scraper.api_usage import _atomic_write

DEALER_SITES_PATH = Path("data/dealer_sites.json")


def host_of(url: str | None) -> str | None:
    try:
        return urlparse(url).hostname if url else None
    except ValueError:
        return None


def _reachable(host: str, timeout: float, ports=(443,)) -> bool:
    for port in ports:
        try:
            socket.create_connection((host, port), timeout=timeout).close()
            return True
        except (OSError, ValueError):  # ValueError: malformed host (idna codec)
            pass
    return False


def find_down(hosts: set[str]) -> list[str]:
    """Hosts that accept no connection. A quick pass, then a slower retry of
    the failures (HTTPS or HTTP) so a momentary blip doesn't hide a dealer."""
    hosts = sorted(h for h in hosts if h)
    with ThreadPoolExecutor(32) as ex:
        first = dict(zip(hosts, ex.map(lambda h: _reachable(h, 8), hosts)))
    maybe = [h for h, ok in first.items() if not ok]
    with ThreadPoolExecutor(16) as ex:
        retry = dict(zip(maybe, ex.map(lambda h: _reachable(h, 15, (443, 80)), maybe)))
    return sorted(h for h, ok in retry.items() if not ok)


DOWN_AFTER = 3  # failed daily checks in a row before a host is hidden


def save_down(down: list[str], checked: int, path: Path = DEALER_SITES_PATH) -> None:
    """Count failed checks in a row per host; one success clears a host. A file
    from before the counts existed keeps the hosts it listed hidden."""
    try:
        old = json.loads(path.read_text())
        counts = old.get("fail_count") or dict.fromkeys(old.get("down", []), DOWN_AFTER - 1)
    except (OSError, ValueError, AttributeError):
        counts = {}
    counts = {h: counts.get(h, 0) + 1 for h in down}
    _atomic_write(path, {"checked_at": datetime.now(timezone.utc).isoformat(), "hosts_checked": checked,
                         "fail_count": counts, "down": sorted(h for h, n in counts.items() if n >= DOWN_AFTER)})


def load_down(path: Path = DEALER_SITES_PATH) -> set[str]:
    """Hosts down for DOWN_AFTER checks in a row; empty if there was no check."""
    try:
        return set(json.loads(path.read_text()).get("down", []))
    except (OSError, ValueError, AttributeError):
        return set()
