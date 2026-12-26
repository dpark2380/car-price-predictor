# Car Intel

Car Intel pulls live used car listings from the MarketCheck API, trains a model to estimate what each car should list for, and scores every listing from 0 to 100 on how good a deal it is. A Flask API serves the results to a React website.

## Results

Four candidates are trained on the same features and the same split: linear regression, random forest, XGBoost and a blend (XGBoost under $10k, the mean of XGBoost, CatBoost and LightGBM above).

How they're evaluated (`_vin_split` and `train` in `ml/pipeline.py`, `training_pool_v` in `db/models.py`):
- Rows come from the `training_pool_v` SQL view: price $3k-100k, mileage 0-400k, `days_listed` <= 365, last seen within 180 days, and one row per VIN (the latest snapshot). Dealers relist the same car under a new listing id, usually after a price cut, so without this the test set contains near-identical twins of training cars.
- The train/validation/test split is grouped by VIN (`GroupShuffleSplit`, seed 42): test is 20% of cars, validation is 20% of the rest (64/16/20). No VIN appears in more than one split; the audit script asserts this and records the overlap counts (all 0).
- The test split is used once, for reporting. The model is selected on validation MAE, and the bias-correction offset (`log_calibration`, median log residual) is fit on validation.
- Target: `log1p(price)`, converted back with `expm1` minus the calibration offset, as production serves it.

Held-out test results, from `models/model_card.json`, which every retrain writes and `/api/model-card` serves (model `20261215_2312`: 30,850 unique cars; 19,744 train, 4,936 val, 6,170 test). Median abs % error is `median(|pred - true| / true)`. Price segments filter on the true asking price.

| Model | Val MAE | Test MAE |
|---|---|---|
| Linear | $4,159 | $4,155 |
| Random Forest | $2,854 | $2,845 |
| XGBoost | $2,555 | $2,603 |
| Blend (selected) | $2,477 | $2,516 |

The blend on the test set, by asking price:

| Asking price | Test n | Median abs % error | MAE | Within 10% |
|---|---|---|---|---|
| Under $10k | 792 | 15.7% | $1,475 | 33.8% |
| $10-20k | 1,791 | 8.4% | $1,786 | 56.2% |
| $20-35k | 2,132 | 6.1% | $2,245 | 69.8% |
| $35-60k | 1,187 | 5.9% | $3,680 | 70.9% |
| Over $60k | 268 | 6.8% | $7,474 | 66.8% |
| All | 6,170 | 7.4% (95% CI 7.2-7.7) | $2,516 | 61.3% |

The CI is a percentile bootstrap over the test set (2,000 resamples). The blend is selected for its lowest validation MAE. XGBoost averages 5 seeds and uses squared error on the log price (see `TECHNICAL_README.md` 14.2 and 14.9).

Caveats:
- The target is the dealer's asking price, not the price the car sells for, so "error" means distance from the asking price.
- This is one random split of cars listed over the same period, not a time-ordered backtest. It measures how well the model values current inventory; it says nothing about forecasting future prices.
- Segment n is small (268 cars over $60k), and the scheduled job retrains on newer data every run, so the live model's error will drift from these figures. Each retrain rewrites the model card.
- The database and model are not committed (MarketCheck data), so the numbers reproduce only from the same DB snapshot. `scripts/holdout_audit.py` re-runs the evaluation and writes `outputs/holdout_metrics.json`, with `rows_sha256` fingerprinting the rows it evaluated.

Earlier versions of this README reported much lower error figures. Those are retracted: they came from re-splitting a live database with a random, non-VIN-grouped split, which put training cars (and relisted twins of them) into the test set.

Serving latency, from `scripts/latency_bench.py` on an Apple M5 laptop (localhost, one sequential client, Flask server as started by `python3 api.py`):

| Endpoint | p50 | p95 |
|---|---|---|
| `/api/predict` (live model inference) | 10.2 ms | 10.7 ms |
| `/api/deals?limit=100` (precomputed scores) | 13.8 ms | 16.6 ms |
| `/api/deals?min_score=0` (dashboard, all 12,843 graded listings) | 461 ms | 496 ms |

A full rescoring pass over 14,737 listings takes 0.2 s. Writing the scores to SQLite adds about 2 s.

## Architecture

```mermaid
flowchart LR
    LD[launchd on the Mac mini, daily 10:00] -->|scheduler/runner.py| SCR
    subgraph RUN[run_all, one daily run]
        direction TB
        SCR[scrape + month-end top-up] --> VAL[data validation] --> TRAIN[train] --> SCORE[score]
        SCORE --> DEAD[dealer-site check] --> PHO[photo lookups] --> SPEC[spec lookups]
    end
    MC[MarketCheck API] --> SCR
    AD[Auto.dev photos API] --> PHO
    NH[NHTSA vPIC + Safety Ratings] --> SPEC
    SCR & PHO & SPEC --> DB[(SQLite car_intel.db)]
    TRAIN --> MODEL[(models/price_predictor.joblib)]
    SCORE --> DB
    SPEC --> AFTER[Cloudflare cache purge + healthchecks.io ping]
    DB --> API[Flask API, api.py, gunicorn on 127.0.0.1:5001]
    MODEL -->|/api/predict| API
    API -->|Cloudflare Tunnel, cars-api.danielpark.fyi| WEB[React site on Cloudflare Pages, cars.danielpark.fyi]
```

Ingestion (`scraper/data_ingest.py`, `scraper/api_usage.py`) pulls active listings from the MarketCheck REST API (no HTML scraping), rotating through the search targets in `TARGET_PARAMS` (cars, trucks, SUVs) and zip codes, and tracks the monthly call quota. Each listing keeps the first https dealer photo MarketCheck sends.

Three enrichment steps run after scoring. A failure in any of them never fails the run.
- `scraper/dealer_sites.py` checks that each dealer website is reachable. The API hides ads whose site is down.
- `scraper/vehicle_photos.py` asks Auto.dev for a photo for listings MarketCheck sent without one: up to 30 calls a night (`PHOTOS_DAILY_CALLS`), newest first, inside the free plan's 1,000 a month. A VIN with no photo is retried after 14 days. A later MarketCheck photo replaces the Auto.dev one.
- `scraper/vehicle_specs.py` fetches free NHTSA data for the listing page's spec sheet: a VIN decode (engine, safety equipment, weight), dimensions and crash-test ratings by year/make/model. Up to 300 calls a night (`SPECS_DAILY_CALLS`); `scheduler/runner.py --specs` backfills with no cap.

Storage (`db/models.py`, `db/repository.py`) is a SQLite database accessed through SQLAlchemy:

| Table | Holds |
|---|---|
| `car_listings` | One row per listing, upserted by `listing_id`; stale listings are marked inactive, not deleted (54,899 rows, 30,769 active, 41,898 distinct VINs on 2026-12-17) |
| `vin_price_history` | One point per change of a car's price or miles, keyed by VIN, from the nightly scrape, the feed's earlier price (`ref`) and `scripts/backfill_price_history.py`; the Market car page's chart |
| `predictions` | Every scoring run's predicted price, deal score and model version |
| `vin_specs`, `model_specs` | Cached NHTSA data, per VIN pattern and per year/make/model |
| `vin_photos` | Which VINs Auto.dev was asked about, and whether it had a photo |
| `engine_specs` | Horsepower and torque found by web search (`scripts/specs_search_backfill.py`) |
| `vin_history`, `vin_options` | On-demand MarketCheck listing history and options decode for one VIN (`/api/history`, `/api/options`) |

The scheduled run (`scheduler/runner.py`) does the scrape, validation, training, scoring and enrichment steps in order. It then purges the Cloudflare cache so the site shows the new data, and pings healthchecks.io, which sends an email if a run is late or fails. In production a launchd daemon starts it daily (see Running in production below).

Modeling (`ml/pipeline.py`) builds engineered features (vehicle age, mileage transforms, cohort medians, luxury/body-type flags, one-hot categoricals), trains and compares the four model families above, and persists the winner with its metrics and calibration offset.

The API (`api.py`) is a Flask app that reads from SQLite and the saved model to serve deals, spec sheets, stats and on-demand predictions.

The website (`frontend/src/car-intel-dashboard.jsx`) is a React app with four views, each with its own URL: home (search and top deals), listings (filters and sort), one listing (photo, price grade, facts, spec sheet, similar cars) and price check (an estimate and range for any make, model, year and mileage). The Market pages (`frontend/src/market/`) cover brands, models, single cars (`/car/<vin>`) and how the model works. Shared components live in `frontend/src/components/`. Colours, fonts and motion timings are tokens in `frontend/src/theme.css`, which defines a light and a dark theme. It calls the API at `REACT_APP_API_URL` (defaults to `http://localhost:5001/api`).

### Running in production

The pipeline and the API run unattended on an always-on Mac mini as macOS LaunchDaemons, so they start at boot without anyone logging in. The website is hosted on Cloudflare Pages. The plists, setup and install scripts are in [`deploy/macmini/`](deploy/macmini/README.md).

| Service | launchd label | What it runs |
|---|---|---|
| Pipeline | `com.carintel.pipeline` | `scheduler/runner.py` at boot and daily at 10:00 local time: scrape → data validation → train → score → dealer-site check → photo lookups → spec lookups → cache purge |
| API | `com.carintel.api` | `api.py` under gunicorn on 127.0.0.1:5001, restarted if it exits; public at https://cars-api.danielpark.fyi through a Cloudflare Tunnel |
| Website | Cloudflare Pages | https://cars.danielpark.fyi, rebuilt on every push to `main` |

Each run makes up to 15 MarketCheck calls (5 each for cars, pickups and SUVs, around one of 28 rotating western-US zip codes, newest listings first), about 450 a month. The free plan stops at 500, and so does the scraper's monthly budget (`MARKETCHECK_MONTHLY_BUDGET`); a run that reaches it carries on with the data it has. On the last day of the month (New York time) the run repeats the scrape until the budget is spent, so calls the daily runs left unused (~50 a month, more after downtime) aren't wasted. A full run takes about 2.5 minutes: ~17 s of MarketCheck calls, ~2 min to grid-search and train the four models plus the 5 out-of-fold models, and a few seconds to rescore the active listings (30,769 as of 2026-12-17). The photo and spec lookups then add a few minutes, paced to each API's rate limit. Each run appends one row to `logs/scrape_log.csv` (new / updated / active listings), `logs/training_log.csv` (model version, row counts, the selected model and its test MAE, the linear, random forest and XGBoost test MAE, chosen XGBoost hyperparameters) and `logs/validation_log.csv` (data-quality counts from `db/validation.sql`). The full run log goes to `logs/launchd_stderr.log`. The database, model and live logs stay on the machine and are not committed.

[`outputs/run_history/`](outputs/run_history/) is a snapshot of those three CSVs as of 2026-10-16: every scheduled run since April 2026. Timestamps are UTC. Training rows before 2026-09-29 show lower MAE because they used the retracted random, non-VIN-grouped split (see Results), and runs before 2026-10-14 used the earlier model configuration.

## API reference

| Method | Endpoint | Purpose | Example response shape |
|---|---|---|---|
| GET | `/api/deals` | Graded listings, best deal first. Query: `limit` (default: all), `offset`, `min_score`, `make` and `model` (exact, any case), `body`, `drivetrain` (awd, 4wd, fwd, rwd), `fuel` (gas, hybrid, electric, diesel), `color` (black, white, silver, grey, blue, red, green, brown, other), `min_price`, `max_price`, `min_miles`, `max_miles`, `min_year`, `max_year`, `has_photo=1`, `reduced=1`, `sort` (score, featured, mpg, savings, price, mileage, year, found), `dir` (asc, desc), `seed`. Comma lists mean any of; a filter hides cars without that field; a bad value is a 400. `/api/deals/count` takes the same query and returns `{"count": N, "mpg": M}` (M = cars with a fuel-economy figure) | `[{"listing_id": "...", "year": 2021, "make": "Honda", "model": "Accord", "price": 22000, "predicted_price": 23800, "savings": 1800, "deal_score": 72.5, "deal_label": "3 Stars", "mileage": 34000, ...}]` |
| GET | `/api/facets` | Filter options: make and model names, models per make with their trims, years, body-type counts | `{"labels": {"toyota": "Toyota"}, "makes": {"toyota": {"camry": ["SE"]}}, "years": [2020], "bodies": [["SUV", 3410]]}` |
| GET | `/api/listing` | One listing with its photos and spec sheet, plus up to 4 similar cars. Required: `id`. An older id for a relisted car returns its current listing; an unknown id returns `deal: null` | `{"deal": {...}, "comps": [{...}], "photos": ["https://..."], "specs": [{...}]}` |
| GET | `/api/specs` | Spec sheet for one listing, from cached NHTSA data. Required: `id` (a `listing_id`). Empty list until the pipeline has fetched that car's data; 404 for an unknown id | `[{"group": "Engine", "rows": [["Power", "182 hp"], ...]}]` |
| GET | `/api/stats` | Global market snapshot | `{"active_listings": 12854, "graded_listings": 12843, "makes": 47, "models": 612, "avg_price": 27431.2, "price_min": 3100, "price_max": 99500, "last_updated": "2026-09-21T00:00:00Z"}` |
| GET | `/api/predict` | On-demand price prediction. Required: `make`, `model`, `year`, `mileage`. Optional: `trim`, `accident_count`, `owner_count`, `state` | `{"predicted_price": 24310.0}` |

## Deal scoring

Each listing's asking price is compared to the model's predicted fair value, and the gap is measured in units of how wrong the model typically is at that price (`_segment_errors` and `_deal_score_from_prices` in `ml/pipeline.py`). Only listings priced at or above `MIN_PRICE` ($3,000, `db/models.py:80`) are scored and shown: the model is trained on nothing cheaper.

```
diff_pct = (predicted_price - actual_price) / predicted_price * 100
z        = diff_pct / segment_error      # segment_error: median abs % error for this price band and cohort size
score    = clamp(50 + 40 * z / 3, 0, 100)
```

`segment_error` is the selected model's median absolute % error per price band (under $10k, $10-20k, $20-35k, $35-60k, over $60k, by asking price) and, within each band, per cohort size: how many other-dealer training cars share the listing's make, model and year (under 3, 3-9, 10+). A cell with under 30 rows falls back to its band's error. The errors come from the validation split plus the training cars' out-of-fold predictions, and are saved with the model at every retrain. On the current model band errors run from about 6% ($20-60k) to 16% (under $10k). Rare cars get a wider yardstick because the model is much less sure about them; with one error per band they got 4+ stars about 3x as often as common cars.

Cars the model trained on are scored with an out-of-fold prediction: one of 5 models trained without that VIN. Scored with the final model, which fits them closely, they hardly ever looked like deals.

5 Stars needs a discount of at least 3x the band's typical error. For roughly normal errors the median absolute error is about 0.67 sigma, so 3x is about 2 sigma: fewer than 1 in 40 fairly priced cars should look that cheap from model error alone. The same 20% discount is therefore 5 Stars on a $25k car (typical error ~6%) but only 3 Stars on an $8k car (~16%). Cheap cars stay listed and graded, but they need a much bigger discount before they're called a steal. When it was added, this cut 5-Star listings from 210 (73% under $10k) to 119 (2 under $10k).

A model saved before per-band errors existed falls back to a flat scale with 5 Stars at a 32% discount, which is the original formula (`50 + 1.25 * diff_pct`).

| Score | Label |
|---|---|
| 90-100 | 5 Stars |
| 75-89 | 4 Stars |
| 60-74 | 3 Stars |
| 45-59 | 2 Stars |
| 0-44 | 1 Star |

The website groups the same score into five plain-word grades of its own (`frontend/src/utils/scoreColor.js`), set so anything within about one typical error of the estimate reads as fair:

| Score | Grade on the site |
|---|---|
| 90-100 | Great deal |
| 65-89 | Good deal |
| 35-64 | Fair price |
| 15-34 | High price |
| 0-14 | Overpriced |

## Setup

The database and trained model are not committed (see Limitations). You need your own MarketCheck API key to populate them.

```bash
# 1. Create a virtual environment
python3 -m venv venv
source venv/bin/activate

# 2. Install dependencies
pip install -r requirements.txt

# 3. Configure environment
cp .env.example .env
# edit .env: set MARKETCHECK_API_KEY (required), optionally MARKETCHECK_RADIUS / PORT

# 4. Build the database and train a model from scratch
PYTHONPATH=. python3 scheduler/runner.py --scrape-only   # ingest listings into a fresh car_intel.db
PYTHONPATH=. python3 scheduler/runner.py --train-only    # train and save models/price_predictor.joblib
PYTHONPATH=. python3 scheduler/runner.py --score-only    # score listings with deal_score / predicted_price

# 5. Start the API
PYTHONPATH=. python3 api.py    # http://localhost:5001

# 6. Start the frontend
cd frontend
npx npm@10.9 install   # npm 10, as Cloudflare Pages uses; npm 11 writes a lockfile its npm ci rejects
cp .env.example .env   # optional, only needed if the API isn't on localhost:5001
npm start
```

### Scheduling

On macOS, `deploy/macmini/setup.sh` and `install.sh` install the scheduled pipeline (see Running in production). Check a run with `launchctl print system/com.carintel.pipeline` (`runs`, `last exit code`) and `tail logs/launchd_stderr.log`. The job runs the repo's `venv/bin/python3`, so the virtualenv must exist; without it launchd fails with exit code 78. Elsewhere, the cron equivalent is:

```cron
# crontab -e — daily, like the launchd job
0 3 * * * cd /path/to/Car-Price-Predictor && PYTHONPATH=. venv/bin/python3 scheduler/runner.py >> logs/cron.log 2>&1
```

## Limitations and next steps

- Tests are assert-based scripts in `tests/` (VIN-grouped split, scoring price floor, deal-score scaling, cohort features, API call budget, spec sheets, photo lookups, price history, listing filters, Market aggregates) and two frontend tests (`frontend/src/components/Select.test.jsx`, `frontend/src/urls.test.js`), not CI.
- The deal score is a simple linear heuristic on the gap between predicted and asking price. It isn't calibrated against what cars actually sell for.
- The model doesn't see vehicle condition or options data, since MarketCheck doesn't return either in structured form. That is the biggest known gap compared with commercial pricing tools.
- Retraining depends on a single always-on machine (sleep disabled by `install.sh`); there's no failover if it's off. healthchecks.io emails if a run is late or fails; the run log and `launchctl print` show why.
- The saved model is a single `models/price_predictor.joblib` file with no versioning or rollback if a bad training run gets deployed.

## Repo structure

```
Car-Price-Predictor/
├── api.py                        # Flask REST API (port 5001)
├── market.py                     # Aggregates for the Market pages
├── requirements.txt
├── .env.example                  # Backend environment variables
├── config/
│   └── trim_rankings.json        # Trim-level ranking data used in feature engineering
├── scraper/
│   ├── data_ingest.py            # MarketCheck API client, upserts into SQLite
│   ├── api_usage.py              # MarketCheck call quota tracking
│   ├── dealer_sites.py           # Which dealer websites are down
│   ├── vehicle_photos.py         # Auto.dev photos for listings without one
│   └── vehicle_specs.py          # NHTSA spec sheets for the listing page
├── db/
│   ├── models.py                 # SQLAlchemy models (the tables above) and the training view
│   ├── repository.py             # Query/CRUD layer
│   ├── price_history.py          # Per-VIN price history points
│   ├── validation.py             # Runs validation.sql
│   └── validation.sql            # Data-quality checks logged on every run
├── ml/
│   └── pipeline.py               # Feature engineering, training, scoring
├── scheduler/
│   └── runner.py                 # Orchestrates the daily run (see Architecture)
├── scripts/
│   ├── holdout_audit.py          # Held-out test metrics (outputs/holdout_metrics.json)
│   ├── model_sanity_check.py     # Directional/sanity checks on model predictions
│   └── ...                       # Experiments and benchmarks
├── research/                     # Research notes behind data-source and model decisions
├── deploy/macmini/               # LaunchDaemon plists + setup/install scripts for the always-on host
├── outputs/
│   ├── holdout_metrics.json      # Held-out test results (scripts/holdout_audit.py)
│   └── run_history/              # Snapshot of the run logs
├── tests/
│   └── test_*.py                 # Assert-based checks (see Limitations)
├── frontend/
│   ├── .env.example              # Frontend environment variables (REACT_APP_API_URL)
│   ├── public/                   # index.html, theme-init.js, _headers (CSP for Cloudflare Pages)
│   └── src/
│       ├── car-intel-dashboard.jsx  # The four views and URL routing
│       ├── ListingView.jsx       # One listing
│       ├── PriceCheck.jsx        # Price check
│       ├── urls.js               # View state in the URL
│       ├── market/               # Market pages: brands, models, cars, method
│       ├── theme.css             # Design tokens, light and dark
│       ├── index.css             # Component styles
│       ├── components/           # Select menu and shared pieces (deal pill, price bar, photos)
│       └── utils/                # Formatting and deal-grade helpers
└── data/                         # Runtime state (API usage counters, scrape cursors), gitignored
```
