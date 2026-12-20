"""
tests/test_runner_daily.py — a boot-time start skips the full run when today's already finished.
Run: PYTHONPATH=. python3 tests/test_runner_daily.py
"""
import sys
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from scheduler import runner


def test_second_start_on_the_same_day_does_nothing():
    calls = []
    saved = (runner.LAST_RUN, runner.run_all, runner.wait_for_network, runner.init_db, sys.argv)
    with TemporaryDirectory() as d:
        runner.LAST_RUN = Path(d) / "last.txt"
        runner.run_all = lambda engine: calls.append("run")
        runner.wait_for_network = lambda: True
        runner.init_db = lambda: None
        runner.warm_api = runner.purge_cloudflare_cache = runner.ping_healthcheck = lambda *a: None
        sys.argv = ["runner.py"]
        try:
            runner.main()
            assert calls == ["run"] and runner.LAST_RUN.read_text() == datetime.now().date().isoformat()
            runner.main()
            assert calls == ["run"]  # skipped
        finally:
            runner.LAST_RUN, runner.run_all, runner.wait_for_network, runner.init_db, sys.argv = saved


if __name__ == "__main__":
    test_second_start_on_the_same_day_does_nothing()
    print("ok")
