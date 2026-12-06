# Unused MarketCheck data and free extras on the nightly call (dev, 2026-11-24)

Scope: what each nightly `GET /v2/search/car/active` call already returns that we drop or never show, and what the same call could return for free. No MarketCheck call was made for this note. Ground truth for fields is `~/car-intel/logs/marketcheck_sample.json` (one real call, 50 listings, `num_found` 36,741), code was read in the dev clone, and coverage was counted read-only on the dev `car_intel.db` (29,513 active rows).

**Verified** means seen in the sample or the code. **Documented** means read on https://docs.marketcheck.com and not tested.

## Ranked shortlist

1. **Sort the scrape by newest instead of nearest (`sort_by=last_seen` or `first_seen`, `sort_order=desc`).** Documented: default sort with a location is `dist` ascending ([Inventory Search](https://docs.marketcheck.com/docs/api/cars/inventory/inventory-search)). Verified in the sample: `dist` is ascending across the 50 rows, and 27 of 50 cars come from one dealer, 17 from a second, 6 from a third. The code comment in `fetch_listings` says the API "returns most recently posted first"; the sample shows it does not, and `last_seen_at` is not descending. The user would see fresher and more varied listings (more dealers per call, newly posted cars sooner, since the page cursor goes only to start 450). Zero extra calls, one parameter in `fetch_listings`. Risk: it changes which cars the model sees, so compare cohort mix after a few nights. Coverage: every call. Size: 1 file (`scraper/data_ingest.py`).
2. **Drive-train, fuel and engine facts on the listing page and as filters** (`drivetrain`, `transmission`, `fuel_type`, `powertrain_type`, `engine_size`, `cylinders`, `doors`, seats, MPG). Verified: already stored; in the sample 43 to 50 of 50 populated, and 49 to 51 percent of active DB rows (older rows predate the mapping). Never in the API payload. A buyer sees "AWD, 2.5L 4-cyl, 28 mpg" and can filter AWD. Size: `api.py` (add keys to the deals row and `/api/car`), `car-intel-dashboard.jsx` (facts list, one filter), about 3 files.
3. **Colour and certified flag.** `exterior_color` is stored (91.8 percent of active rows) and used by the model, but never shown or filterable; `base_ext_color` (50 of 50) is a clean family (Gray, Black) while the raw text is messy ("STELLAR BLACK METALLIC", "WHITE", "Grey"). `is_certified` (2 of 50) is dropped. The buyer sees a colour swatch and a "Certified pre-owned" tag. Needs one new column (`is_certified`, optionally `base_ext_color`) and the map. Size: `data_ingest.py`, `models.py`, `repository.py` field list, `api.py`, jsx, about 5 files.
4. **Dealer type and dealer links** (`dealer_type` stored for 51 percent of active rows; 50 of 50 in the sample; `dealer.website`, `stock_no` 33 of 50, `seller_email` 33 of 50). User sees "Franchise dealer" and a stock number to quote on the phone. Size: 3 to 4 files. Lowest risk of the dealer items; skip email.
5. **Fees.** `fees` (27 of 50, example 122) and `price_includes_fees` (27 of 50) are dropped. The user sees "Dealer fees $122 (included in price)" so asking prices compare fairly. Size: 5 files as in item 3.
6. **Use `stats=` on the same call to fill Market pages.** Documented (not tested): `stats` returns min, max, mean, median, stddev and percentiles for `price`, `miles`, `dom`, `dom_active` over the whole matching search, not just the 50 rows. Because the search filters by `body_type` and radius 100 around a rotating zip, this gives a regional price/miles/days-on-market snapshot per body type per night: a trend line for Market pages with no extra call. `MarketStats` today is built by a separate backfill script (`scripts/market_stats_backfill.py`) that costs calls. Size: new table plus a write in `fetch_listings`, a Market route and chart, about 5 files. Must test once that `stats` does not change the call count or response limits.
7. **Surface price cuts and re-sightings by sorting.** Documented sort values include `price_change_percent`, `dom_active`, `first_seen` ([Inventory Search](https://docs.marketcheck.com/docs/api/cars/inventory/inventory-search)). Using one of the five daily calls per target with `sort_by=price_change_percent&sort_order=asc` returns the biggest recent drops first (ref_price is only present on 29 of 50 listings, 37 percent of active rows in the DB). No added calls if it replaces the page-0 call. Size: 1 file; also changes cohort sampling, so only after item 1.
8. **Show `dom_180` and `dos_active` correctly instead of one "On sale for".** `dom` counts days across all appearances; `dom_active` the current stretch; `dos_active` days at this one dealer site ([definitions](https://docs.marketcheck.com/docs/guides/data/cars/inventory/data-definitions)). Verified in the sample: `dom` exceeds `dom_active` in 36 of 50 listings (re-listed cars). The site already shows both for `/car` pages, so the gain is a "listed on and off for N days" note; small value. Size: 2 files. Listed last because it is little new.

Not recommended: `carfax_1_owner` and `carfax_clean_title` on the site. Verified: the site does not show them anywhere (no hit in `api.py`, `market.py`, the dashboard or Market jsx; the column is stored and nothing reads it). That is the right outcome. In the sample, `carfax_1_owner` is False on 50 of 50 and `carfax_clean_title` is False on 41 of 50, so "False" means "dealer did not say". The docs describe them only as "Single owner history flag (If mentioned on dealer website)" and "Clean title status (If mentioned on dealer website)"; I did not find a MarketCheck sentence calling them incomplete, so that wording is the lead's, not verified by me. In the DB 12,295 active rows hold 0 and 2,229 hold 1 (the 0 is "not reported").

## Part 1 detail: how fields are handled

Classes: **a** stored and shown, **b** stored but never shown, **c** received and dropped, **d** used only by the model or pipeline. Counts below are per field path in the sample (a path under `dealer` and the same path under `mc_dealership` count separately).

| Class | Paths |
|---|---|
| a | 23 |
| b | 15 |
| c | 59 (20 of them are the `mc_dealership` copy) |
| d | 2 (`exterior_color`, `price_change_percent`) |
| Total | 99 |

Top-level response fields outside `listings`: only `num_found` (36,741). `facets`, `stats`, `range_facets`, `relevant_links` are absent because the scraper does not ask for them. `extra`, `financing_options` and `leasing_options` are also absent from the sample listings: the docs say `extra` (options, features, seller_comments, high_value_features, options_packages) belongs to the single-listing endpoint ([Car Listing Details](https://docs.marketcheck.com/docs/api/cars/vehicle-listing/car-listing)) and financing/leasing appear "when available", so features and seller comments cannot come free on the search call (one call per car). This matches `research/free_fields_research.md`.

Other verified facts:
- `car_type` is not in the response, so `map_listing` always writes `condition = "used"` (29,513 of 29,513). Harmless today because the search is `car_type=used`.
- `build.vehicle_type` is "Truck" on 50 of 50 SUVs. Do not use it. `extract_body_type` reads `build.body_type` first, so it is safe.
- `build.engine_size` is a number in the sample; `_num` copes with the feed's mixed types.
- 3 dealers and 50 distinct VINs in the sample call, 29.7 photo links per car on average (max 43). In the DB only 14.8 percent of active rows hold `photo_urls`, because the column was added late and a car's photos are only written when it is seen again in a call; sorting differently (item 1) would re-see more old cars.
- Dev DB coverage for columns added recently (`msrp`, `ref_price_dt`, `ref_miles`, `first_seen_at_*`) reads 0 percent in the dev copy, so I could not measure them from the DB; the sample shows `msrp` 50 of 50, `ref_*` 29 to 39 of 50, `first_seen_at_*` 50 of 50. Production coverage may differ from the dev copy.
- `dealer_type`, phone, street, `seats`, drivetrain and the other `build` columns sit near 49 to 51 percent for the same reason: older rows lack them.

Would a buyer or recruiter gain? Yes for items 2 to 5 in the shortlist (obvious things car sites show). No for `data_source`, `seller_type`, `inventory_type`, `in_transit`, `dist`, `heading`, the epoch duplicates, `engine_block`, `version`, dimensions and the cached photo links. `made_in` and dimensions are minor trivia. `vdp_url` and `source` are already served by `url`. `body_subtype` was not in the sample. `price_change_percent` is useful but `ref_price` already shows the same fact.

### Full field table (sample, 50 listings)

| Path | Non-empty | Example | Class | Note |
|---|---|---|---|---|
| `base_ext_color` | 50 of 50 | `Gray` | c | Colour family (Black, Gray). Would make colour filtering clean; raw exterior_color is free text ("STELLAR BLACK METALLIC"). |
| `base_int_color` | 49 of 50 | `Black` | c | Interior colour family. |
| `build.body_type` | 50 of 50 | `SUV` | a | Stored and shown; model input. |
| `build.city_mpg` | 49 of 50 | `31` | b | Stored, unshown. |
| `build.cylinders` | 43 of 50 | `4` | b | Stored, unshown. |
| `build.doors` | 50 of 50 | `5` | b | Stored, unshown. |
| `build.drivetrain` | 50 of 50 | `FWD` | b | Stored; a top buyer filter (AWD/4WD/FWD), not on the listing page. |
| `build.engine` | 43 of 50 | `1.6L I4` | c | Free-text engine "1.6L I4"; engine_size and cylinders already stored. |
| `build.engine_block` | 43 of 50 | `I` | c | I, V, flat; little value. |
| `build.engine_size` | 43 of 50 | `1.6` | b | Stored, unshown. |
| `build.fuel_type` | 50 of 50 | `Unleaded` | b | Stored, unshown. |
| `build.highway_mpg` | 49 of 50 | `36` | b | Stored, unshown. |
| `build.made_in` | 50 of 50 | `USA` | c | Country of assembly; 50 of 50; small buyer interest. |
| `build.make` | 50 of 50 | `Nissan` | a | Stored and shown; model input. |
| `build.model` | 50 of 50 | `Kicks` | a | Stored and shown; model input. |
| `build.overall_height` | 50 of 50 | `62.4` | c | Dimension, inches. |
| `build.overall_length` | 50 of 50 | `169.1` | c | Dimension, inches. |
| `build.overall_width` | 50 of 50 | `69.3` | c | Dimension, inches. |
| `build.powertrain_type` | 50 of 50 | `Combustion` | b | Stored; combustion/hybrid/EV, unshown. |
| `build.std_seating` | 50 of 50 | `5` | b | Stored as seats, unshown. |
| `build.transmission` | 50 of 50 | `CVT` | b | Stored, unshown. |
| `build.trim` | 50 of 50 | `SR` | a | Stored and shown; model input. |
| `build.vehicle_type` | 50 of 50 | `Truck` | c | Wrong in this sample: "Truck" on 50 SUVs. Do not use. |
| `build.version` | 50 of 50 | `1.6 SR` | c | Trim+engine text ("1.6 SR"); overlaps trim. |
| `build.year` | 50 of 50 | `2020` | a | Stored and shown; model input. |
| `carfax_1_owner` | 50 of 50 | `False` | b | Stored, in no API payload and no page, so the site does not present it as fact. 0 means "not reported". |
| `carfax_clean_title` | 50 of 50 | `False` | c | Dealer-claimed flag, False when unstated (41 False, 9 True). Do not present as title history. |
| `data_source` | 50 of 50 | `mc` | c | "mc" on all; no value. |
| `dealer.city` | 50 of 50 | `San Diego` | a | Stored and shown. |
| `dealer.country` | 50 of 50 | `US` | c | Constant. |
| `dealer.dealer_type` | 50 of 50 | `independent` | b | Stored; franchise vs independent is a useful buyer cue. |
| `dealer.id` | 50 of 50 | `10004553` | c | Dealer id; would let us group by dealer. |
| `dealer.latitude` | 50 of 50 | `32.758871` | c | Dealer coordinates; enables distance from a buyer. |
| `dealer.longitude` | 50 of 50 | `-117.181526` | c | Likewise. |
| `dealer.msa_code` | 50 of 50 | `7320` | c | Metro area code. |
| `dealer.name` | 50 of 50 | `Motor Max` | a | Stored and shown. |
| `dealer.phone` | 50 of 50 | `619-330-9111` | a | Stored and shown. |
| `dealer.seller_email` | 33 of 50 | `sales@1autogallery.com` | c | Dealer email. |
| `dealer.state` | 50 of 50 | `CA` | a | Stored and shown. |
| `dealer.street` | 50 of 50 | `2085 Hotel Circle South` | a | Stored and shown. |
| `dealer.website` | 50 of 50 | `motormaxsd.com` | c | Dealer site host. |
| `dealer.zip` | 50 of 50 | `92108` | b | Stored as location_zip; the model derives zip3 from it; the page shows city and state only. |
| `dist` | 50 of 50 | `2.89` | c | Miles from the search zip; our zips are rotated so it is of little use. |
| `dom` | 50 of 50 | `201` | a | Stored as days_listed; shown "On sale for". |
| `dom_180` | 50 of 50 | `155` | c | Days listed in last 180; differs from dom in 35 of 50. |
| `dom_active` | 50 of 50 | `155` | a | Stored; CarView "in this listing". |
| `dos_active` | 50 of 50 | `155` | c | Days at this one dealer site. Differs from dom_active in 11 of 50. |
| `exterior_color` | 50 of 50 | `Gray` | d | Stored; model input; never shown. Buyers filter by colour. |
| `fees` | 27 of 50 | `122` | c | Dealer fees, 27 of 50; useful to compare real out-the-door cost. |
| `first_seen_at` | 50 of 50 | `1789105385` | c | Epoch of MarketCheck scrape; duplicate of scraped_at. |
| `first_seen_at_date` | 50 of 50 | `2026-09-11T05:43:05.000Z` | c | ISO form of the same. |
| `first_seen_at_mc` | 50 of 50 | `1594919799` | c | Epoch of first_seen_at_mc_date (stored in ISO form). |
| `first_seen_at_mc_date` | 50 of 50 | `2020-07-16T17:16:39.000Z` | a | Stored and shown. |
| `first_seen_at_source` | 50 of 50 | `1782028378` | c | Epoch of first_seen_at_source_date. |
| `first_seen_at_source_date` | 50 of 50 | `2026-06-21T07:52:58.000Z` | b | Stored; feeds nothing visible. |
| `heading` | 50 of 50 | `2020 Nissan Kicks SR` | c | Duplicate of year make model trim. |
| `id` | 50 of 50 | `3N1CP5DV2LL514650-c9b3c243-bc25` | a | Stored as listing_id (with VIN). |
| `in_transit` | 50 of 50 | `False` | c | False on all 50 here; filter, not display. |
| `interior_color` | 41 of 50 | `Black` | c | Interior colour; 41 of 50. |
| `inventory_type` | 50 of 50 | `used` | c | "used" on all (search is car_type=used); no value. |
| `is_certified` | 2 of 50 | `1` | c | Only set when certified (2 of 50). Real buyer signal (CPO) and model feature. |
| `last_seen_at` | 50 of 50 | `1795323334` | c | When MarketCheck last saw it live; we use our own last_seen. |
| `last_seen_at_date` | 50 of 50 | `2026-11-22T04:55:34.000Z` | c | ISO form of the same. |
| `mc_dealership.city` | 50 of 50 | `San Diego` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.country` | 50 of 50 | `US` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.dealer_type` | 50 of 50 | `independent` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.latitude` | 50 of 50 | `32.758871` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.longitude` | 50 of 50 | `-117.181526` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.mc_category` | 50 of 50 | `Dealer` | c | Same data as dealer.* plus mc ids (MarketCheck dealer/rooftop ids, mc_category, enabling dealer groups). |
| `mc_dealership.mc_dealer_id` | 50 of 50 | `1303957` | c | Same data as dealer.* plus mc ids (MarketCheck dealer/rooftop ids, mc_category, enabling dealer groups). |
| `mc_dealership.mc_location_id` | 50 of 50 | `1741215` | c | Same data as dealer.* plus mc ids (MarketCheck dealer/rooftop ids, mc_category, enabling dealer groups). |
| `mc_dealership.mc_rooftop_id` | 50 of 50 | `803582` | c | Same data as dealer.* plus mc ids (MarketCheck dealer/rooftop ids, mc_category, enabling dealer groups). |
| `mc_dealership.mc_website_id` | 50 of 50 | `10004553` | c | Same data as dealer.* plus mc ids (MarketCheck dealer/rooftop ids, mc_category, enabling dealer groups). |
| `mc_dealership.msa_code` | 50 of 50 | `7320` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.name` | 50 of 50 | `Motor Max` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.phone` | 50 of 50 | `619-330-9111` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.seller_email` | 33 of 50 | `sales@1autogallery.com` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.state` | 50 of 50 | `CA` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.street` | 50 of 50 | `2085 Hotel Circle South` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.website` | 50 of 50 | `motormaxsd.com` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `mc_dealership.zip` | 50 of 50 | `92108` | c | Same data as dealer.* plus mc ids (duplicate of dealer.*). |
| `media.photo_links` | 50 of 50 | `['https://cdn05.carsforsale.com/10e0b500` | a | Stored (filtered, JSON list) and shown in the gallery. Avg 29.7 photos per car in sample. |
| `media.photo_links_cached` | 50 of 50 | `['https://mc-api.marketcheck.com/v2/imag` | c | MarketCheck-hosted copies that embed the API key; deliberately never used. |
| `miles` | 50 of 50 | `77934` | a | Stored and shown; model input. |
| `msrp` | 50 of 50 | `13999` | b | Stored, unshown; for used cars often just the asking price (34 of 50 equal price in sample). |
| `price` | 50 of 50 | `11999` | a | Stored and shown; model target. |
| `price_change_percent` | 29 of 50 | `-7.69` | d | Stored; only the pipeline hold-back uses it; API sends it, frontend ignores it (shows ref_price instead). |
| `price_includes_fees` | 27 of 50 | `True` | c | Says whether price already has fees; pairs with fees. |
| `ref_miles` | 39 of 50 | `77934` | a | Stored and shown. |
| `ref_miles_dt` | 39 of 50 | `1789018617` | a | Stored and shown. |
| `ref_price` | 29 of 50 | `12999` | a | Stored; "Reduced: was X" and Recently reduced filter. |
| `ref_price_dt` | 29 of 50 | `1789018617` | a | Stored and shown. |
| `scraped_at` | 50 of 50 | `1789105385` | c | Scrape time, duplicate; scraped_at_date likewise. |
| `scraped_at_date` | 50 of 50 | `2026-09-11T05:43:05.000Z` | c | ISO form. |
| `seller_type` | 50 of 50 | `dealer` | c | "dealer" on all; no value. |
| `source` | 50 of 50 | `motormaxsd.com` | c | Dealer website host; already inside url. |
| `stock_no` | 33 of 50 | `4286` | c | Dealer stock number, 33 of 50; helps a buyer ask the dealer about the right car. |
| `vdp_url` | 50 of 50 | `https://www.motormaxsd.com/details/used-` | a | Stored and shown. |
| `vin` | 50 of 50 | `3N1CP5DV2LL514650` | a | Stored and shown. |
## Part 2: free extras on the same call (documentation only, nothing tested)

Current request (verified in `fetch_listings` and `scrape_search`): `zip` rotating over 15 zips, `radius=100`, `rows=50`, `start` (0 plus four rotating pages, cap 450), `car_type=used`, `body_type` per target, no sort, no `stats`, no `facets`. Five calls per target per night.

| Parameter | What it adds | Documented available on the same call | Notes |
|---|---|---|---|
| `rows` | 50 per call | Max is 50; values above 50 fall back to the default 10 | The scraper is already at the maximum. Do not raise it. |
| `sort_by`, `sort_order` | Order of the 50 rows | Allowed: `dist`, `price`, `miles`, `dos_active`, `last_seen`, `msrp`, `first_seen`, `dom_active`, `dom_180`, `dom`, `highway_mpg`, `city_mpg`, `price_change_percent`, `fees` and finance/lease fields; one field only; invalid values fail silently | The page contradicts itself on the default direction (`asc` in the table, `last_seen` desc in the Sorting text). In our sample the order is `dist` ascending. Items 1 and 7. |
| `stats` | Min, max, mean, median, stddev, percentiles for `price`, `miles`, `dom`, `dom_180`, `dom_active`, `dos_active`, `msrp`, MPG over the whole search | Listed as a parameter on the search call; no documented separate charge or plan limit | Item 6. Billing for it is not stated, so a one-call test is needed. |
| `facets` | Counts per make/model/trim/year/dealer/state/body_type/fuel_type (top 20 per field by default, up to 1000) | Same call | Gives inventory counts per model without extra calls; `facets=dealer_id` shows how concentrated the zip is. Large responses are possible. |
| `range_facets` | Histograms for price, miles, dom, fees | Same call | Interval must exceed (end minus start)/200. Could feed a price distribution chart. |
| `include_relevant_links` | Links to other MarketCheck endpoints | Default false | Little value for us, and such links may embed the key. Do not use. |
| `include_dealer_object`, `include_build_object`, `include_mc_dealership_object`, `fields` | Not documented on the search page | Could not confirm they exist | The sample already contains `build`, `dealer` and `mc_dealership`. A `fields`-style projection would only shrink the response, not add data. |
| `nodedup` (default false) | All duplicate listings per VIN | Same call | Would add duplicate rows we then discard. Not useful. |
| `append_api_key` (default true) | Controls whether the key is put in response URLs | Documented | Setting it to false might stop the key appearing in `photo_links_cached`, which would remove the redaction need. Test before relying on it. |
| `plot` | Up to 1000 listings for plotting | Documented; "instead of full details" | Not tested; may be plan-limited. Could be a way to see more cars per call but without full fields. Do not assume. |
| `include_finance`, `include_lease` | Restricts results to cars with offers | Same call | Filters, does not add data. |

Plan restrictions documented: the page says the subscription package limits how far you can paginate and the maximum radius ([Inventory Search](https://docs.marketcheck.com/docs/api/cars/inventory/inventory-search)). Our own code records that `start` of 500 or more returns 422 and still counts as a call. `start`+`rows` above the plan limit also returns 422. I found no documented plan restriction on `stats`, `facets` or `range_facets`.

What the project could do: item 1 (freshness and dealer spread), item 6 (a regional stats snapshot per night per target, stored as a small `search_stats` table and charted on Market pages), and `facets=make|0|50` to log how many listings exist per make in the radius.

## Scraper bookkeeping

Verified from `_log_call`: `logs/scrape_calls.jsonl` gets one line per call with `ts`, `zip`, `radius`, `rows`, `start`, the body-type filter, `num_found` and the listing ids returned. The file does not exist in the dev folder, and I was told to read only the one production file, so I could not count lines. Collected but not surfaced:
- `num_found` per zip and target, per night: a free time series of how many used cars are on sale near each of the 15 zips (36,741 in the sampled call). It could draw a "supply is rising or falling" line on the Market page. Nothing reads it today.
- The listing-id lists per identical search: the code comment says a later call that lacks a listing is the only evidence a car sold. No code that I read turns that into a "likely sold" mark or days-to-sell estimate. Because a different zip is used each run, identical-search comparisons only work every 15th night, and the page cursor changes too, so this evidence is weak.
- `logs/marketcheck_sample.json` is overwritten each call, so only the latest call is kept.

## Could not verify

- Whether `stats`, `facets` or `range_facets` change the call count or are plan-restricted (docs silent).
- Whether `include_dealer_object`, `include_build_object`, `include_mc_dealership_object` or `fields` exist.
- A MarketCheck statement that the carfax fields are incomplete; I found only "If mentioned on dealer website".
- Definitions of `dom_180`, `ref_price_dt`, `first_seen_at*`, `is_certified` beyond the search page's short lines (the data-definitions page fetch was truncated).
- Production DB coverage and `scrape_calls.jsonl` contents (not allowed to read).
- The sample is one call and one zip; coverage fractions such as "29 of 50" are from that one call and vary by region and dealer.
- The `developers.marketcheck.com` reference pages returned empty content, so only `docs.marketcheck.com` pages were used.
