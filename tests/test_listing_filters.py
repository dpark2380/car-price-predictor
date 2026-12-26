"""
tests/test_listing_filters.py — new listing fields, colour/fuel families, /api/deals filter validation, featured-sort stability.
Run: PYTHONPATH=. python3 tests/test_listing_filters.py
"""
import json
import threading
import time

import pandas as pd

import api
import market
from scraper.data_ingest import map_listing

SAMPLE = "/Users/danielpark/car-intel/logs/marketcheck_sample.json"


def test_map_listing_new_fields():
    raw = {"vin": "1", "price": 9000, "miles": 5, "dom": 1, "fees": 122, "price_includes_fees": True, "base_ext_color": "Gray",
           "base_int_color": "Black", "interior_color": "Ebony", "is_certified": 1, "stock_no": "A1", "dos_active": 7,
           "dealer": {"website": "x.com", "msa_code": "7320"},
           "build": {"year": 2020, "make": "Nissan", "model": "Kicks", "overall_length": "169.1"}}
    m = map_listing(raw)
    assert (m["fees"], m["price_includes_fees"], m["base_ext_color"], m["is_certified"], m["stock_no"], m["dos_active"]) == (122.0, 1, "Gray", 1, "A1", 7)
    assert (m["dealer_website"], m["dealer_msa_code"], m["overall_length"], m["interior_color"]) == ("x.com", "7320", 169.1, "Ebony")
    m = map_listing({**raw, "fees": [{"a": 1}], "is_certified": None, "price_includes_fees": None})
    assert (m["fees"], m["is_certified"], m["price_includes_fees"]) == (None, 0, None)
    assert (m["acv"], m["is_acv_inferred"], m["discounts"]) == (None, None, None)  # feed without the v4.10 fields
    m = map_listing({**raw, "acv": 8650, "is_acv_inferred": True, "discounts": 500})
    assert (m["acv"], m["is_acv_inferred"], m["discounts"]) == (8650.0, 1, 500.0)
    try:   # the real payload, when this machine has it: every listing maps without error (unpriced ones map to None)
        for r in json.load(open(SAMPLE))["listings"]:
            map_listing(r)
    except OSError:
        pass


def test_color_and_fuel_family():
    assert market.color_family("Gray", "WHITE") == "grey"            # the feed's family wins
    assert market.color_family(None, "STELLAR BLACK METALLIC") == "black"
    assert market.color_family(None, "Magnetic Charcoal") == "grey"
    assert market.color_family(float("nan"), None) == "other"
    assert market.color_family("Orange") == "other"
    assert market.fuel_family("Unleaded", "Combustion") == "gas"
    assert market.fuel_family("Electric", "BEV") == "electric"
    assert market.fuel_family("Electric / Unleaded", "PHEV") == "hybrid"
    assert market.fuel_family("Diesel", None) == "diesel" and market.fuel_family(None, None) is None


def test_filter_validation():
    c = api.app.test_client()
    for q in ("drivetrain=sideways", "fuel=steam", "color=pink", "sort=random", "min_price=abc", "has_photo=maybe", "seed=x"):
        assert c.get("/api/deals/count?" + q).status_code == 400, q
    assert c.get("/api/deals/count?drivetrain=AWD,4wd&fuel=gas&color=black&min_year=2018&max_miles=90000&has_photo=1").status_code == 200


def test_drivetrain_and_fuel_filters_hide_cars_without_the_field():
    rows = [{"listing_id": "a", "drivetrain": "AWD", "fuel": "hybrid", "deal_score": 90}, {"listing_id": "b", "drivetrain": "4WD", "fuel": "gas", "deal_score": 80},
            {"listing_id": "c", "drivetrain": "FWD", "fuel": None, "deal_score": 70}, {"listing_id": "d", "drivetrain": None, "fuel": "gas", "deal_score": 60}]
    real, api._deal_records = api._deal_records, lambda version: rows
    try:
        c = api.app.test_client()
        ids = lambda q: [r["listing_id"] for r in c.get("/api/deals?" + q).get_json()]
        assert ids("drivetrain=awd") == ["a"] and ids("drivetrain=awd,4wd") == ["a", "b"] and ids("drivetrain=rwd") == []
        assert ids("fuel=gas") == ["b", "d"] and ids("drivetrain=awd,4wd&fuel=gas") == ["b"]
        assert ids("") == ["a", "b", "c", "d"]
    finally:
        api._deal_records = real
    e = api._extras({"engine_size": 5.0, "cylinders": 8.0, "doors": 2, "seats": None})
    assert (e["engine_size"], e["cylinders"], e["doors"], e["seats"]) == (5.0, 8, 2, None)


def test_featured_is_stable_and_paged():
    rows = [{"listing_id": f"L{i}", "photo_url": "u" if i % 4 else None, "deal_score": 80 if i % 5 else 20, "deal_label": "x"} for i in range(60)]
    real, api._deal_records = api._deal_records, lambda version: rows
    try:
        c = api.app.test_client()
        ids = lambda q: [r["listing_id"] for r in c.get("/api/deals?sort=featured&" + q).get_json()]
        a, b = ids("seed=7"), ids("seed=7")
        assert a == b and a != ids("seed=8")
        assert len(a) == 60                                          # nothing hidden
        n = sum(1 for i in a if int(i[1:]) % 4)
        assert all(int(i[1:]) % 4 for i in a[:n]) and not any(int(i[1:]) % 4 for i in a[n:])   # photos first
        assert ids("seed=7&limit=10") + ids("seed=7&limit=10&offset=10") == a[:20]
        assert c.get("/api/deals/count?sort=featured&seed=7").get_json() == c.get("/api/deals/count").get_json() == {"count": 60, "mpg": 0}
    finally:
        api._deal_records = real


def _row(lid, **over):
    r = {"listing_id": lid, "vin": None, "make": "Toyota", "model": "Camry", "trim": None, "body_type": None, "year": 2020,
         "price": None, "savings": None, "mileage": None, "deal_score": None, "city_mpg": None, "highway_mpg": None,
         "first_seen": None, "photo_url": None, "drivetrain": None, "fuel": None, "color_family": None, "reduced": None}
    return {**r, **over}


def test_sorts_match_the_listings_page_and_page_cleanly():
    # The order the website used to sort in the browser: cars without the value last in their current order,
    # equal values by deal score (unrated counts as 0), then the current order.
    rows = [_row("a", price=20000, deal_score=50, first_seen="2026-11-02T00:00:00Z", city_mpg=30, highway_mpg=40),
            _row("b", price=None, deal_score=90),
            _row("c", price=15000, deal_score=None, first_seen="2026-11-03T00:00:00Z", city_mpg=0, highway_mpg=35),
            _row("d", price=15000, deal_score=10, first_seen="2026-11-01T00:00:00Z"),
            _row("e", price=15000, deal_score=None),
            _row("f", price=None, deal_score=70, city_mpg=36)]
    real, api._deal_records = api._deal_records, lambda version: rows
    try:
        c = api.app.test_client()
        ids = lambda q: [r["listing_id"] for r in c.get("/api/deals?" + q).get_json()]
        assert ids("sort=price&dir=asc") == ["d", "c", "e", "a", "b", "f"]
        assert ids("sort=price&dir=desc") == ["a", "d", "c", "e", "b", "f"]
        assert ids("sort=price") == ids("sort=price&dir=desc")
        assert ids("sort=found&dir=desc") == ["c", "a", "d", "b", "e", "f"]
        assert ids("sort=mpg&dir=desc") == ["f", "a", "c", "b", "d", "e"]          # 0 mpg is unknown: c is 35 like a
        assert ids("sort=mpg&dir=asc") == ["a", "c", "f", "b", "d", "e"]
        assert ids("sort=score&dir=asc") == ["d", "a", "f", "b", "c", "e"]
        assert ids("sort=price&dir=asc&limit=2") + ids("sort=price&dir=asc&limit=2&offset=2") + ids("sort=price&dir=asc&offset=4") == ids("sort=price&dir=asc")
        assert c.get("/api/deals/count?sort=price&dir=asc").get_json() == {"count": 6, "mpg": 3}
        for q in ("sort=cheap", "sort=price&dir=up"):
            assert c.get("/api/deals?" + q).status_code == 400, q
    finally:
        api._deal_records = real


def test_facets_and_one_listing():
    rows = [_row("V1-x", vin="V1", make="BMW", model="X5", trim="xDrive40i ", body_type="sport utility", year=2021, mileage=30000),
            _row("V2-x", vin="V2", make="BMW", model="X5", trim="M50i", body_type="SUV", year=2020, mileage=50000),
            _row("V3-x", vin="V3", make="BMW", model="X5", body_type="nan", year=2019, mileage=31000),
            _row("V4-x", vin="V4", make="BMW", model="X5", year=2018, mileage=30500),
            _row("V5-x", vin="V5", make="BMW", model="X3", body_type="Sedan", year=2021, mileage=30000),
            _row("V6-x", vin="V6", make="BMW", model="x5", year=2010, mileage=30000)]
    real, api._deal_records = api._deal_records, lambda version: rows
    try:
        c = api.app.test_client()
        f = c.get("/api/facets").get_json()
        assert f["labels"] == {"bmw": "BMW", "x5": "X5", "x3": "X3"}
        assert f["makes"] == {"bmw": {"x5": ["xDrive40i", "M50i"], "x3": []}}
        assert f["years"] == [2010, 2018, 2019, 2020, 2021]
        assert f["bodies"] == [["SUV", 2], ["Sedan", 1]]
        one = c.get("/api/listing?id=V3-x").get_json()   # same spelling, year within one, nearest mileage first
        assert one["deal"]["listing_id"] == "V3-x" and [r["listing_id"] for r in one["comps"]] == ["V4-x", "V2-x"]
        assert c.get("/api/listing?id=V2-old").get_json()["deal"]["listing_id"] == "V2-x"                            # relisted car
        assert c.get("/api/listing?id=gone").get_json() == {"deal": None, "comps": [], "photos": [], "specs": []}
    finally:
        api._deal_records = real


def test_placeholder_photos_are_blanked():
    df = pd.DataFrame([("Kia", "K4", 2026, "stock.jpg"), ("Kia", "K4", 2026, "stock.jpg"),   # same car, stock photo: kept
                       ("Kia", "K4", 2026, "logo.jpg"), ("Ford", "F-150", 2020, "logo.jpg"),  # one image, two cars
                       ("Mazda", "CX-5", 2024, "x/Coming_Soon.jpg"), ("Audi", "A4", 2020, "a.jpg"), ("Audi", "A4", 2020, None)],
                      columns=["make", "model", "year", "photo_url"])
    got = [u if isinstance(u, str) else None for u in api._real_photos(df)]
    assert got == ["stock.jpg", "stock.jpg", None, None, None, "a.jpg", None]


def test_a_data_write_serves_the_previous_data_until_the_new_data_has_loaded():
    c = api.app.test_client()
    c.get("/api/deals/count")  # a fresh process loads once
    real_version, real_records = api._file_version, api._deal_records
    new, loaded = real_version() + 1, threading.Event()

    def slow(version):
        if version == new:
            loaded.wait(5)
        return real_records(version)
    api._file_version, api._deal_records = (lambda: new), slow
    try:
        r = c.get("/api/deals/count")  # answers at once, from the previous data
        assert r.status_code == 200 and r.headers.get("X-Stale") == "1" and api._live["v"] != new
        loaded.set()
        for _ in range(200):
            if api._live["v"] == new:
                break
            time.sleep(0.05)
        assert api._live["v"] == new and "X-Stale" not in c.get("/api/deals/count").headers
    finally:
        loaded.set()
        api._file_version, api._deal_records = real_version, real_records
        with api._rebuild:  # no load still running
            api._live["v"] = None


def test_a_failed_load_keeps_serving_and_waits_before_retrying():
    c = api.app.test_client()
    c.get("/api/deals/count")
    real_version, real_records = api._file_version, api._deal_records
    new, tries = real_version() + 2, []

    def broken(version):
        if version == new:
            tries.append(1)
            raise RuntimeError("bad data")
        return real_records(version)
    api._file_version, api._deal_records = (lambda: new), broken
    try:
        for _ in range(5):
            assert c.get("/api/deals/count").status_code == 200
            with api._rebuild:  # let any load thread finish
                pass
        assert len(tries) == 1 and api._live["v"] != new
    finally:
        api._file_version, api._deal_records = real_version, real_records
        with api._rebuild:
            api._live["v"] = None
            api._live.pop("retry_at", None)


if __name__ == "__main__":
    for n, f in list(globals().items()):
        if n.startswith("test_"):
            f()
    print("ok")
