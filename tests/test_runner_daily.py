"""
tests/test_runner_daily.py — a boot-time start skips the full run when today's already finished; a manual start does not.
Run: PYTHONPATH=. python3 tests/test_runner_daily.py
"""
import sys
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from scheduler import runner


def test_a_boot_start_after_todays_run_does_nothing():
    calls = []
    saved = (runner.LAST_RUN, runner.run_all, runner.wait_for_network, runner.init_db, sys.argv, runner.minutes_since_boot)
    with TemporaryDirectory() as d:
        runner.LAST_RUN = Path(d) / "last.txt"
        runner.run_all = lambda engine: calls.append("run")
        runner.wait_for_network = lambda: True
        runner.init_db = lambda: None
        runner.minutes_since_boot = lambda: 2  # launchd's start at boot
        runner.warm_api = runner.purge_cloudflare_cache = runner.ping_healthcheck = lambda *a: None
        sys.argv = ["runner.py"]
        try:
            runner.main()
            assert calls == ["run"] and runner.LAST_RUN.read_text() == datetime.now().date().isoformat()
            runner.main()
            assert calls == ["run"]  # skipped
            runner.minutes_since_boot = lambda: 300  # a manual kickstart later in the day
            runner.main()
            assert calls == ["run", "run"]
        finally:
            runner.LAST_RUN, runner.run_all, runner.wait_for_network, runner.init_db, sys.argv, runner.minutes_since_boot = saved


if __name__ == "__main__":
    test_a_boot_start_after_todays_run_does_nothing()
    print("ok")
