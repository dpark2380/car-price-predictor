"""
scraper/data_ingest.py — Marketcheck API data ingestion
"""

import os
import time
import random
import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path

import requests
from dotenv import load_dotenv
from loguru import logger

from scraper.api_usage import increment_call, month_total
from env_utils import env_int

load_dotenv()

API_KEY = os.getenv("MARKETCHECK_API_KEY", "")
RADIUS  = env_int("MARKETCHECK_RADIUS", 100)
# The free plan hard-stops at 500 calls a month. Scraping may use all of it;
# the API's live Marketcheck endpoints then fail until the month resets.
MONTHLY_CALL_BUDGET = env_int("MARKETCHECK_MONTHLY_BUDGET", 500)
BASE    = "https://mc-api.marketcheck.com/v2"

CURSORS_DIR      = Path("data/cursors")


def _cursor_paths(target: str) -> tuple[Path, Path]:
    """Return (page_cursor_path, zip_cursor_path) for a given scrape target."""
    d = CURSORS_DIR
    return d / f"{target}_page.json", d / f"{target}_zip.json"


SCRAPE_ZIPS = [
    # California (core markets)
    "90001",  # Los Angeles
    "92101",  # San Diego
    "94102",  # San Francisco
    "95814",  # Sacramento
    "93721",  # Fresno

    # Pacific Northwest
    "98101",  # Seattle, WA
    "97201",  # Portland, OR
    "97401",  # Eugene, OR

    # Southwest
    "89101",  # Las Vegas, NV
    "89502",  # Reno, NV
    "85001",  # Phoenix, AZ
    "85701",  # Tucson, AZ

    # Mountain West
    "80201",  # Denver, CO
    "84101",  # Salt Lake City, UT

    # Added 2026-12: Tacoma dropped (inside Seattle's radius); these sit mostly outside
    # the existing 100-mile circles, so each run reaches cars the others can't.
    "93301",  # Bakersfield, CA
    "93101",  # Santa Barbara, CA
    "96001",  # Redding, CA
    "97501",  # Medford, OR
    "97701",  # Bend, OR
    "98901",  # Yakima, WA
    "99201",  # Spokane, WA
    "83702",  # Boise, ID
    "59101",  # Billings, MT
    "59801",  # Missoula, MT
    "82601",  # Casper, WY
    "81501",  # Grand Junction, CO
    "86001",  # Flagstaff, AZ
    "87102",  # Albuquerque, NM
]


def _load_cursor(path: Path, key: str) -> int:
    try:
        return int(json.loads(path.read_text()).get(key, 0))
    except Exception:
        return 0


def _save_cursor(path: Path, key: str, v: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({key: int(v)}))


def _make_listing_id(listing: dict) -> str:
    vin = listing.get("vin", "")
    lid = listing.get("id", "")
    raw = f"{vin}-{lid}" if vin else lid
    if not raw:
        raw = hashlib.md5(str(listing).encode()).hexdigest()
    return raw


def extract_body_type(raw: dict) -> str | None:
    """
    Extract body type from Marketcheck-like payloads.
    Tries multiple common keys and nested locations.
    """
    build = raw.get("build") or {}

    candidate = (
        build.get("body_type")
        or build.get("body_style")
        or build.get("body_subtype")
        or raw.get("body_type")
        or raw.get("body_style")
        or raw.get("vehicle_type")
        or raw.get("type")
    )

    if not candidate:
        return None

    s = str(candidate).strip()
    return s or None


def normalize_body_type(bt: str | None) -> str | None:
    """
    Normalize common variations so filtering is consistent.
    """
    if not bt:
        return None

    s = bt.strip().lower()

    aliases = {
        # SUVs
        "sport utility": "SUV",
        "sport utility vehicle": "SUV",
        "suv": "SUV",
        "crossover": "SUV",

        # Passenger cars
        "sedan": "Sedan",
        "coupe": "Coupe",
        "hatchback": "Hatchback",
        "wagon": "Wagon",
        "convertible": "Convertible",

        # Trucks/Vans
        "pickup": "Truck",
        "pickup truck": "Truck",
        "truck": "Truck",
        "cutaway": "Truck",
        "chassis cab": "Truck",
        "van": "Van",
        "minivan": "Van",
        "mini van": "Van",
        "car van": "Van",
        "cargo van": "Van",
        "passenger van": "Van",
        "combi": "Van",
        "mini mpv": "Van",

        # Sports
        "targa": "Convertible",
    }

    return aliases.get(s, bt.strip())


def _num(v, cast):
    """cast(v), or None when missing or junk (the feed mixes "2.0", 2.0, "", None)."""
    try:
        return None if v in (None, "") else cast(float(v))
    except (TypeError, ValueError):
        return None


def _dt(v):
    """Naive UTC datetime from the feed's epoch seconds (ref_price_dt) or ISO text (first_seen_at_mc_date); None if neither."""
    try:
        if isinstance(v, str):
            return datetime.fromisoformat(v.replace("Z", "+00:00")).astimezone(timezone.utc).replace(tzinfo=None)
        return datetime.fromtimestamp(float(v), timezone.utc).replace(tzinfo=None)
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def map_listing(raw: dict, source: str = "marketcheck") -> dict | None:
    try:
        build  = raw.get("build") or {}
        dealer = raw.get("dealer") or {}

        price   = raw.get("price") or raw.get("dp_price")
        mileage = raw.get("miles")
        year    = build.get("year") or raw.get("year")
        make    = build.get("make") or raw.get("make")
        model   = build.get("model") or raw.get("model")

        if not all([price, mileage, year, make, model]):
            return None
        if not (str(make).strip() and str(model).strip()):
            return None
        if float(price) > 100_000:
            return None

        listing_id = _make_listing_id(raw)

        body_type = normalize_body_type(extract_body_type(raw))

        # Dealer-hosted photos only (media.photo_links). Marketcheck's own
        # cached copies (photo_links_cached) embed the api_key and count
        # against the account, so never pass on a URL that mentions either.
        photos = list(dict.fromkeys(u for u in ((raw.get("media") or {}).get("photo_links") or [])
                                    if isinstance(u, str) and u.startswith("https://")
                                    and "api_key" not in u and "marketcheck" not in u.lower()
                                    and not _PLACEHOLDER_PHOTO.search(u)))
        return {
            "listing_id":     listing_id,
            "vin":            raw.get("vin"),
            "url":            raw.get("vdp_url") or raw.get("dealer_vdp_url"),
            "scrape_source":  source,
            "year":           int(year),
            "make":           str(make),
            "model":          str(model),
            "trim":           build.get("trim"),

            # NEW (preferred)
            "body_type":      body_type,
            # Keep existing field for backwards compatibility with your DB/schema
            "body_style":     body_type,

            "condition":      raw.get("car_type", "used"),
            "exterior_color": raw.get("exterior_color"),
            "price":          float(price),
            "mileage":        int(mileage),
            "dealer_name":    dealer.get("name"),
            # Search results carry no accident/owner history or dealer rating
            # (those columns were always 0/1/NULL); these come free with them.
            "dealer_type":    dealer.get("dealer_type"),
            "dealer_phone":   dealer.get("phone"),
            "dealer_street":  dealer.get("street"),
            "transmission":   build.get("transmission"),
            "drivetrain":     build.get("drivetrain"),
            "fuel_type":      build.get("fuel_type"),
            "powertrain_type": build.get("powertrain_type"),
            "engine_size":    _num(build.get("engine_size"), float),
            "cylinders":      _num(build.get("cylinders"), int),
            "doors":          _num(build.get("doors"), int),
            "seats":          _num(build.get("std_seating"), int),
            "city_mpg":       _num(build.get("city_mpg"), int),
            "highway_mpg":    _num(build.get("highway_mpg"), int),
            # Dealer-reported; only franchise dealers ever say True, so False
            # means "not reported", not "several owners".
            "carfax_1_owner": None if raw.get("carfax_1_owner") is None else int(bool(raw["carfax_1_owner"])),
            # Price-cut history: outcomes of pricing, for the deal display and
            # validation only, never price-model features.
            "msrp":           _num(raw.get("msrp"), float) or None,   # <= 0 is junk
            "ref_price":      _num(raw.get("ref_price"), float),
            "price_change_percent": _num(raw.get("price_change_percent"), float),
            "dom_active":     _num(raw.get("dom_active"), int),
            "fees":           _num(raw.get("fees"), float),
            "price_includes_fees": None if raw.get("price_includes_fees") is None else int(bool(raw["price_includes_fees"])),
            "acv":            _num(raw.get("acv"), float) or None,   # <= 0 is junk
            "is_acv_inferred": None if raw.get("is_acv_inferred") is None else int(bool(raw["is_acv_inferred"])),
            "discounts":      _num(raw.get("discounts"), float),
            "base_ext_color": raw.get("base_ext_color"),
            "base_int_color": raw.get("base_int_color"),
            "interior_color": raw.get("interior_color"),
            "is_certified":   int(bool(raw.get("is_certified"))),   # only sent when certified
            "stock_no":       raw.get("stock_no"),
            "dos_active":     _num(raw.get("dos_active"), int),
            "dealer_website": dealer.get("website"),
            "dealer_msa_code": dealer.get("msa_code"),
            "overall_length": _num(build.get("overall_length"), float),
            "ref_price_dt":   _dt(raw.get("ref_price_dt")),
            "ref_miles":      _num(raw.get("ref_miles"), int),
            "ref_miles_dt":   _dt(raw.get("ref_miles_dt")),
            "first_seen_at_mc_date":     _dt(raw.get("first_seen_at_mc_date")),
            "first_seen_at_source_date": _dt(raw.get("first_seen_at_source_date")),
            "location_city":  dealer.get("city"),
            "location_state": dealer.get("state"),
            "location_zip":   dealer.get("zip"),
            "days_listed":    _num(raw.get("dom"), int) or 0,
            "photo_url":      photos[0] if photos else None,
            "photo_urls":     json.dumps(photos) if photos else None,
        }
    except Exception as e:
        logger.warning(f"map_listing failed: {e}")
        return None


# Dealer sites' "no photo yet" images, e.g. vehicle-image-notavailable-320x240.jpg
# Dealer stand-ins for a missing photo; the last four were found on live listings
# (2026-11-08): notfound.jpg, photo_unavailable_640.png, *_newarrivalphoto.jpg
# ("Photos coming soon"), and goxee's napic_944_gt.png (a covered car).
_PLACEHOLDER_PHOTO = re.compile(
    r"not-?available|no-?image|no-?photo|coming-?soon|placeholder|not-?found|unavailable|new-?arrival|/na/napic", re.I)


def _redact(e) -> str:
    """requests puts the full URL, api_key included, in its error messages."""
    return str(e).replace(API_KEY, "<api_key>") if API_KEY else str(e)


SCRAPE_CALLS_LOG = Path("logs/scrape_calls.jsonl")
# The latest raw response, so we can see which fields our plan actually fills
# before mapping more of them (map_listing keeps a small subset).
SCRAPE_SAMPLE = Path("logs/marketcheck_sample.json")


def _log_call(search: dict, body: dict) -> None:
    """One JSON line per Marketcheck call: the search and the listing_ids it
    returned. A later call with the same search that lacks a listing is the
    only evidence we get that it sold, since coverage is partial and rotating."""
    try:
        SCRAPE_CALLS_LOG.parent.mkdir(exist_ok=True)
        with SCRAPE_CALLS_LOG.open("a") as f:
            f.write(json.dumps({
                "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                **search, "num_found": body.get("num_found"),
                "listing_ids": [_make_listing_id(l) for l in body.get("listings", [])],
            }) + "\n")
        # The key rides in URLs inside the body: redact it, keep the file private.
        fd = os.open(SCRAPE_SAMPLE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(_redact(json.dumps(body, indent=1)))
        os.chmod(SCRAPE_SAMPLE, 0o600)  # O_CREAT mode doesn't tighten an existing file
    except Exception as e:  # never let logging cost a paid call's results
        logger.warning(f"  Could not write {SCRAPE_CALLS_LOG}: {e}")


failed_calls = 0  # MarketCheck search calls that errored this process (not 422 resets); the runner checks it


def fetch_listings(
    page_cursor_path: Path,
    zip_cursor_path: Path,
    rows_per_call: int = 50,
    max_calls: int = 1,
    pages_in_rotation: int = 10,
    **params,
) -> list:
    """
    Rotates through pages across runs by persisting a cursor.

    - start_offset = (page_cursor % pages_in_rotation) * rows_per_call
    - start = start_offset + i*rows_per_call

    Cursor update (auto-reset):
      - if any call returns 0 listings -> reset cursor to 0
      - if any call returns < rows_per_call -> treat as last page, reset to 0
      - else advance cursor by max_calls (wrap by pages_in_rotation)
    """
    global failed_calls
    all_listings: list = []

    if pages_in_rotation < 1:
        pages_in_rotation = 1

    # Rotate zip each run (per-target cursor)
    zip_idx = _load_cursor(zip_cursor_path, "idx")
    _active_zip = SCRAPE_ZIPS[zip_idx % len(SCRAPE_ZIPS)]
    _save_cursor(zip_cursor_path, "idx", (zip_idx + 1) % len(SCRAPE_ZIPS))

    page_cursor = _load_cursor(page_cursor_path, "page")
    start_offset = (page_cursor % pages_in_rotation) * rows_per_call

    # Always call start=0 first: with sort_by=dom ascending it holds the newest
    # listings (the API's default order is distance). Remaining calls explore the
    # rotated offset for deeper inventory. Deduplicate so we don't double-call when offset=0.
    _call_starts = [0]
    for i in range(max_calls - 1):
        pos = start_offset + i * rows_per_call
        if pos not in _call_starts:
            _call_starts.append(pos)

    reset_to_zero = False

    for _call_idx, start in enumerate(_call_starts):
        if month_total() >= MONTHLY_CALL_BUDGET:
            logger.warning(f"  Monthly Marketcheck budget reached ({MONTHLY_CALL_BUDGET} calls); skipping")
            break
        logger.info(f"  Marketcheck call {_call_idx+1}/{len(_call_starts)} (start={start})")

        try:
            # IMPORTANT: don't mutate params across iterations
            _params = dict(params)

            increment_call()
            r = requests.get(
                f"{BASE}/search/car/active",
                params={
                    "api_key":  API_KEY,
                    "zip":      _active_zip,
                    "radius":   RADIUS,
                    "rows":     rows_per_call,
                    "start":    start,
                    "car_type": _params.pop("car_type", "used"),
                    "sort_by":  "dom",   # newest first, so revisits find cars posted since
                    "sort_order": "asc",
                    **_params,
                },
                timeout=15,
            )
            r.raise_for_status()

            body = r.json()
            listings = body.get("listings", [])
            _log_call({"zip": _active_zip, "radius": RADIUS, "rows": rows_per_call, "start": start, **params}, body)
            got = len(listings)
            logger.info(f"  Got {got} listings (total: {len(all_listings) + got})")

            if got == 0:
                # Past the end; reset next run
                reset_to_zero = True
                break

            all_listings.extend(listings)

            if got < rows_per_call:
                # Partial page -> likely last page; reset next run
                reset_to_zero = True
                break

            time.sleep(random.uniform(0.5, 1.2))

        except requests.HTTPError as e:
            if e.response is not None and e.response.status_code == 422:
                # 422 means start offset exceeds available listings — reset cursor
                logger.warning(f"  Marketcheck 422: start offset too high, resetting page cursor")
                reset_to_zero = True
            else:
                logger.warning(f"  Marketcheck call failed: {_redact(e)}")
                reset_to_zero = False
                failed_calls += 1
            break
        except Exception as e:
            logger.warning(f"  Marketcheck call failed: {_redact(e)}")
            reset_to_zero = False
            failed_calls += 1
            break

    # Cursor update for next run
    _save_cursor(page_cursor_path, "page", 0 if reset_to_zero else (page_cursor + max_calls) % pages_in_rotation)

    return all_listings


# Map target names to additional Marketcheck API params. The filter is
# body_type, comma-separated for several; Marketcheck silently ignores
# body_style, which left all three targets running the same unfiltered search.
TARGET_PARAMS = {
    "cars":   {"body_type": "Sedan,Hatchback,Coupe,Wagon,Convertible"},
    "trucks": {"body_type": "Pickup"},
    "suvs":   {"body_type": "SUV"},
}


CALLS_PER_TARGET = 5
ROWS_PER_CALL    = 50


def scrape_search(search_target: str = "cars") -> list:
    logger.info(f"Fetching from Marketcheck: {search_target} (zip=rotating, radius={RADIUS}mi)")
    params = TARGET_PARAMS.get(search_target, {})

    # Each target gets its own cursor files so runs don't interfere with each other
    page_cursor_path, zip_cursor_path = _cursor_paths(search_target)

    raw_listings = fetch_listings(
        page_cursor_path,
        zip_cursor_path,
        rows_per_call=ROWS_PER_CALL,
        max_calls=CALLS_PER_TARGET,
        # Marketcheck rejects start >= 500 (422, and the call still
        # counts). Calls go to start=0 plus 4 pages from the cursor, so
        # cursor offsets 0-300 (7 pages) keep every start at or below 450.
        pages_in_rotation=7,
        car_type="used",
        **params,
    )

    mapped  = [map_listing(r, search_target) for r in raw_listings]
    cleaned = [l for l in mapped if l is not None]
    logger.info(f"Mapped {len(cleaned)}/{len(raw_listings)} listings successfully")
    return cleaned


MC_URL = "https://api.marketcheck.com/v2"
CALL_CAP = 480  # the plan allows 500 a month; leave room for the scraper
RANGES = {"hp": (40, 2000), "torque": (40, 2500), "zero_to_sixty": (1.5, 25.0)}


def mc_get(path: str, params: dict) -> dict | list:
    """One counted MarketCheck GET; refuses past CALL_CAP. Errors carry no api key."""
    if month_total() >= CALL_CAP:
        raise RuntimeError(f"month's call count is at {CALL_CAP}, not calling")
    increment_call()
    try:
        r = requests.get(f"{MC_URL}/{path}", params={"api_key": API_KEY, **params}, timeout=30)
        r.raise_for_status()
        return r.json()
    except Exception as e:
        raise RuntimeError(_redact(e)) from None


def extract(payload: dict) -> tuple[dict, dict]:
    """({hp, torque, zero_to_sixty}, {field: option code or "STANDARD"}); implausible or missing values are left out."""
    equip = payload.get("installed_equipment") if isinstance(payload, dict) else None
    vals, src = {}, {}
    for code in sorted(equip or {}, key=lambda c: c != "STANDARD"):  # STANDARD first, options override
        for e in equip[code] if isinstance(equip[code], list) else []:
            if not isinstance(e, dict) or str(e.get("category")).lower() != "engine":
                continue
            a = str(e.get("attribute")).lower()
            field = "hp" if "power" in a and "hp" in a else "torque" if "torque" in a and "lb" in a else "zero_to_sixty" if "0-60" in a else None
            m = re.search(r"\d+(?:\.\d+)?", str(e.get("value")))  # "600/608" -> 600
            if field and m and RANGES[field][0] <= float(m[0]) <= RANGES[field][1]:
                vals[field] = float(m[0]) if field == "zero_to_sixty" else int(float(m[0]))
                src[field] = code
    return vals, src
