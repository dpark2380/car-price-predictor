"""Each scrape call asks for the newest listings first, and the zip list has no repeats."""
import tempfile
from pathlib import Path

import scraper.data_ingest as di


def test_calls_sort_newest_first():
    sent = []

    class R:
        def raise_for_status(self): pass
        def json(self): return {"listings": []}

    real = (di.requests.get, di.month_total, di.increment_call, di._log_call)
    di.requests.get = lambda url, params, timeout: sent.append(params) or R()
    di.month_total, di.increment_call, di._log_call = (lambda: 0), (lambda n=1: None), (lambda *a: None)
    try:
        d = Path(tempfile.mkdtemp())
        di.fetch_listings(d / "p.json", d / "z.json", max_calls=1, car_type="used")
    finally:
        di.requests.get, di.month_total, di.increment_call, di._log_call = real
    assert sent and sent[0]["sort_by"] == "dom" and sent[0]["sort_order"] == "asc"
    assert len(di.SCRAPE_ZIPS) == len(set(di.SCRAPE_ZIPS)) == 28


if __name__ == "__main__":
    test_calls_sort_newest_first()
    print("ok")
