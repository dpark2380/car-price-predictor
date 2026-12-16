"""A dealer host is hidden only after 3 failed daily checks in a row."""
import json
import tempfile
from pathlib import Path

from scraper import dealer_sites as ds


def _path():
    return Path(tempfile.mkdtemp()) / "sites.json"


def test_hidden_only_after_three_failures():
    path = _path()
    ds.save_down(["dead.example"], 2, path)
    assert ds.load_down(path) == set()
    ds.save_down(["dead.example"], 2, path)
    assert ds.load_down(path) == set()
    ds.save_down(["dead.example"], 2, path)
    assert ds.load_down(path) == {"dead.example"}


def test_one_success_clears():
    path = _path()
    for _ in range(3):
        ds.save_down(["dead.example"], 1, path)
    ds.save_down([], 1, path)
    assert ds.load_down(path) == set()
    assert json.loads(path.read_text())["fail_count"] == {}
    ds.save_down(["dead.example"], 1, path)
    assert ds.load_down(path) == set()  # count starts again


def test_old_format_file_loads_and_migrates():
    path = _path()
    path.write_text(json.dumps({"checked_at": "2026-11-22T00:00:00+00:00", "down": ["old.example"]}))
    assert ds.load_down(path) == {"old.example"}  # still read as before
    ds.save_down(["old.example"], 1, path)
    assert json.loads(path.read_text())["fail_count"] == {"old.example": 3}
    assert ds.load_down(path) == {"old.example"}  # stays hidden on first new check


def test_find_down_uses_stub_not_network(monkeypatch):
    monkeypatch.setattr(ds, "_reachable", lambda h, t, ports=(443,): h == "up.example")
    assert ds.find_down({"up.example", "dead.example"}) == ["dead.example"]
