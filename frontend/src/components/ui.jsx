import { useEffect, useRef, useState } from "react";
import { dealTier, dealTierLabel } from "../utils/scoreColor";
import { carName } from "../market/format";
import { fmt$, fmtN, normalizeBodyType } from "../utils/format";

const PILL_CLASS = ["pill-over", "pill-high", "pill-fair", "pill-good", "pill-great"];

export function DealPill({ score }) {
  if (score == null) return <span className="pill pill-fair">Not rated</span>;
  return <span className={`pill ${PILL_CLASS[dealTier(score) - 1]}`}>{dealTierLabel(score)}</span>;
}

// "$6,125 below market" reads the right way round; a signed "Savings" did not.
export const NOT_RATED_WHY = "Not enough similar cars to rate";

// A gap on a car graded Fair is within the estimate's usual error, so it gets no good or bad colour.
export function vsMarket(savings, score) {
  if (savings == null) return { text: "", cls: "at" };
  if (Math.abs(savings) < 50) return { text: "At market value", cls: "at" };
  const fair = dealTier(score) === 3;
  return savings > 0
    ? { text: `${fmt$(savings)} below market`, cls: fair ? "at" : "below" }
    : { text: `${fmt$(-savings)} above market`, cls: fair ? "at" : "above" };
}

/**
 * Where the asking price sits against similar cars. deal_score is 50 at the
 * market estimate and moves 40 points per 3 typical model errors, so the
 * middle third (scores 35–65) is the "fair" band and the marker runs from
 * well below market (left) to well above (right).
 */
export function PriceBar({ score, captions = true }) {
  if (score == null) return null;
  const pos = Math.min(98, Math.max(2, 50 - (score - 50)));
  return (
    <div className="pricebar" {...(captions ? { "aria-hidden": "true" } : { role: "img", "aria-label": `Grade ${Math.round(score)} of 100, from well below market to well above` })}>
      <div className="pricebar-track">
        <span /><span /><span />
        <span className="pricebar-mark" style={{ left: `${pos}%` }} />
      </div>
      {captions && (
        <div className="pricebar-legend">
          <span>Below market</span>
          <span>Above market</span>
        </div>
      )}
    </div>
  );
}

// Plain side-on car outline for listings without a photo yet.
function CarOutline() {
  return (
    <svg width="96" height="40" viewBox="0 0 96 40" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 29V22c0-2 1.5-3.4 3.5-3.8L24 15l10-8.5c1.3-1.1 3-1.5 4.6-1.5H58c2 0 3.8.8 5 2.3L72 15l13.5 2.4c2.6.5 4.5 2.7 4.5 5.3V29" />
      <path d="M6 29h8M34 29h28M82 29h8" />
      <circle cx="24" cy="30" r="7" />
      <circle cx="72" cy="30" r="7" />
      <path d="M36 15h28M48 6v9" />
    </svg>
  );
}

// main: the page's main photo, loaded first; every other photo waits until it's near the screen.
export function Photo({ src, alt, main }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    // CSS gives a photo box holding this a shorter band, so photo-less cards don't fill the page with empty boxes.
    return (
      <div className="no-photo">
        <CarOutline />
        <span>No photo available</span>
      </div>
    );
  }
  return <img src={src} alt={alt} loading={main ? "eager" : "lazy"} fetchPriority={main ? "high" : undefined} decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

// Listing page photos: one large photo with previous/next, and a strip of thumbnails.
// The parent remounts it per listing (key), so it always opens on the first photo.
export function Gallery({ photos, alt }) {
  const [i, setI] = useState(0);
  const n = photos.length;
  const strip = useRef(null);
  // The thumbnails are full-size photos, so each gets its src only when it comes near the visible part of the strip.
  useEffect(() => {
    if (!strip.current) return undefined;
    const io = new IntersectionObserver((entries) => entries.forEach(({ isIntersecting, target }) => {
      if (!isIntersecting) return;
      target.firstChild.src = target.dataset.src;
      io.unobserve(target);
    }), { root: strip.current, rootMargin: "0px 80px" });
    [...strip.current.children].forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [photos]);
  // Keep the open photo's thumbnail in view (which also loads it).
  useEffect(() => {
    const el = strip.current?.children[i];
    if (el) strip.current.scrollLeft = el.offsetLeft - (strip.current.clientWidth - el.offsetWidth) / 2;
  }, [i]);
  if (n <= 1) return <div className="detail-photo"><Photo src={photos[0]} alt={alt} main /></div>;
  const go = (d) => setI((i + d + n) % n);
  return (
    <div className="gallery" onKeyDown={(e) => { if (e.key === "ArrowLeft") go(-1); if (e.key === "ArrowRight") go(1); }}>
      <div className="detail-photo">
        <Photo key={photos[i]} src={photos[i]} alt={`${alt}, photo ${i + 1} of ${n}`} main={i === 0} />
        <button type="button" className="gallery-nav prev" aria-label="Previous photo" onClick={() => go(-1)}>‹</button>
        <button type="button" className="gallery-nav next" aria-label="Next photo" onClick={() => go(1)}>›</button>
        <span className="gallery-count num" aria-hidden="true">{i + 1} / {n}</span>
      </div>
      <div className="gallery-thumbs" ref={strip}>
        {photos.map((src, j) => (
          <button type="button" key={src} data-src={src} className={j === i ? "on" : ""} aria-label={`Photo ${j + 1}`} aria-current={j === i}
            onClick={() => setI(j)}>
            <img alt="" decoding="async" referrerPolicy="no-referrer"
              onError={(e) => { e.currentTarget.parentElement.hidden = true; }} />
          </button>
        ))}
      </div>
    </div>
  );
}

export const FUEL_LABELS = { gas: "Gas", hybrid: "Hybrid", electric: "Electric", diesel: "Diesel" };
// "AWD · Hybrid": whichever of the two the data has.
export const driveFuel = (d) => [d.drivetrain, FUEL_LABELS[d.fuel]].filter(Boolean).join(" · ");
export const showFees = (d) => d.fees > 0 && d.price_includes_fees !== 1;
export const Certified = () => <span className="pill pill-cert">Certified</span>;

// A left click with no modifier key. Other clicks (new tab, new window) are left to the browser.
export const isPlainClick = (e) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0);

// Days since our scraper last saw the ad live (0 = in the latest run).
export const daysSinceSeen = (deal) =>
  deal.last_seen ? Math.max(0, Math.floor((Date.now() - new Date(`${deal.last_seen}T00:00:00Z`)) / 86400000)) : null;

// days_listed is as of our last sighting; add the days since then.
export const daysOnSale = (deal) => (deal.days_listed ?? 0) + (daysSinceSeen(deal) ?? 0);

// Flagged deals skew old (median 117 days for 5 stars vs ~90 overall): a long
// wait usually means price cuts on a car buyers passed over, so say so.
export const STALE_DAYS = 90;

// level: the heading level of the title, one below the section it sits in.
export function ListingCard({ deal, href, onOpen, level = 3 }) {
  const Title = `h${level}`;
  const name = `${deal.year} ${carName(deal.make, deal.model)}`;
  const vm = vsMarket(deal.savings, deal.deal_score);
  const sub = [deal.trim, normalizeBodyType(deal.body_type)].filter((v) => v && v !== "Unknown").join(", ");
  const place = [deal.location_city, deal.location_state].filter(Boolean).join(", ");
  return (
    <article className="card">
      <div className="card-photo">
        <Photo src={deal.photo_url} alt={name} />
        <DealPill score={deal.deal_score} />
        {deal.is_certified === 1 && <Certified />}
      </div>
      <div className="card-body">
        <Title className="card-title">
          <a
            href={href}
            onClick={(e) => {
              if (!isPlainClick(e)) return;
              e.preventDefault();
              onOpen(deal);
            }}
          >
            {name}
          </a>
        </Title>
        {sub && <div className="card-sub">{sub}</div>}
        {driveFuel(deal) && <div className="card-sub">{driveFuel(deal)}</div>}
        <div className="card-price num">{fmt$(deal.price)}{showFees(deal) && <span className="card-fees"> + fees</span>}</div>
        {deal.deal_score == null ? <div className="card-value">{NOT_RATED_WHY}</div> : <>
          <div className={`card-market num ${vm.cls}`}>{vm.text}</div>
          <div className="card-value num">Market value {fmt$(deal.predicted_price)}</div>
          <PriceBar score={deal.deal_score} captions={false} />
        </>}
        <div className="card-specs">
          <span className="num">{fmtN(deal.mileage)} mi</span>
          {place && <span>{place}</span>}
          {daysOnSale(deal) >= STALE_DAYS
            ? <span className="num caution">For sale for {fmtN(daysOnSale(deal))} days</span>
            : <span className="num">Listed {fmtN(daysOnSale(deal))} days</span>}
          {deal.reduced && <span className="num">Reduced {fmt$(deal.reduced.amount)}</span>}
        </div>
      </div>
    </article>
  );
}

export function CardSkeleton() {
  return (
    <div className="card" aria-hidden="true">
      <div className="card-photo skeleton" style={{ borderRadius: 0 }} />
      <div className="card-body" style={{ gap: 10 }}>
        <div className="skeleton" style={{ height: 18, width: "70%" }} />
        <div className="skeleton" style={{ height: 24, width: "40%" }} />
        <div className="skeleton" style={{ height: 14, width: "85%" }} />
      </div>
    </div>
  );
}

export function BrandMark() {
  // A speedometer needle at "fair": the product's one idea, as a mark.
  return (
    <svg width="26" height="18" viewBox="0 0 26 18" aria-hidden="true">
      <path d="M3 15a10 10 0 0 1 20 0" fill="none" stroke="var(--control)" strokeWidth="3" strokeLinecap="round" />
      <path d="M3 15a10 10 0 0 1 6.2-9.2" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
      <path d="M13 15 18 7" stroke="var(--ink)" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="13" cy="15" r="2.4" fill="var(--ink)" />
    </svg>
  );
}

const THEME_KEY = "carintel-theme";

// Follows the system theme until clicked; then data-theme pins the choice.
const isDark = () => {
  const t = document.documentElement.dataset.theme;
  return t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
};

export function ThemeToggle() {
  const [dark, setDark] = useState(isDark);
  const toggle = () => {
    const next = isDark() ? "light" : "dark";
    setDark(next === "dark");
    document.documentElement.dataset.theme = next;
    // The browser bar follows the choice too (theme-init.js does the same for a saved one).
    const ground = getComputedStyle(document.documentElement).getPropertyValue("--ground").trim();
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = ground; });
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (e) {}
  };
  // Both icons render; CSS crossfades them from the theme, so the icon is right before React runs.
  return (
    <button className="icon-btn theme-toggle" onClick={toggle} aria-label={dark ? "Use light theme" : "Use dark theme"} title={dark ? "Light theme" : "Dark theme"}>
      <svg className="i-sun" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
      <svg className="i-moon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 13.5A8.5 8.5 0 1 1 10.5 3a6.6 6.6 0 0 0 10.5 10.5Z" />
      </svg>
    </button>
  );
}
