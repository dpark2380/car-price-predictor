import { TIER_MIN } from "./utils/scoreColor";

// Sort fields: the direction each starts in when picked, and what each
// direction means in plain words (shown on the flip button).
export const SORTS = {
  featured: { label: "Featured",   start: "desc", asc: "Best first",   desc: "Best first" },
  score:   { label: "Deal score",   start: "desc", asc: "Worst first",  desc: "Best first" },
  savings: { label: "Below market", start: "desc", asc: "Least first",  desc: "Most first" },
  price:   { label: "Price",        start: "asc",  asc: "Low to high",  desc: "High to low" },
  mileage: { label: "Mileage",      start: "asc",  asc: "Low to high",  desc: "High to low" },
  year:    { label: "Year",         start: "desc", asc: "Oldest first", desc: "Newest first" },
  found:   { label: "Date found",   start: "desc", asc: "Oldest first", desc: "Newest first" },
  mpg:     { label: "Fuel economy", start: "desc", asc: "Low to high",  desc: "High to low" },
};

// The API's query string for a set of filters (URL-named, see fromUrlParams).
const API_PARAMS = { make: "make", model: "model", body: "body", price_from: "min_price", price_to: "max_price", year_from: "min_year", year_to: "max_year", miles_from: "min_miles", miles_to: "max_miles", drivetrain: "drivetrain", fuel: "fuel", color: "color", photo: "has_photo", reduced: "reduced" };
export const apiQuery = (f) => {
  const q = new URLSearchParams();
  Object.entries(API_PARAMS).forEach(([k, name]) => f[k] && q.set(name, f[k]));
  // grade is the lowest deal tier shown (3 = Fair price, 4 = Good, 5 = Great); the API takes that tier's lowest score.
  if (f.grade > 1) q.set("min_score", TIER_MIN[f.grade - 1]);
  return q.toString();
};

// The API's sort for the listings: Featured is a shuffle that keeps one order for the visit's seed.
export const sortQuery = (key, dir, seed) => (key === "featured" ? `sort=featured&seed=${seed}` : `sort=${key}&dir=${dir}`);

// ── URLs ─────────────────────────────────────────────────────────────────────
// Each view has a path and its inputs live in the query string, so Back works
// and a filtered search or an estimate can be bookmarked or shared. Cloudflare
// Pages serves index.html for any path (the build has no 404.html). A single
// listing lives at /listings/<listing_id>. The Market area is /market, /market/<make>,
// /market/<make>/<model>, /market/method and /car/<vin>; its own router reads the path.
export const PATHS = { home: "/", results: "/listings", estimator: "/price-check", listing: "/listings/", market: "/market" };
export const listingPath = (id) => `/listings/${encodeURIComponent(id)}`;

export function fromUrl() {
  const q = new URLSearchParams(window.location.search);
  const path = window.location.pathname;
  if (path.startsWith("/listings/") && path.length > "/listings/".length) {
    return { ...fromUrlParams(new URLSearchParams(), "listing"), view: "listing", listingId: decodeURIComponent(path.slice("/listings/".length)) };
  }
  if (path === "/market" || path.startsWith("/market/") || path.startsWith("/car/")) {
    return { ...fromUrlParams(new URLSearchParams(), "market"), marketPath: path };
  }
  return fromUrlParams(q, Object.keys(PATHS).find((v) => PATHS[v] === path) || "home");
}

// Listing filters and price-check inputs, in URL names. grade is "" or the lowest tier shown (3, 4 or 5); photo and reduced are "" or "1".
export const EMPTY = { make: "", model: "", body: "", price_from: "", price_to: "", year_from: "", year_to: "", miles_from: "", miles_to: "", grade: "", photo: "", reduced: "", drivetrain: "", fuel: "", color: "" };
export const EMPTY_EST = { make: "", model: "", trim: "", year: "", mileage: "" };

export function fromUrlParams(q, view) {
  const get = (k) => (view === "home" ? "" : q.get(k) ?? "");
  const pick = (empty) => Object.fromEntries(Object.keys(empty).map((k) => [k, get(k)]));
  const filters = pick(EMPTY);
  filters.grade = [3, 4, 5].includes(Number(filters.grade)) ? Number(filters.grade) : "";
  filters.photo = filters.photo === "1" ? "1" : "";
  filters.reduced = filters.reduced === "1" ? "1" : "";
  const sortKey = SORTS[get("sort")] ? get("sort") : "featured";
  const dir = get("dir").toLowerCase();
  return { view, listingId: "", marketPath: "", filters, est: pick(EMPTY_EST), sortKey, sortDir: dir === "asc" || dir === "desc" ? dir : SORTS[sortKey].start };
}

export function toUrl(view, params) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== "" && v != null) q.set(k, v);
  });
  const qs = q.toString();
  return PATHS[view] + (qs ? `?${qs}` : "");
}
