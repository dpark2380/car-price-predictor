import pandas as pd

from scheduler import runner


def _run(monkeypatch, dupes):
    calls = []
    monkeypatch.setattr(runner, "run_validation", lambda s: {"null_price": 3, "training_duplicate_vins": dupes})
    monkeypatch.setattr(runner, "log_validation", lambda c: None)
    monkeypatch.setattr(runner, "log_training", lambda r: None)
    monkeypatch.setattr(runner.pipeline, "train", lambda df: calls.append(df))

    class Repo:
        session = None
        get_training_listings_df = staticmethod(lambda: pd.DataFrame({"price": [1]}))

    runner.ml_train_job(Repo())
    return calls


def test_hard_failure_skips_training(monkeypatch):
    assert _run(monkeypatch, 2) == []


def test_clean_counts_train(monkeypatch):
    assert len(_run(monkeypatch, 0)) == 1
