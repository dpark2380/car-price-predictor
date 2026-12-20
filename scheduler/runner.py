"""
scheduler/runner.py — Runs scrape → train → score once, then exits.

No flag runs all three; --scrape-only / --train-only / --score-only run one;
--specs backfills detail-page specs from NHTSA.
Scheduling lives outside this script (launchd, see deploy/macmini/).
"""

import argparse
import csv
import os
import shutil
import subprocess
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from loguru import logger

from db.models import init_db, get_session
from db.repository import ListingRepository, PredictionRepository
from db.validation import run_validation
from scraper.api_usage import NY_TZ, month_total
from scraper.data_ingest import scrape_search, CALLS_PER_TARGET, MONTHLY_CALL_BUDGET, TARGET_PARAMS
from scraper import data_ingest, dealer_sites, vehicle_photos, vehicle_specs
from ml import pipeline
from env_utils import env_int

LOGS_DIR = Path("logs")

# See ListingRepository.mark_stale_inactive for why this is generous rather
# than per-run: the scraper only re-confirms a rotating slice of inventory
# each run (each zip comes round every ~15 days on the daily schedule), so
# "unseen for N days" needs headroom for that coverage cycle. 60 days is about
# four cycles; a listing typically stays up ~18 days. It was 180 while the
# laptop schedule left months-long gaps; a deactivated listing that is seen
# again is reactivated on upsert. Display only: training and scoring use
# every listing seen in the last 180 days, active or not.
INACTIVE_AFTER_DAYS = env_int("INACTIVE_AFTER_DAYS", 60)
# Free NHTSA calls per daily run for detail-page specs: ~460 new VINs a day need
# ~10 batch calls plus a few calls per new year/make/model. `--specs` backfills
# with no cap.
SPECS_DAILY_CALLS = env_int("SPECS_DAILY_CALLS", 300)
# Auto.dev photo lookups per daily run. 30 x 31 days stays under the free
# plan's 1,000 calls a month; ~16 new photo-less listings arrive a day, and
# spare calls work back through older ones. ponytail: daily cap, not a month
# counter; track usage like api_usage if the plan or volume changes.
PHOTOS_DAILY_CALLS = env_int("PHOTOS_DAILY_CALLS", 30)

# ── Persistent run logging ────────────────────────────────────────────────────

def _append_csv(path: Path, row: dict) -> None:
    """Append one row to a CSV log, writing headers on first write. If the
    columns changed, the file is rewritten under the new header (columns no
    longer logged are dropped; the old file is kept as <name>.bak)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    old = None
    if path.exists():
        with open(path, newline="", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            if reader.fieldnames != list(row):
                old = list(reader)
        if old is not None:
            shutil.copy(path, path.with_name(path.name + ".bak"))
    with open(path, "a" if path.exists() and old is None else "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(row), extrasaction="ignore")
        if old is not None or f.tell() == 0:
            writer.writeheader()
            writer.writerows(old or [])
        writer.writerow(row)


def log_scrape(new: int, updated: int, total_active: int, targets: list[str]) -> None:
    row = {
        "timestamp":    datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M"),
        "new":          new,
        "updated":      updated,
        "total_active": total_active,
        "targets":      "|".join(targets),
    }
    _append_csv(LOGS_DIR / "scrape_log.csv", row)


def log_training(result: dict) -> None:
    metrics = result.get("metrics", {})

    def m(model: str, key: str):
        return round(metrics.get(model, {}).get(key, float("nan")), 1) if model in metrics else ""

    row = {
        "timestamp":          datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M"),
        "model_version":      result.get("version", ""),
        "n_rows":             result.get("n", ""),
        "train_rows":         result.get("train_rows", ""),
        "test_rows":          result.get("test_rows", ""),
        "selected_model":     result.get("selected_model", ""),
        "selected_mae":       m(result.get("selected_model"), "mae"),
        # per-candidate MAE
        "linear_mae":         m("linear", "mae"),
        "rf_mae":             m("rf", "mae"),
        "xgb_mae":            m("xgb", "mae"),
        # XGB detail
        "xgb_rmse":           m("xgb", "rmse"),
        "xgb_luxury_mae":     m("xgb", "luxury_mae"),
        "xgb_nonlux_mae":     m("xgb", "nonlux_mae"),
        # XGB hyperparams (returned only when XGB was tuned)
        "xgb_lr":             result.get("xgb_lr", ""),
        "xgb_n_estimators":   result.get("xgb_n_estimators", ""),
    }
    _append_csv(LOGS_DIR / "training_log.csv", row)


def log_validation(counts: dict) -> None:
    """One row per retrain, so e.g. duplicate_vins can be tracked over time.
    ponytail: header is written once; adding a check to validation.sql needs a
    fresh validation_log.csv (columns would misalign otherwise)."""
    row = {"timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M"), **counts}
    _append_csv(LOGS_DIR / "validation_log.csv", row)


# ── Jobs ──────────────────────────────────────────────────────────────────────

def scrape_job(repo: ListingRepository):
    logger.info("▶ Scrape job starting")
    total_new = 0
    total_upd = 0
    target_names = []
    fetched = 0

    for name in TARGET_PARAMS:
        logger.info(f"  Scraping: {name}")
        listings = scrape_search(search_target=name) or []
        fetched += len(listings)
        if listings:
            ins, upd = repo.upsert_listings(listings)
            total_new += ins
            total_upd += upd
            target_names.append(name)

    deactivated = repo.mark_stale_inactive(INACTIVE_AFTER_DAYS)
    total_active = repo.count_active()
    logger.info(
        f"▶ Scrape job done | new={total_new} updated={total_upd} "
        f"deactivated={deactivated} (unseen {INACTIVE_AFTER_DAYS}+ days) active={total_active}"
    )
    log_scrape(total_new, total_upd, total_active, target_names)
    return fetched


def month_end_topup(repo, now: datetime | None = None) -> int:
    """
    On the last day of the month (New York time, like the usage counter),
    repeat the scrape until the monthly budget can't fit another pass, so
    calls the daily runs left unused (~50 a month, more after downtime) aren't
    wasted. Returns the number of extra passes.
    """
    now = now or datetime.now(NY_TZ)
    if (now + timedelta(days=1)).month == now.month:
        return 0
    per_pass = CALLS_PER_TARGET * len(TARGET_PARAMS)
    passes = 0
    while passes < 20 and month_total() + per_pass <= MONTHLY_CALL_BUDGET:
        before = month_total()
        logger.info(f"▶ Month-end top-up pass {passes + 1} ({MONTHLY_CALL_BUDGET - before} calls left)")
        scrape_job(repo)
        passes += 1
        if month_total() == before:  # no call went out (API down?): don't spin
            break
    return passes


def score_job(repo: ListingRepository, pred_repo: PredictionRepository):
    logger.info("▶ Score job starting")
    # Includes recently-deactivated listings too, so predictions stay ready
    # for them (e.g. if a listing gets re-seen and reactivated later) even
    # though the live results endpoint only ever surfaces active ones.
    df = repo.get_scoring_listings_df()
    if df.empty:
        logger.warning("No listings to score")
        return

    predictions = pipeline.score_listings(df) or []
    if predictions:
        pred_repo.save_predictions(predictions)

    logger.info("▶ Score job done")


def ml_train_job(repo: ListingRepository):
    logger.info("▶ ML train job starting")

    counts = run_validation(repo.session)
    logger.info("Data validation: " + ", ".join(f"{k}={v}" for k, v in counts.items()))
    log_validation(counts)
    # Other counts are rows training_listings_v already drops, or scoring
    # leftovers; a VIN repeated inside the view itself would leak across folds.
    if counts.get("training_duplicate_vins"):
        logger.error(f"Skipping training: training_duplicate_vins={counts['training_duplicate_vins']} (must be 0)")
        return

    # All training filters live in the training_listings_v SQL view
    # (db/models.py); recently-delisted listings stay in — their data is
    # still real signal, only the live results endpoint excludes them.
    df = repo.get_training_listings_df()
    if df.empty:
        logger.warning("No data to train on")
        return

    result = pipeline.train(df)

    if result is None:
        logger.warning("Training did not run (insufficient data)")
        return

    log_training(result)
    logger.info("▶ ML train job complete")


def dealer_check_job(repo: ListingRepository):
    """Record which dealer websites are down, so the site can hide their ads."""
    from db.models import CarListing
    urls = repo.session.query(CarListing.url).filter(CarListing.is_active == 1).all()
    hosts = {dealer_sites.host_of(u) for (u,) in urls} - {None}
    down = dealer_sites.find_down(hosts)
    if len(down) > len(hosts) / 2:  # normally about a fifth: this is our network, not the dealers
        logger.warning(f"Dealer check: {len(down)} of {len(hosts)} unreachable, so keeping the previous results")
        return
    dealer_sites.save_down(down, len(hosts))
    logger.info(f"▶ Dealer sites checked: {len(down)} of {len(hosts)} unreachable")


def specs_job(repo: ListingRepository, max_calls: int | None):
    """Fetch free NHTSA specs for active listings that lack them."""
    calls = vehicle_specs.fill_missing(repo.session, max_calls)
    logger.info(f"▶ Specs job done: {calls} NHTSA calls")


def run_all(engine):
    session = get_session(engine)
    repo = ListingRepository(session)
    pred = PredictionRepository(session)
    try:
        failed_before = data_ingest.failed_calls
        if not scrape_job(repo) and data_ingest.failed_calls > failed_before:
            # A bad key or a spent quota would otherwise "succeed" nightly while listings age off the site.
            raise RuntimeError("Every MarketCheck search call failed; stopping before retraining on unchanged data")
        month_end_topup(repo)
        ml_train_job(repo)
        score_job(repo, pred)
        try:
            dealer_check_job(repo)
        except Exception as e:  # never fail the run over a link check
            logger.warning(f"Dealer site check failed: {e}")
        try:
            vehicle_photos.fill_missing(repo.session, PHOTOS_DAILY_CALLS)
        except Exception as e:  # a missing photo only shows the car outline
            repo.session.rollback()
            logger.warning(f"Photo lookup failed: {e}")
        try:
            specs_job(repo, SPECS_DAILY_CALLS)
        except Exception as e:  # specs are a nice-to-have on the detail page
            repo.session.rollback()
            logger.warning(f"Specs job failed: {e}")
    finally:
        session.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--scrape-only", action="store_true")
    parser.add_argument("--train-only", action="store_true")
    parser.add_argument("--score-only", action="store_true")
    parser.add_argument("--check-dealers", action="store_true")
    parser.add_argument("--specs", action="store_true", help="backfill NHTSA specs, no call cap")
    args = parser.parse_args()

    engine = init_db()

    if any(vars(args).values()):
        session = get_session(engine)
        repo = ListingRepository(session)
        try:
            if args.scrape_only:
                scrape_job(repo)
            elif args.train_only:
                ml_train_job(repo)
            elif args.specs:
                specs_job(repo, None)
            elif args.check_dealers:
                dealer_check_job(repo)
            elif args.score_only:
                score_job(repo, PredictionRepository(session))
        finally:
            session.close()
        return

    # launchd also starts this at boot (RunAtLoad) to catch up a missed 10:00 run.
    # After a power cut on a day that already ran, that would only spend calls and retrain on the same data.
    # Only that boot start is skipped: a manual `launchctl kickstart` still runs.
    today = datetime.now().date().isoformat()
    if minutes_since_boot() < 15 and LAST_RUN.exists() and LAST_RUN.read_text().strip() == today:
        logger.info("Full run already done today; skipping")
        return
    if not wait_for_network():
        logger.error("No network after 10 minutes; skipping this run")
        ping_healthcheck("/fail")
        return
    logger.info("Running all jobs once…")
    try:
        run_all(engine)
    except Exception:
        ping_healthcheck("/fail")
        raise
    fresh = warm_api()
    purge_cloudflare_cache()
    ping_healthcheck("" if fresh else "/fail")
    LAST_RUN.write_text(today)


LAST_RUN = Path("data/last_full_run.txt")


def wait_for_network(tries: int = 60) -> bool:
    """True once MarketCheck's host answers; after a power cut the Mac boots before the router does."""
    import socket
    for _ in range(tries):
        try:
            socket.create_connection(("mc-api.marketcheck.com", 443), timeout=5).close()
            return True
        except OSError:
            time.sleep(10)
    return False


def minutes_since_boot() -> float:
    out = subprocess.run(["sysctl", "-n", "kern.boottime"], capture_output=True, text=True).stdout  # "{ sec = 1766202482, usec = ... } ..."
    return (time.time() - int(out.split("sec = ")[1].split(",")[0])) / 60


def warm_api() -> bool:
    """Have the API load this run's data before the purge, so the first visitor
    neither waits for it nor gets the old data cached at Cloudflare. The API
    marks answers from the previous data with X-Stale."""
    for _ in range(60):
        try:
            with urllib.request.urlopen("http://127.0.0.1:5001/api/stats", timeout=60) as r:
                if not r.headers.get("X-Stale"):
                    return True
        except Exception as e:
            logger.warning(f"API warm-up failed: {e}")
            return False
        time.sleep(2)
    logger.error("API still serving the previous data after 2 minutes")
    return False


def purge_cloudflare_cache() -> None:
    """Clear Cloudflare's cache (it holds API responses for 2 hours) so the
    public dashboard shows this run's data straight away. Needs
    CLOUDFLARE_ZONE_ID and a CLOUDFLARE_API_TOKEN with Zone > Cache Purge;
    unset skips it, and a failed purge only means up to 2 hours of stale data."""
    zone, token = os.getenv("CLOUDFLARE_ZONE_ID", "").strip(), os.getenv("CLOUDFLARE_API_TOKEN", "").strip()
    if not zone or not token:
        return
    req = urllib.request.Request(
        f"https://api.cloudflare.com/client/v4/zones/{zone}/purge_cache",
        data=b'{"purge_everything": true}', method="POST",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    try:
        urllib.request.urlopen(req, timeout=15)
        logger.info("Cloudflare cache purged")
    except Exception as e:
        logger.warning(f"Cloudflare cache purge failed: {e}")


def ping_healthcheck(suffix: str = "") -> None:
    """Dead-man's switch: healthchecks.io emails you if a ping is late or a /fail
    arrives. Unset HEALTHCHECK_URL disables it; a failed ping never fails the run."""
    url = os.getenv("HEALTHCHECK_URL", "").strip()
    if not url:
        return
    try:
        urllib.request.urlopen(url + suffix, timeout=10)
    except Exception as e:
        logger.warning(f"Healthcheck ping failed: {e}")


if __name__ == "__main__":
    main()
