import { useState, useEffect, useMemo, useRef } from "react";
import { fmt$, fmtN, keep } from "./utils/format";
import { Select } from "./components/Select";
import Market from "./market/Market";
import { getJson } from "./market/api";
import { carName } from "./market/format";
import { BrandMark, CardSkeleton, DealPill, FUEL_LABELS, ListingCard, ThemeToggle, isPlainClick } from "./components/ui";
import ListingView from "./ListingView";
import { Deck } from "./components/Deck";
import PriceCheck from "./PriceCheck";
import { EMPTY, EMPTY_EST, PATHS, SORTS, apiQuery, fromUrl, listingPath, sortQuery, toUrl } from "./urls";

const PRICE_STEPS = [5000, 10000, 15000, 20000, 25000, 30000, 40000, 50000, 75000];
const MILEAGE_STEPS = [10000, 25000, 50000, 75000, 100000, 150000, 200000];
const PAGE = 60; // cars per page of the listings

const DRIVETRAINS = ["AWD", "4WD", "FWD", "RWD"];
const COLORS = ["white", "black", "grey", "silver", "blue", "red", "green", "brown", "other"];
const GRADE_CHOICES = [
  { tier: 1, label: "Any grade" },
  { tier: 3, label: "Fair price or better" },
  { tier: 4, label: "Good deals" },
  { tier: 5, label: "Great deals only" },
];

// One shuffle order per visit, so a reload or a second page of cars doesn't reorder the list.
// One of 50 orders, so Cloudflare usually has the first page of a visit's order saved.
const SEED = (() => {
  try {
    const saved = sessionStorage.getItem("carintel-seed");
    if (saved) return saved;
    const fresh = String(Math.floor(Math.random() * 50));
    sessionStorage.setItem("carintel-seed", fresh);
    return fresh;
  } catch (e) {
    return "1";
  }
})();

// Listing and photo URLs come from third-party data: only http(s) links
// reach an href, and only https photos reach an <img>.
const clean = (rows) =>
  rows.map((d) => ({
    ...d,
    url: /^https?:\/\//i.test(d.url || "") ? d.url : null,
    photo_url: /^https:\/\//i.test(d.photo_url || "") ? d.photo_url : null,
  }));

// [score for its pill, key in the model card's live.grades, meaning]
const GRADE_MEANINGS = [
  [95, "great", "Well below what similar cars list for, far outside our estimate's usual margin of error."],
  [75, "good", "Clearly below what similar cars list for."],
  [50, "fair", "Within the normal range for this car, mileage and year."],
  [25, "high", "Above what similar cars list for."],
  [5, "over", "Well above what similar cars list for."],
  [null, "nr", "We've seen no other dealer's car like this, or only one or two with a price far from this one, so there is nothing reliable to compare it with."],
];
const DECK = 6; // cars in the home page's deck; the next four sit below it

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const fmtUpdated = (iso) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// GET a path once, the first time it's needed. Moving to another view doesn't cancel it.
function useOnce(path, need, onData, onError) {
  const [on, setOn] = useState(need);
  if (need && !on) setOn(true);
  useEffect(() => {
    if (!on) return undefined;
    const ctl = new AbortController();
    getJson(path, ctl.signal).then(onData).catch((e) => e.name !== "AbortError" && onError(e));
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
}

// History entries the site pushed carry this state, so the entry before them is a page of the site too.
const IN_APP = { inApp: true };

// Real links (middle-click and copy work) that switch views in place.
function NavLink({ to, view, onNavigate, children, ...rest }) {
  return (
    <a
      href={PATHS[to]}
      aria-current={view === to ? "page" : undefined}
      onClick={(e) => {
        if (!isPlainClick(e)) return;
        e.preventDefault();
        onNavigate(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}

const PAGE_TITLES = {
  home: "Car Intel: used cars graded on price",
  results: "Used cars for sale, graded on price | Car Intel",
  estimator: "What is my car worth? Used car price check | Car Intel",
  listing: "Used car listing | Car Intel",
  market: "Used car market | Car Intel",
};

export default function CarIntelDashboard() {
  const initial = useMemo(fromUrl, []);
  const [view, setView] = useState(initial.view); // "home" | "results" | "estimator" | "listing"
  const [listingId, setListingId] = useState(initial.listingId);
  const [marketPath, setMarketPath] = useState(initial.marketPath);

  // Filters being edited; "applied" is what the list on screen was fetched with (set by the Show button).
  const [filters, setFilters] = useState(initial.view === "results" ? initial.filters : EMPTY);
  const setF = (patch) => setFilters((f) => ({ ...f, ...patch }));
  const [sortKey, setSortKey] = useState(initial.sortKey);
  const [sortDir, setSortDir] = useState(initial.sortDir);
  const [moreOpen, setMoreOpen] = useState(false);
  // On a phone the secondary filters move into the More filters panel, so the results start sooner.
  const [phone, setPhone] = useState(() => window.matchMedia("(max-width: 480px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 480px)");
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const [count, setCount] = useState(null); // cars the filters being edited would show
  const [applied, setApplied] = useState(filters);
  const [commit, setCommit] = useState(0);
  // The pages of the list fetched so far: total and mpg come from the count; query is what the pages were fetched with.
  const [results, setResults] = useState({ rows: [], fetched: 0, total: 0, mpg: 0, query: "", state: "loading" }); // state: loading | ok | error
  const [moreLoading, setMoreLoading] = useState(false);

  const [facets, setFacets] = useState({ labels: {}, makes: {}, years: [], bodies: [] }); // dropdown options and counts
  const [preview, setPreview] = useState([]); // top deals for the home page
  const [listing, setListing] = useState({ id: null, deal: null, comps: [], loading: true }); // the open listing
  const [stats, setStats] = useState({});
  const [apiError, setApiError] = useState(false);
  const [modelCard, setModelCard] = useState(); // the model's test errors and today's grade counts; null when they failed to load
  const [hl, setHl] = useState(""); // the grade hovered in How prices are graded

  const [est, setEstAll] = useState(initial.view === "estimator" ? initial.est : EMPTY_EST);
  const setEst = (patch) => setEstAll((e) => ({ ...e, ...patch }));
  const [estResult, setEstResult] = useState(null);
  const [estLoading, setEstLoading] = useState(false);
  const [estError, setEstError] = useState(null);

  const loadFailed = (e) => {
    console.error("Failed to load from the API:", e);
    setApiError(true);
  };
  // public/theme-init.js preloads these same requests for the page being opened: keep the two in step.
  useOnce("/deals?limit=100", view === "home", (rows) => setPreview(clean(rows)), () => {}); // the home page's best deals come from these
  useOnce("/model-card", view === "home", setModelCard, () => setModelCard(null));
  useOnce("/stats", true, setStats, loadFailed); // the footer shows on every page
  useOnce("/facets", view !== "market" && view !== "listing", setFacets, loadFailed); // the dropdowns' options

  // Entering the listings, or pressing Show, applies the filters being edited.
  useEffect(() => {
    if (view === "results") setApplied({ ...filters });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, commit]);

  // The list: filtered, sorted and paged by the API (Featured is its seeded shuffle); the count says how many there are in all.
  const featured = sortKey === "featured";
  const sortQ = sortQuery(sortKey, sortDir, SEED);
  useEffect(() => {
    if (view !== "results") return undefined;
    const ctl = new AbortController();
    const query = [apiQuery(applied), sortQ].filter(Boolean).join("&");
    setResults((r) => ({ ...r, state: "loading" }));
    Promise.all([getJson(`/deals?${query}&limit=${PAGE}`, ctl.signal), getJson(`/deals/count?${apiQuery(applied)}`, ctl.signal)])
      .then(([rows, c]) => setResults({ rows: clean(rows), fetched: rows.length, total: c.count, mpg: c.mpg ?? 0, query, state: "ok" }))
      .catch((e) => e.name !== "AbortError" && setResults((r) => ({ ...r, rows: [], fetched: 0, total: 0, state: "error" })));
    return () => ctl.abort();
  }, [view, applied, sortQ]);

  // The next page, added below the cars on screen (a car already there is not shown twice).
  const showMore = () => {
    if (moreLoading) return;
    const { query, fetched } = results;
    setMoreLoading(true);
    getJson(`/deals?${query}&limit=${PAGE}&offset=${fetched}`)
      .then((rows) => setResults((r) => {
        if (r.query !== query || r.fetched !== fetched) return r;
        const have = new Set(r.rows.map((d) => d.listing_id));
        // A short page is the end, whatever the (possibly older, cached) count said.
        const total = rows.length < PAGE ? fetched + rows.length : r.total;
        return { ...r, rows: [...r.rows, ...clean(rows).filter((d) => !have.has(d.listing_id))], fetched: fetched + rows.length, total };
      }))
      .catch((e) => console.error("Failed to load more cars:", e))
      .finally(() => setMoreLoading(false));
  };

  // How many cars the filters being edited would show, asked a moment after the last change.
  const pendingQuery = apiQuery(filters);
  useEffect(() => {
    if (view !== "results" && view !== "home") return undefined;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      getJson(`/deals/count?${pendingQuery}`, ctl.signal)
        .then((d) => setCount(d.count))
        .catch((e) => e.name !== "AbortError" && setCount(null));
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [view, pendingQuery]);

  // The open listing and up to 4 similar cars, from the API. An older link for a relisted car gets its current
  // listing (ids start with the VIN). A car opened from a card shows at once; the similar cars follow.
  useEffect(() => {
    if (view !== "listing") return undefined;
    const ctl = new AbortController();
    setListing((l) => (l.id === listingId ? l : { id: listingId, deal: null, comps: [], loading: true }));
    getJson(`/listing?id=${encodeURIComponent(listingId)}`, ctl.signal)
      .then((d) => setListing({ id: listingId, deal: d.deal ? clean([d.deal])[0] : null, comps: clean(d.comps || []), photos: d.photos, specs: d.specs, loading: false }))
      .catch((e) => {
        if (e.name === "AbortError") return;
        console.error("Failed to load the listing:", e);
        setApiError(true);
        setListing((l) => ({ ...l, loading: false, failed: true }));
      });
    return () => ctl.abort();
  }, [view, listingId]);
  const shown = listing.id === listingId ? listing : { deal: null, comps: [], loading: true };
  const openDeal = view === "listing" ? shown.deal || preview.find((d) => d.listing_id === listingId) || null : null;

  const sortLocale = (opts) => [...opts].sort((a, b) => a.localeCompare(b));
  // Options are lowercased to merge "FORTE" and "Forte"; labels shows each in its most common spelling, so "bmw" reads "BMW".
  const label = (s) => facets.labels[s] ?? cap(s);
  const makeOptions = useMemo(() => sortLocale(Object.keys(facets.makes)), [facets]);
  const modelsOf = (make) => (make ? sortLocale(Object.keys(facets.makes[make] || {})) : []);
  const modelOptions = useMemo(() => modelsOf(filters.make), [facets, filters.make]); // eslint-disable-line react-hooks/exhaustive-deps
  const estModelOptions = useMemo(() => modelsOf(est.make), [facets, est.make]); // eslint-disable-line react-hooks/exhaustive-deps
  // flat + filter: a URL model like "constructor" reaches Object.prototype, not a trim list.
  const estTrimOptions = useMemo(() => (est.make && est.model ? sortLocale([facets.makes[est.make]?.[est.model]].flat().filter((t) => typeof t === "string")) : []), [facets, est.make, est.model]);
  const yearOptions = facets.years;
  const bodyCounts = facets.bodies; // [body type, listings], most common first

  // The API already leaves out stale ads (unseen for 3 weeks, or on sale 6+ months).
  // Home page: only cars with a photo, and not a lone one, which is often a dealer's placeholder; the full listings page still shows all.
  const topDeals = useMemo(() => preview.filter((d) => d.deal_score != null && d.photo_url && d.photo_count !== 1).sort((a, b) => b.deal_score - a.deal_score), [preview]);

  const hasMpg = results.mpg >= 20;

  const anyFilter = Object.values(filters).some(Boolean);
  // What the applied advanced filters say, each with the filters that removing it clears.
  const chips = [
    applied.drivetrain && [`Drivetrain: ${applied.drivetrain.toUpperCase()}`, { drivetrain: "" }],
    applied.fuel && [`Fuel: ${FUEL_LABELS[applied.fuel]}`, { fuel: "" }],
    applied.color && [`Colour: ${applied.color.split(",").map(cap).join(", ")}`, { color: "" }],
    (applied.miles_from || applied.miles_to) && [applied.miles_from && applied.miles_to ? `${fmtN(applied.miles_from)} to ${fmtN(applied.miles_to)} miles` : applied.miles_from ? `Over ${fmtN(applied.miles_from)} miles` : `Under ${fmtN(applied.miles_to)} miles`, { miles_from: "", miles_to: "" }],
    applied.year_to && [`${applied.year_to} or older`, { year_to: "" }],
    applied.photo && ["With a photo", { photo: "" }],
    applied.reduced && ["Recently reduced", { reduced: "" }],
  ].filter(Boolean);

  // Keep the address bar in step with the view and its inputs. A new view is
  // a history entry (Back returns to it); input changes replace the current
  // entry so Back doesn't replay every dropdown change.
  useEffect(() => {
    const url =
      view === "results"
        ? toUrl(view, { ...applied, sort: sortKey !== "featured" ? sortKey : "", dir: sortKey !== "featured" && sortDir !== SORTS[sortKey].start ? sortDir : "" })
        : view === "estimator"
        ? toUrl(view, est)
        : view === "listing"
        ? listingPath(listingId)
        : view === "market"
        ? marketPath
        : toUrl(view, {});
    if (url === window.location.pathname + window.location.search) return;
    if (url.split("?")[0] !== window.location.pathname) {
      window.history.pushState(IN_APP, "", url);
      window.scrollTo(0, 0);
    } else {
      window.history.replaceState(window.history.state, "", url);
    }
  }, [view, listingId, marketPath, applied, sortKey, sortDir, est]);

  // A new page takes keyboard focus to its content, Back included; the first load keeps the browser's own start.
  const page = view === "listing" ? listingId : view === "market" ? marketPath : view;
  const focusedPage = useRef(page);
  useEffect(() => {
    if (focusedPage.current === page) return;
    focusedPage.current = page;
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [page]);

  useEffect(() => {
    if (view === "market") return; // the Market pages name themselves
    const d = openDeal;
    document.title = d ? `${d.year} ${carName(d.make, d.model)} for ${fmt$(d.price)} | Car Intel` : PAGE_TITLES[view];
  }, [view, openDeal]);

  // Show the view and inputs the address bar describes (Back/Forward, and links that stay in the site).
  const applyUrl = () => {
    const u = fromUrl();
    setView(u.view);
    setListingId(u.listingId);
    setMarketPath(u.marketPath);
    if (u.view === "results") {
      setFilters(u.filters); setSortKey(u.sortKey); setSortDir(u.sortDir); setCommit((c) => c + 1);
    } else if (u.view === "estimator") {
      setEstAll(u.est);
    }
  };
  useEffect(() => {
    window.addEventListener("popstate", applyUrl);
    return () => window.removeEventListener("popstate", applyUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const goPath = (path) => {
    window.history.pushState(IN_APP, "", path);
    window.scrollTo(0, 0);
    applyUrl();
  };
  // An <a> that goes to a path inside the site without a reload.
  const pathLink = (to) => ({
    href: to,
    onClick: (e) => {
      if (!isPlainClick(e)) return;
      e.preventDefault();
      goPath(to);
    },
  });

  const runEstimate = async (car = est) => {
    if (!car.make || !car.model || !car.year || !car.mileage) {
      setEstError("Choose a make and model, and enter the year and mileage.");
      return;
    }
    setEstLoading(true);
    setEstError(null);
    setEstResult(null);
    try {
      const params = new URLSearchParams({ make: car.make, model: car.model, year: car.year, mileage: car.mileage, ...(car.trim && { trim: car.trim }) });
      const data = await getJson(`/predict?${params}`);
      if (!data || data.error) throw new Error("no estimate");
      setEstResult({ ...data, used: car }); // the inputs this result is for
    } catch (e) {
      // The API's 400 messages are written for people ("year must be between …").
      setEstError(e instanceof TypeError ? "Couldn't reach the server. Check your connection and try again."
        : e.status === 400 && e.message !== "400" ? e.message : "The estimate isn't available right now. Try again in a minute.");
    } finally {
      setEstLoading(false);
    }
  };

  // A shared price-check link carries everything the estimate needs: run it.
  useEffect(() => {
    if (initial.view === "estimator" && initial.est.make && initial.est.model && initial.est.year && initial.est.mileage) runEstimate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openListing = (deal) => {
    setListing({ id: deal.listing_id, deal, comps: [], loading: true });
    setListingId(deal.listing_id);
    setView("listing");
  };
  const cardProps = (d) => ({ deal: d, href: listingPath(d.listing_id), onOpen: openListing });

  // Open the listings with these filters, on top of the ones being edited when keepPending is set.
  const showListings = (patch, keepPending) => {
    setFilters((f) => ({ ...(keepPending ? f : EMPTY), ...patch }));
    setView("results");
  };

  const showLabel = count == null ? "Show cars" : `Show ${fmtN(count)} ${count === 1 ? "car" : "cars"}`;
  // The four common filters and the Show button, as on the home page and above the list.
  const primaryRow = (onShow) => (
    <>
      <Select label="Make" value={filters.make} onChange={(v) => setF({ make: v, model: "" })}>
        <option value="">All makes</option>
        {keep(makeOptions, filters.make).map((m) => <option key={m} value={m}>{label(m)}</option>)}
      </Select>
      <Select label="Model" value={filters.model} onChange={(v) => setF({ model: v })} disabled={!filters.make}>
        <option value="">All models</option>
        {keep(modelOptions, filters.model).map((m) => <option key={m} value={m}>{label(m)}</option>)}
      </Select>
      <Select label="Body type" value={filters.body} onChange={(v) => setF({ body: v })}>
        <option value="">All body types</option>
        {bodyCounts.map(([b]) => <option key={b} value={b}>{b}</option>)}
      </Select>
      <Select label="Max price" value={filters.price_to} onChange={(v) => setF({ price_to: v })}>
        <option value="">Any price</option>
        {PRICE_STEPS.map((p) => <option key={p} value={p}>{fmt$(p)}</option>)}
      </Select>
      <button className="btn" onClick={onShow}>{showLabel}</button>
    </>
  );

  const secondary = (
    <>
      <Select label="Min price" value={filters.price_from} onChange={(v) => setF({ price_from: v })}>
        <option value="">Any</option>
        {PRICE_STEPS.map((p) => <option key={p} value={p}>{fmt$(p)}</option>)}
      </Select>
      <Select label="Year from" value={filters.year_from} onChange={(v) => setF({ year_from: v })}>
        <option value="">Any</option>
        {keep(yearOptions, filters.year_from).map((y) => <option key={y} value={y}>{y}</option>)}
      </Select>
      <Select label="Price grade" value={String(filters.grade || 1)} onChange={(v) => setF({ grade: v > 1 ? Number(v) : "" })}>
        {GRADE_CHOICES.map(({ tier, label }) => <option key={tier} value={tier}>{label}</option>)}
      </Select>
    </>
  );

  const header = (
    <>
      {apiError && (
        <div className="banner" role="alert">
          Listings can't load right now. Check your connection, then refresh the page in a minute.
        </div>
      )}
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>
        Skip to content
      </a>
      <header className="site-header">
        <div className="wrap">
          <NavLink to="home" view={view} onNavigate={setView} className="brand">
            <BrandMark />
            <span className="brand-name">Car Intel</span>
          </NavLink>
          <nav className="nav" aria-label="Main">
            <NavLink to="results" view={view} onNavigate={setView}>Listings</NavLink>
            <NavLink to="estimator" view={view} onNavigate={setView}>Price check</NavLink>
            <NavLink to="market" view={view} onNavigate={() => goPath("/market")} aria-current={view === "market" && marketPath !== "/market/method" ? "page" : undefined}>Market</NavLink>
            <a {...pathLink("/market/method")} aria-current={view === "market" && marketPath === "/market/method" ? "page" : undefined}>Method</a>
          </nav>
          <ThemeToggle />
        </div>
      </header>
    </>
  );

  const footer = (
    <footer className="site-footer">
      <div className="wrap">
        <p>Listings come from the MarketCheck API, updated daily. Grades compare each asking price with a <a {...pathLink("/market/method")}>market-value model</a> trained on recent listings in the western US.</p>
        <p>
          {stats.last_updated && <span>Listings updated {fmtUpdated(stats.last_updated)}</span>}
          <span>Built by Daniel Park</span>
          <a href="https://github.com/dpark2380/car-price-predictor" target="_blank" rel="noopener noreferrer">Code on GitHub<span className="sr-only"> (opens in a new tab)</span></a>
        </p>
      </div>
    </footer>
  );

  const total = stats.graded_listings;

  // ── MARKET ──────────────────────────────────────────────────────────────────
  if (view === "market") {
    return (
      <>
        {header}
        <main className="wrap" id="main" tabIndex={-1}>
          <Market path={marketPath} navigate={goPath} />
        </main>
        {footer}
      </>
    );
  }

  // ── HOME ────────────────────────────────────────────────────────────────────
  if (view === "home") {
    const medianErr = modelCard?.card?.test?.median_ape;
    const grades = modelCard?.live?.grades;
    const hold = (text) => <b className="num" style={{ visibility: "hidden" }}>{text}</b>; // keeps a number's place until it loads
    const rest = topDeals.slice(DECK, DECK + 4);
    const allDeals = (
      <NavLink to="results" view={view} className="more" onNavigate={() => showListings()}>See all deals</NavLink>
    );
    return (
      <>
        {header}
        <main className="wrap home" id="main" tabIndex={-1}>
          <section className="hero" aria-labelledby="search-title">
            <div>
              <h1 id="search-title" className="settle">Used cars, graded on price.</h1>
              <p className="lead settle" style={{ "--i": 1 }}>
                Search {total ? <b className="num">{fmtN(total)}</b> : apiError ? "" : hold("00,000")} listings across the western US. Each asking price is compared with what similar cars list for
                {medianErr != null || modelCard === undefined ? <>; our estimates are typically within {medianErr != null ? <b className="num">{medianErr.toFixed(1)}%</b> : hold("0.0%")}.</> : "."}{" "}
                <a {...pathLink("/market/method")}>How the model works</a>
              </p>
              <div className="search-panel settle" style={{ "--i": 2 }}>
                <div className="search-grid">{primaryRow(() => setView("results"))}</div>
              </div>
              <div className="quick-links settle" style={{ "--i": 3 }}>
                <button className="chip" onClick={() => showListings({ grade: 4 }, true)}>Good deals</button>
                <button className="chip" onClick={() => showListings({ price_to: "15000" }, true)}>Under $15,000</button>
                <button className="chip" onClick={() => showListings({ miles_to: "50000" }, true)}>Under 50,000 miles</button>
                <button className="chip" onClick={() => showListings({ year_from: String(new Date().getFullYear() - 3) }, true)}>3 years old or newer</button>
              </div>
            </div>
            <div className="deck-zone settle" style={{ "--i": 2 }}>
              <div className="deck-head">
                <h2 id="best-title">Great deals right now</h2>
                {allDeals}
              </div>
              <Deck deals={topDeals.slice(0, DECK)} onOpen={openListing} label="Great deals right now" />
            </div>
          </section>

          {rest.length > 0 && (
            <section className="sec" aria-labelledby="also-title">
              <div className="sec-head">
                <h2 id="also-title">Also well below market</h2>
                {allDeals}
              </div>
              <div className="card-grid four">
                {rest.map((d) => <ListingCard key={d.listing_id} {...cardProps(d)} />)}
              </div>
            </section>
          )}

          {bodyCounts.length > 0 && (
            <section className="sec" aria-labelledby="body-title">
              <div className="sec-head">
                <h2 id="body-title">Shop by body type</h2>
              </div>
              <div className="bodies">
                {bodyCounts.slice(0, 8).map(([b, n]) => (
                  <a key={b} href={toUrl("results", { body: b })} title={`${fmtN(n)} listings`}
                    onClick={(e) => { if (!isPlainClick(e)) return; e.preventDefault(); showListings({ body: b }); }}>
                    {/s$/i.test(b) ? b : `${b}s`}
                  </a>
                ))}
              </div>
            </section>
          )}

          <section className="sec grades" aria-labelledby="grades-title" data-hl={hl || undefined}>
            <div>
              <h2 id="grades-title">How prices are graded</h2>
              <p>
                Each listing is compared with what our model expects similar cars to list for, allowing for how accurate that estimate usually is at that price. It can't see condition, options or service history, so always check the car itself.
              </p>
              {medianErr != null && <>
                <span className="err num">{medianErr.toFixed(1)}%</span>
                <p>median error on {fmtN(modelCard.card.test.n)} held-out cars. <a {...pathLink("/market/method")}>Read the method</a></p>
              </>}
            </div>
            <div>
              {grades && <>
                <div className="dist" aria-hidden="true">
                  {GRADE_MEANINGS.map(([, k]) => <i key={k} data-k={k} className={hl === k ? "on" : undefined} style={{ flexGrow: grades[k] || 0 }} />)}
                </div>
                <p className="dist-note">Grades across {fmtN(modelCard.live.cars_listed)} cars we hold, including some not seen lately</p>
              </>}
              <ul className="glist">
                {GRADE_MEANINGS.map(([score, k, text]) => (
                  <li key={k} data-k={k} className={hl === k ? "on" : undefined} onMouseEnter={() => setHl(k)} onMouseLeave={() => setHl("")}>
                    <DealPill score={score} />
                    <div>{text}</div>
                    {grades && <span className="n num">{fmtN(grades[k] || 0)}</span>}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </main>
        {footer}
      </>
    );
  }

  // ── ONE LISTING / PRICE CHECK ───────────────────────────────────────────────
  if (view === "listing" || view === "estimator") {
    return (
      <>
        {header}
        {view === "listing" ? (
          <ListingView deal={openDeal} listingId={listingId} loadingDeals={shown.loading} failed={shown.failed} comps={shown.comps} photos={shown.photos || []} specs={shown.specs || []} onBrowse={() => setView("results")} pathLink={pathLink} cardProps={cardProps} />
        ) : (
          <PriceCheck est={est} setEst={setEst} estResult={estResult} setEstResult={setEstResult} estLoading={estLoading} estError={estError} runEstimate={runEstimate}
            makeOptions={makeOptions} modelOptions={estModelOptions} trimOptions={estTrimOptions} label={label} showListings={showListings} pathLink={pathLink} />
        )}
        {footer}
      </>
    );
  }

  // ── LISTINGS ────────────────────────────────────────────────────────────────
  const cards = results.rows;
  const clearAll = () => { setFilters(EMPTY); setCommit((c) => c + 1); };
  const removeChip = (patch) => () => { setF(patch); setCommit((c) => c + 1); };
  const appliedMore = chips.length + (phone ? [filters.price_from, filters.year_from, filters.grade].filter(Boolean).length : 0);
  return (
    <>
      {header}
      <main className="wrap" id="main" tabIndex={-1}>
        <section className="search-panel" aria-label="Filters" style={{ marginTop: 28 }}>
          <div className="search-grid">{primaryRow(() => setCommit((c) => c + 1))}</div>
          <div className="filter-row">
            {!phone && secondary}
            <div className="btns">
              <button className="btn-quiet" aria-expanded={moreOpen} aria-controls="more-filters" onClick={() => setMoreOpen((o) => !o)}>
                More filters{appliedMore ? ` · ${appliedMore}` : ""}
              </button>
              {anyFilter && <button className="btn-link" onClick={clearAll}>Clear all</button>}
            </div>
          </div>
          {moreOpen && (
            <div className="more-panel" id="more-filters">
              {phone && secondary}
              <Select label="Drivetrain" value={filters.drivetrain} onChange={(v) => setF({ drivetrain: v })}>
                <option value="">Any drivetrain</option>
                {DRIVETRAINS.map((d) => <option key={d} value={d.toLowerCase()}>{d}</option>)}
              </Select>
              <Select label="Fuel" value={filters.fuel} onChange={(v) => setF({ fuel: v })}>
                <option value="">Any fuel</option>
                {Object.entries(FUEL_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
              <Select label="Year to" value={filters.year_to} onChange={(v) => setF({ year_to: v })}>
                <option value="">Any</option>
                {[...keep(yearOptions, filters.year_to)].reverse().map((y) => <option key={y} value={y}>{y}</option>)}
              </Select>
              <fieldset className="wide">
                <legend>Colour</legend>
                <div className="swatches">
                  {COLORS.map((c) => {
                    const on = filters.color.split(",").includes(c);
                    return (
                      <button key={c} type="button" className="chip" aria-pressed={on}
                        onClick={() => setF({ color: COLORS.filter((x) => (x === c ? !on : filters.color.split(",").includes(x))).join(",") })}>
                        <i className="sw" style={{ "--sw": `var(--c-${c})` }} />{cap(c)}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
              <Select label="Mileage from" value={filters.miles_from} onChange={(v) => setF({ miles_from: v })}>
                <option value="">Any</option>
                {MILEAGE_STEPS.map((m) => <option key={m} value={m}>{fmtN(m)}</option>)}
              </Select>
              <Select label="Mileage to" value={filters.miles_to} onChange={(v) => setF({ miles_to: v })}>
                <option value="">Any</option>
                {MILEAGE_STEPS.map((m) => <option key={m} value={m}>{fmtN(m)}</option>)}
              </Select>
              <div className="wide checks">
                <label className="check-option">
                  <input type="checkbox" checked={!!filters.photo} onChange={(e) => setF({ photo: e.target.checked ? "1" : "" })} />
                  Only cars with a photo
                </label>
                <label className="check-option">
                  <input type="checkbox" checked={!!filters.reduced} onChange={(e) => setF({ reduced: e.target.checked ? "1" : "" })} />
                  Recently reduced
                </label>
              </div>
              <p className="note wide">Cars with no drivetrain, fuel or colour listed are hidden while that filter is set.</p>
            </div>
          )}
          {chips.length > 0 && (
            <ul className="quick-links applied" aria-label="Applied filters" style={{ listStyle: "none", padding: 0 }}>
              {chips.map(([text, remove]) => (
                <li key={text}>
                  <button className="chip" aria-label={`Remove filter: ${text}`} onClick={removeChip(remove)}>{text} <span aria-hidden="true">×</span></button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="results-title" style={{ marginTop: 28 }}>
          <div className="results-bar">
            <h1 id="results-title" className="page-title">
              Used cars{" "}
              <span className="num" role="status">{results.state === "loading" ? "Loading…" : results.state === "error" ? "" : `${fmtN(results.total)} ${results.total === 1 ? "result" : "results"}`}</span>
            </h1>
            <div className="results-tools">
              <Select label="Sort by" hideLabel value={sortKey} onChange={(v) => { setSortKey(v); setSortDir(SORTS[v].start); }}>
                {Object.entries(SORTS).filter(([k]) => k !== "mpg" || hasMpg || sortKey === "mpg").map(([k, sort]) => <option key={k} value={k}>{sort.label}</option>)}
              </Select>
              {!featured && (
                <button className="btn-quiet" title="Flip the order" onClick={() => setSortDir(sortDir === "asc" ? "desc" : "asc")}>
                  <span aria-hidden="true">{sortDir === "asc" ? "↑" : "↓"}</span> {SORTS[sortKey][sortDir]}
                </button>
              )}
            </div>
          </div>

          {results.state === "error" ? (
            <div className="alert" role="alert">
              <p>The cars couldn't be loaded. Check your connection and try again.</p>
              <p style={{ marginTop: 10 }}><button type="button" className="btn-quiet" onClick={() => setApplied({ ...applied })}>Try again</button></p>
            </div>
          ) : results.state === "loading" && !cards.length ? (
            <div className="card-grid">{[0, 1, 2, 3, 4, 5].map((i) => <CardSkeleton key={i} />)}</div>
          ) : !cards.length ? (
            <div className="empty">
              <p>No cars match these filters.</p>
              <p style={{ marginTop: 8 }}>Widen the price or year range, or <button className="btn-link" onClick={clearAll}>clear all filters</button>.</p>
            </div>
          ) : (
            <div className="card-grid" aria-busy={results.state === "loading"}>
              {cards.map((d) => <ListingCard key={d.listing_id} level={2} {...cardProps(d)} />)}
            </div>
          )}

          {results.state === "ok" && results.fetched < results.total && (
            <div style={{ textAlign: "center", marginTop: 20 }}>
              <button className="btn-quiet" onClick={showMore}>
                Show more cars <span className="num" style={{ fontWeight: 400, color: "var(--muted)" }}>({fmtN(results.total - results.fetched)} more)</span>
              </button>
            </div>
          )}
        </section>
      </main>
      {footer}
    </>
  );
}
