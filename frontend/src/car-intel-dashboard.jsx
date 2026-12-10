import { useState, useEffect, useMemo } from "react";
import { fmt$, fmtN, keep, normalizeBodyType } from "./utils/format";
import { Select } from "./components/Select";
import Market from "./market/Market";
import { API } from "./market/api";
import { carName } from "./market/format";
import { BrandMark, CardSkeleton, DealPill, FUEL_LABELS, ListingCard, ThemeToggle, isPlainClick } from "./components/ui";
import ListingView from "./ListingView";
import PriceCheck from "./PriceCheck";
import { EMPTY, EMPTY_EST, PATHS, SORTS, apiQuery, fromUrl, listingPath, toUrl } from "./urls";

const PRICE_STEPS = [5000, 10000, 15000, 20000, 25000, 30000, 40000, 50000, 75000];
const MILEAGE_STEPS = [10000, 25000, 50000, 75000, 100000, 150000, 200000];

const DRIVETRAINS = ["AWD", "4WD", "FWD", "RWD"];
const COLORS = ["white", "black", "grey", "silver", "blue", "red", "green", "brown", "other"];
const GRADE_CHOICES = [
  { tier: 1, label: "Any grade" },
  { tier: 3, label: "Fair price or better" },
  { tier: 4, label: "Good deals" },
  { tier: 5, label: "Great deals only" },
];

// One shuffle order per visit, so a reload or a second page of cars doesn't reorder the list.
const SEED = (() => {
  try {
    const saved = sessionStorage.getItem("carintel-seed");
    if (saved) return saved;
    const fresh = String(Math.floor(Math.random() * 1e9));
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

const GRADE_MEANINGS = [
  [95, "Well below what similar cars list for, far outside our estimate's usual margin of error."],
  [75, "Clearly below what similar cars list for."],
  [50, "Within the normal range for this car, mileage and year."],
  [25, "Above what similar cars list for."],
  [5, "Well above what similar cars list for."],
];

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const fmtUpdated = (iso) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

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
  const [visibleCount, setVisibleCount] = useState(60);
  const [applied, setApplied] = useState(filters);
  const [commit, setCommit] = useState(0);
  const [results, setResults] = useState({ rows: [], state: "loading" }); // state: loading | ok | error

  const [deals, setDeals] = useState([]);
  const [preview, setPreview] = useState([]); // top deals, shown while the full list loads
  const [stats, setStats] = useState({});
  const [loading, setLoading] = useState({ deals: true, stats: true });
  const [apiError, setApiError] = useState(false);
  const [medianErr, setMedianErr] = useState(null); // the model card's median error, percent

  const [est, setEstAll] = useState(initial.view === "estimator" ? initial.est : EMPTY_EST);
  const setEst = (patch) => setEstAll((e) => ({ ...e, ...patch }));
  const [estResult, setEstResult] = useState(null);
  const [estLoading, setEstLoading] = useState(false);
  const [estError, setEstError] = useState(null);

  const load = async (key, url, setter) => {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status}`);
      setter(await res.json());
    } catch (e) {
      console.error(`Failed to load ${key}:`, e);
      setApiError(true);
    } finally {
      setLoading((l) => ({ ...l, [key]: false }));
    }
  };
  useEffect(() => {
    // The top 100 deals arrive in a fraction of the full list's time, so the
    // first screen shows real listings while everything else downloads.
    fetch(`${API}/deals?limit=100`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setPreview(clean(rows)))
      .catch(() => {});
    load("stats", `${API}/stats`, setStats);
    fetch(`${API}/model-card`).then((r) => (r.ok ? r.json() : null)).then((d) => setMedianErr(d?.card?.test?.median_ape ?? null)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The full list feeds every view but the Market pages, which load their own data: fetch it once the first other view opens.
  const [needDeals, setNeedDeals] = useState(view !== "market");
  if (!needDeals && view !== "market") setNeedDeals(true);
  useEffect(() => {
    if (needDeals) load("deals", `${API}/deals?min_score=0`, (rows) => setDeals(clean(rows)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needDeals]);

  // Entering the listings, or pressing Show, applies the filters being edited.
  useEffect(() => {
    if (view === "results") setApplied({ ...filters });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, commit]);

  // The list: filtered by the API; Featured is its seeded shuffle, the other sorts happen below.
  const featured = sortKey === "featured";
  const featuredQuery = featured ? `sort=featured&seed=${SEED}` : "";
  useEffect(() => {
    if (view !== "results") return undefined;
    const ctl = new AbortController();
    setResults((r) => ({ ...r, state: "loading" }));
    fetch(`${API}/deals?${[apiQuery(applied), featuredQuery].filter(Boolean).join("&")}`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status}`))))
      .then((rows) => setResults({ rows: clean(rows), state: "ok" }))
      .catch((e) => e.name !== "AbortError" && setResults({ rows: [], state: "error" }));
    return () => ctl.abort();
  }, [view, applied, featuredQuery]);

  // How many cars the filters being edited would show, asked a moment after the last change.
  const pendingQuery = apiQuery(filters);
  useEffect(() => {
    if (view !== "results" && view !== "home") return undefined;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`${API}/deals/count?${pendingQuery}`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setCount(d ? d.count : null))
        .catch(() => {});
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [view, pendingQuery]);

  // The open listing. An older link for a relisted car falls back to its current listing (ids start with the VIN).
  const openDeal = view === "listing"
    ? deals.find((d) => d.listing_id === listingId) || preview.find((d) => d.listing_id === listingId) || deals.find((d) => d.vin && d.vin === listingId.split("-")[0])
    : null;

  const optionsFor = (rows, key) => Array.from(new Set(rows.map((d) => d[key]?.toLowerCase()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  // Options are lowercased to merge "FORTE" and "Forte"; show each in its most common spelling, so "bmw" reads "BMW".
  const labels = useMemo(() => {
    const n = {};
    deals.forEach((d) => [d.make, d.model].forEach((s) => s && (n[s] = (n[s] || 0) + 1)));
    const out = {};
    Object.entries(n).sort((a, b) => b[1] - a[1]).forEach(([s]) => { out[s.toLowerCase()] ??= s; });
    return out;
  }, [deals]);
  const label = (s) => labels[s] ?? cap(s);
  const makeOptions = useMemo(() => optionsFor(deals, "make"), [deals]);
  const modelOptions = useMemo(() => (filters.make ? optionsFor(deals.filter((d) => d.make?.toLowerCase() === filters.make), "model") : []), [deals, filters.make]);
  const estModelOptions = useMemo(() => (est.make ? optionsFor(deals.filter((d) => d.make?.toLowerCase() === est.make), "model") : []), [deals, est.make]);
  const estTrimOptions = useMemo(() => {
    if (!est.make || !est.model) return [];
    const set = new Set();
    deals.filter((d) => d.make?.toLowerCase() === est.make && d.model?.toLowerCase() === est.model).forEach((d) => d.trim && set.add(d.trim.trim()));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [deals, est.make, est.model]);
  const yearOptions = useMemo(() => Array.from(new Set(deals.map((d) => d.year).filter(Boolean))).sort((a, b) => a - b), [deals]);

  // Body types with how many listings each has, most common first.
  const bodyCounts = useMemo(() => {
    const counts = {};
    deals.forEach((d) => {
      const b = normalizeBodyType(d.body_type);
      counts[b] = (counts[b] || 0) + 1;
    });
    return Object.entries(counts).filter(([b]) => b !== "Unknown").sort((a, b) => b[1] - a[1]);
  }, [deals]);

  // The API already leaves out stale ads (unseen for 3 weeks, or on sale 6+ months).
  // Home page: only cars with a photo; the full listings page still shows all.
  const topDeals = useMemo(() => (deals.length ? deals : preview).filter((d) => d.deal_score != null && d.photo_url).sort((a, b) => b.deal_score - a.deal_score), [deals, preview]);

  // Featured keeps the API's order; every other sort is applied to the rows it returned.
  const sortedDeals = useMemo(() => {
    if (featured) return results.rows;
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : -Infinity);
    const field = { score: "deal_score", price: "price", savings: "savings", mileage: "mileage", year: "year" }[sortKey];
    // null = unknown; sorted last in either direction rather than as 0.
    const val = (d) => {
      const m = [d.city_mpg, d.highway_mpg].filter(Boolean);
      const v = sortKey === "found" ? Date.parse(d.first_seen) : sortKey === "mpg" ? (m.length ? m.reduce((a, b) => a + b) / m.length : NaN) : d[field] == null ? NaN : Number(d[field]);
      return Number.isFinite(v) ? v : null;
    };
    const dir = sortDir === "asc" ? 1 : -1;
    return [...results.rows].sort((a, b) => {
      const x = val(a), y = val(b);
      if (x === null || y === null) return (x === null) - (y === null);
      return x === y ? num(b.deal_score) - num(a.deal_score) : (x - y) * dir;
    });
  }, [results.rows, featured, sortKey, sortDir]);
  const hasMpg = useMemo(() => results.rows.filter((d) => d.city_mpg || d.highway_mpg).length >= 20, [results.rows]);

  // Thousands of cards at once would make the page sluggish: render a slice.
  useEffect(() => setVisibleCount(60), [results.rows, sortKey, sortDir]);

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

  const runEstimate = async () => {
    if (!est.make || !est.model || !est.year || !est.mileage) {
      setEstError("Choose a make and model, and enter the year and mileage.");
      return;
    }
    setEstLoading(true);
    setEstError(null);
    setEstResult(null);
    try {
      const params = new URLSearchParams({ make: est.make, model: est.model, year: est.year, mileage: est.mileage, ...(est.trim && { trim: est.trim }) });
      const res = await fetch(`${API}/predict?${params}`);
      const data = await res.json().catch(() => ({}));
      // The API's 400 messages are written for people ("year must be between …").
      if (!res.ok || data.error) throw new Error(res.status === 400 && data.error ? data.error : "The estimate isn't available right now. Try again in a minute.");
      setEstResult({ ...data, used: est }); // the inputs this result is for
    } catch (e) {
      setEstError(e instanceof TypeError ? "Couldn't reach the server. Check your connection and try again." : e.message);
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

  const wrap = view === "results" ? "wrap wide" : "wrap";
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
        <div className={wrap}>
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
      <div className={wrap}>
        <span>Grades compare each asking price with a <a {...pathLink("/market/method")}>market-value model</a> trained on recent listings in the western US.</span>
        <span>{stats.last_updated ? `Listings updated ${fmtUpdated(stats.last_updated)}` : ""}</span>
      </div>
    </footer>
  );

  const total = loading.deals ? stats.graded_listings : deals.length;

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
    return (
      <>
        {header}
        <main className="wrap" id="main" tabIndex={-1}>
          <h1 id="search-title" className="page-title">Search {total ? fmtN(total) : ""} used cars</h1>
          {medianErr != null && (
            <p className="note" style={{ marginTop: -8, marginBottom: 20 }}>
              Grades come from a price model whose estimates are typically within {medianErr.toFixed(1)}% of the asking price. <a {...pathLink("/market/method")}>How the model works</a>
            </p>
          )}
          <section className="search-panel" aria-labelledby="search-title">
            <div className="search-grid">{primaryRow(() => setView("results"))}</div>
            <div className="quick-links">
              <button className="chip" onClick={() => showListings({ grade: 4 }, true)}>Good deals</button>
              <button className="chip" onClick={() => showListings({ price_to: "15000" }, true)}>Under $15,000</button>
              <button className="chip" onClick={() => showListings({ miles_to: "50000" }, true)}>Under 50,000 miles</button>
              <button className="chip" onClick={() => showListings({ year_from: String(new Date().getFullYear() - 3) }, true)}>3 years old or newer</button>
            </div>
          </section>

          <section className="section" aria-labelledby="best-title">
            <div className="section-head">
              <h2 id="best-title">Priced furthest below market</h2>
              <NavLink to="results" view={view} className="btn-link" onNavigate={() => showListings()}>
                See all deals
              </NavLink>
            </div>
            <div className="card-grid four">
              {topDeals.length
                ? topDeals.slice(0, 4).map((d) => <ListingCard key={d.listing_id} {...cardProps(d)} />)
                : [0, 1, 2, 3].map((i) => <CardSkeleton key={i} />)}
            </div>
          </section>

          {bodyCounts.length > 0 && (
            <section className="section" aria-labelledby="body-title">
              <div className="section-head">
                <h2 id="body-title">Shop by body type</h2>
              </div>
              <div className="body-tiles">
                {bodyCounts.slice(0, 8).map(([b, n]) => (
                  <button key={b} className="body-tile" onClick={() => showListings({ body: b })}>
                    <strong>{b}</strong>
                    <span className="num">{fmtN(n)} listings</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="section" aria-labelledby="grades-title">
            <div className="section-head">
              <h2 id="grades-title">How prices are graded</h2>
            </div>
            <ul className="grade-scale">
              {GRADE_MEANINGS.map(([score, text]) => (
                <li key={score}>
                  <DealPill score={score} />
                  <div>{text}</div>
                </li>
              ))}
              <li>
                <DealPill score={null} />
                <div>We've seen no other dealer's car like this, or only one or two with a price far from this one, so there is nothing reliable to compare it with.</div>
              </li>
            </ul>
            <p className="note">
              Each listing is compared with what our model expects similar cars to list for, allowing for how accurate that estimate usually is at that price. It can't see condition, options or service history, so always check the car itself.
            </p>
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
          <ListingView deal={openDeal} listingId={listingId} loadingDeals={loading.deals} deals={deals} onBrowse={() => setView("results")} pathLink={pathLink} cardProps={cardProps} />
        ) : (
          <PriceCheck est={est} setEst={setEst} estResult={estResult} setEstResult={setEstResult} estLoading={estLoading} estError={estError} runEstimate={runEstimate}
            deals={deals} makeOptions={makeOptions} modelOptions={estModelOptions} trimOptions={estTrimOptions} label={label} showListings={showListings} />
        )}
        {footer}
      </>
    );
  }

  // ── LISTINGS ────────────────────────────────────────────────────────────────
  const cards = sortedDeals.slice(0, visibleCount);
  const clearAll = () => { setFilters(EMPTY); setCommit((c) => c + 1); };
  const removeChip = (patch) => () => { setF(patch); setCommit((c) => c + 1); };
  const appliedMore = chips.length + (phone ? [filters.price_from, filters.year_from, filters.grade].filter(Boolean).length : 0);
  return (
    <>
      {header}
      <main className={wrap} id="main" tabIndex={-1}>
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
              <span className="num" role="status">{results.state === "loading" ? "Loading…" : results.state === "error" ? "" : `${fmtN(sortedDeals.length)} results`}</span>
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

          {results.state === "ok" && visibleCount < sortedDeals.length && (
            <div style={{ textAlign: "center", marginTop: 20 }}>
              <button className="btn-quiet" onClick={() => setVisibleCount((v) => v + 60)}>
                Show more cars <span className="num" style={{ fontWeight: 400, color: "var(--muted)" }}>({fmtN(sortedDeals.length - visibleCount)} more)</span>
              </button>
            </div>
          )}
        </section>
      </main>
      {footer}
    </>
  );
}
