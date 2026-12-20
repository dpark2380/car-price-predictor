"""
tests/test_failure_modes.py — failures that must be loud: every MarketCheck call failing, a damaged
call counter, two processes counting at once, and our own network failing during the dealer check.
Run: PYTHONPATH=. python3 tests/test_failure_modes.py
"""
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

from scheduler import runner
from scraper import api_usage, data_ingest, dealer_sites


def _count(path, n):
    api_usage.USAGE_PATH = Path(path)
    for _ in range(n):
        api_usage.increment_call()


def test_the_call_counter_loses_nothing_and_refuses_a_damaged_file():
    real = api_usage.USAGE_PATH
    with TemporaryDirectory() as d:
        api_usage.USAGE_PATH = Path(d) / "usage.json"
        try:
            with ProcessPoolExecutor(4) as ex:
                list(ex.map(_count, [api_usage.USAGE_PATH] * 4, [25] * 4))
            assert api_usage.month_total() == 100
            api_usage.USAGE_PATH.write_text("")  # what a power cut mid-write used to leave
            try:
                api_usage.month_total()
                assert False, "a damaged counter must not read as zero"
            except RuntimeError:
                pass
        finally:
            api_usage.USAGE_PATH = real


def test_a_run_where_every_marketcheck_call_failed_is_a_failure():
    real = (runner.scrape_job, runner.month_end_topup, runner.get_session)
    calls = []

    def all_failed(repo):
        data_ingest.failed_calls += 3
        return 0
    runner.scrape_job, runner.month_end_topup = all_failed, lambda repo: calls.append("topup")
    runner.get_session = lambda engine: type("S", (), {"close": lambda self: None})()
    try:
        runner.run_all(None)
        assert False, "should have raised"
    except RuntimeError:
        assert calls == []  # stopped before the top-up and the retrain
    finally:
        runner.scrape_job, runner.month_end_topup, runner.get_session = real


def test_our_network_down_during_the_dealer_check_keeps_the_previous_results():
    hosts = [f"d{i}.example" for i in range(10)]
    repo = type("R", (), {})()
    repo.session = type("S", (), {"query": lambda self, *a: type("Q", (), {"filter": lambda q, *a: type("F", (), {"all": lambda f: [(f"https://{h}/x",) for h in hosts]})()})()})()
    real = (dealer_sites.find_down, dealer_sites.save_down)
    saved = []
    dealer_sites.save_down = lambda down, n: saved.append(len(down))
    try:
        dealer_sites.find_down = lambda hs: sorted(hs)  # everything unreachable
        runner.dealer_check_job(repo)
        assert saved == []
        dealer_sites.find_down = lambda hs: sorted(hs)[:2]  # a normal day
        runner.dealer_check_job(repo)
        assert saved == [2]
    finally:
        dealer_sites.find_down, dealer_sites.save_down = real


if __name__ == "__main__":
    for n, f in list(globals().items()):
        if n.startswith("test_"):
            f()
    print("ok")
