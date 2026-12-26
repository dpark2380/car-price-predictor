import { Fragment, useEffect, useState } from "react";
import { fmt$, fmtN, normalizeBodyType } from "./utils/format";
import { API, getJson, marketPath as marketUrl } from "./market/api";
import { AskingPrices, hasAskingPrices } from "./market/AskingPrices";
import { carName, plural } from "./market/format";
import { dealTier } from "./utils/scoreColor";
import { PATHS } from "./urls";
import { Certified, DealPill, Gallery, ListingCard, NOT_RATED_WHY, PriceBar, STALE_DAYS, daysOnSale, FUEL_LABELS, showFees, vsMarket } from "./components/ui";

// Dealer colour names arrive in any case ("GRAY", "isle of man green"): title case them, small joining words lower.
const colourName = (s) => s.replace(/\*+$/, "").toLowerCase().replace(/(^|[\s/-])([a-z]+)/g, (m, sep, w, i) => sep + (i && /^(of|and|the|de|on|with|in)$/.test(w) ? w : w[0].toUpperCase() + w.slice(1)));

// One listing: deal is null while it loads, or when the listing is gone. comps: up to 4 similar cars, nearest mileage first.
// photos and specs come with it; specs stay empty until the pipeline has fetched them.
export default function ListingView({ deal, listingId, loadingDeals, failed, comps, photos, specs, onBrowse, pathLink, cardProps }) {
  const [options, setOptions] = useState(null);
  const [car, setCar] = useState(); // the car's page data, for the asking-price plot; null when it failed to load

  // Factory options come from a paid lookup the API makes once per car, and only when it can: nothing shows until then.
  // Price history is no longer fetched here: the car page loads it on request.
  const openVin = deal?.vin;
  useEffect(() => {
    setOptions(null);
    if (!openVin) return;
    let live = true;
    const load = (path, set) =>
      fetch(`${API}/${path}?vin=${encodeURIComponent(openVin)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((v) => live && v?.available && set(v))
        .catch(() => {});
    load("options", setOptions);
    return () => { live = false; };
  }, [openVin]);

  const rated = deal?.deal_score != null;
  useEffect(() => {
    setCar(undefined);
    if (!openVin || !rated) return undefined;
    const ctl = new AbortController();
    getJson(`/car/${encodeURIComponent(openVin)}`, ctl.signal).then(setCar).catch((e) => e.name !== "AbortError" && setCar(null));
    return () => ctl.abort();
  }, [openVin, rated]);

  const goBack = (e) => {
    e.preventDefault();
    // Came from inside the site: Back keeps the previous page's filters.
    if (window.history.state?.inApp) window.history.back();
    else onBrowse();
  };
  if (!deal) {
    return (
      <main className="wrap" id="main" tabIndex={-1}>
        <a className="back-link" href={PATHS.results} onClick={goBack}>← Listings</a>
        {loadingDeals ? (
          <div className="detail" aria-hidden="true"><div className="detail-photo skeleton" /><div className="panel skeleton" style={{ height: 320 }} /></div>
        ) : (
          <div className="empty" style={{ marginTop: 12 }}>
            <p>{failed ? "We couldn't load this listing. Check your connection and reload the page." : "This listing isn't in our current data. It may have sold or been taken down."}</p>
            <p style={{ marginTop: 8 }}><button className="btn-link" onClick={() => onBrowse()}>Browse current listings</button></p>
          </div>
        )}
      </main>
    );
  }
  const name = `${deal.year} ${carName(deal.make, deal.model)}`;
  const vm = vsMarket(deal.savings, deal.deal_score);
  const onSale = daysOnSale(deal);
  const atDealer = deal.dos_active != null && Math.abs(onSale - deal.dos_active) >= 7 ? deal.dos_active : null; // shown only when it differs clearly
  const color = deal.exterior_color || deal.base_ext_color;
  const dealerKind = { franchise: "Franchise dealer", independent: "Independent dealer" }[deal.dealer_type];
  const dealerLine = [dealerKind, deal.stock_no && `Stock ${deal.stock_no}`].filter(Boolean).join(" · ");
  // "4WD · 5.0L 8-cyl · Gas · 2 doors" from whichever parts the listing has; seats only on SUVs and vans.
  const engine = [deal.engine_size && `${Number(deal.engine_size).toFixed(1)}L`, deal.cylinders && `${deal.cylinders}-cyl`].filter(Boolean).join(" ");
  const facts = [deal.drivetrain, engine, FUEL_LABELS[deal.fuel], deal.doors && `${deal.doors} doors`,
    deal.seats && /suv|van/i.test(deal.body_type || "") && `${deal.seats} seats`].filter(Boolean).join(" · ");
  // The listing's own length wins over the NHTSA one.
  const lengthRow = deal.overall_length != null ? ["Length", `${Number(deal.overall_length).toFixed(1)} in`] : null;
  const specsWithLength = !lengthRow ? specs
    : specs.some((g) => g.group === "Dimensions & Weights")
      ? specs.map((g) => (g.group !== "Dimensions & Weights" ? g : { ...g, rows: g.rows.some(([l]) => l === "Length") ? g.rows.map((r) => (r[0] === "Length" ? lengthRow : r)) : [lengthRow, ...g.rows] }))
      : [...specs, { group: "Dimensions & Weights", rows: [lengthRow] }];
  const k = deal.comparables;
  // While it loads, a car with enough others to plot keeps the plot's place.
  const plot = car ? hasAskingPrices(car) : car === undefined && rated && openVin && k >= 5;
  const carTitle = `${deal.year} ${carName(deal.make, deal.model)}`;
  const err = deal.typical_error_pct;
  const mi = comps.map((d) => d.mileage).sort((a, b) => a - b);
  const milesOff = comps.length >= 3 ? Math.round((deal.mileage - (mi[(mi.length - 1) >> 1] + mi[mi.length >> 1]) / 2) / 1000) * 1000 : 0;
  return (
    <main className="wrap" id="main" tabIndex={-1}>
      <a className="back-link" href={PATHS.results} onClick={goBack}>← Listings</a>
      <div className="detail">
        <Gallery key={deal.listing_id} photos={photos.length ? photos : [deal.photo_url].filter(Boolean)} alt={name} />
        <section className="panel" aria-labelledby="listing-title">
          <DealPill score={deal.deal_score} />
          {deal.is_certified === 1 && <Certified />}
          <h1 id="listing-title" style={{ marginTop: 10 }}>{name}</h1>
          <div className="card-sub">{[deal.trim, normalizeBodyType(deal.body_type)].filter((v) => v && v !== "Unknown").join(", ")}</div>
          {facts && <div className="card-sub">{facts}</div>}
          <div className="card-price num">{fmt$(deal.price)}</div>
          {showFees(deal) && <div className="fees num">Plus {fmt$(deal.fees)} dealer fees</div>}
          {rated ? <>
            <div className={`card-market num ${vm.cls}`}>{vm.text}</div>
            <PriceBar score={deal.deal_score} />
            {dealTier(deal.deal_score) >= 4 && onSale >= STALE_DAYS && <p className="note caution">Note: For sale for {fmtN(onSale)} days</p>}
          </> : <p className="note">{NOT_RATED_WHY}</p>}
          <dl className="facts">
            {rated && <><dt>Market value</dt><dd className="num">{fmt$(deal.predicted_price)}</dd></>}
            <dt>Mileage</dt><dd className="num">{fmtN(deal.mileage)} mi</dd>
            <dt>Location</dt><dd>{[deal.location_city, deal.location_state].filter(Boolean).join(", ") || "—"}</dd>
            {color && <><dt>Colour</dt><dd>{deal.color_family && <i className="sw" style={{ "--sw": `var(--c-${deal.color_family})` }} />}{colourName(color)}</dd></>}
            {(deal.interior_color || deal.base_int_color) && <><dt>Interior</dt><dd>{colourName(deal.interior_color || deal.base_int_color)}</dd></>}
            <dt>{atDealer != null ? "On the market" : "On sale for"}</dt>
            <dd className={`num ${onSale >= STALE_DAYS ? "caution" : ""}`}>{fmtN(onSale)} days</dd>
            {atDealer != null && <><dt>At this dealer</dt><dd className="num">{fmtN(atDealer)} days</dd></>}
            {deal.reduced && <><dt>Reduced</dt><dd className="num">Was {fmt$(deal.reduced.was)}, now {fmt$(deal.price)} (−{Math.round(deal.reduced.pct)}%)</dd></>}
            {deal.dealer_name && (
              <>
                <dt>Dealer</dt>
                <dd>
                  {deal.dealer_name}
                  {dealerLine && <span className="dealer-sub">{dealerLine}</span>}
                  {deal.dealer_street && <span className="dealer-sub">{[deal.dealer_street, deal.location_city, deal.location_state].filter(Boolean).join(", ")}</span>}
                </dd>
              </>
            )}
            {/* Many small dealers' sites block visitors they think are bots; a phone number is never blocked. */}
            {deal.dealer_phone && <><dt>Phone</dt><dd><a href={`tel:${deal.dealer_phone.replace(/[^\d+]/g, "")}`}>{deal.dealer_phone}</a></dd></>}
          </dl>
          {deal.url && (
            <div style={{ marginTop: 18 }}>
              <a className="btn" href={deal.url} target="_blank" rel="noopener noreferrer">
                View on the dealer's website<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </div>
          )}
          <div className="linkrow">
            {deal.vin && <a className="btn-quiet" {...pathLink(`/car/${encodeURIComponent(deal.vin)}`)}>Price history</a>}
            <a className="btn-quiet" {...pathLink(marketUrl(deal.make, deal.model))}>All {plural(carName(deal.make, deal.model))}</a>
            <a className="btn-quiet" {...pathLink("/market/method")}>How accurate is this?</a>
          </div>
        </section>
      </div>

      <section className="section" aria-labelledby="why-title">
        <div className="section-head"><h2 id="why-title">{rated ? "Why this estimate" : "Why there's no rating"}</h2></div>
        <div className={plot ? "panel why with-plot" : "panel why"}>
          <div>
          {rated ? (
            <p>
              Estimated at {fmt$(deal.predicted_price)}.
              {err != null && ` For cars like this the estimate is usually within ${err.toFixed(1)}% (so ${fmt$(Math.round(deal.predicted_price * (1 - err / 100) / 100) * 100)} to ${fmt$(Math.round(deal.predicted_price * (1 + err / 100) / 100) * 100)}).`}
            </p>
          ) : (
            k >= 1 ? (
              <p>Our price model has only {k} other {k > 1 ? plural(carTitle) : carTitle} from other dealers to learn from, and this price is far from what {k === 1 ? "it suggests" : "they suggest"}. With so few to compare, we can't tell a bargain from a bad estimate.</p>
            ) : (
              <p>Our price model has no other {carTitle} from other dealers to learn from, so we can't say what it should cost.</p>
            )
          )}
          {rated && k != null && deal.cohort_median_price != null && (
            <p>
              Based on {fmtN(k)} other {k === 1 ? carTitle : plural(carTitle)} at other dealers, which typically {k === 1 ? "lists" : "list"} for {fmt$(deal.cohort_median_price)}.
              {k <= 2 && " That's very few, so treat the rating as rough."}
            </p>
          )}
          </div>
          {plot && (
            <div className="market plot">
              {car && <><h3>Asking prices of {plural(carTitle)}</h3><AskingPrices car={car} /></>}
            </div>
          )}
        </div>
        {comps.length > 0 && (
          <>
            <h3 className="why-similar">{rated ? `Similar ${plural(carName(deal.make, deal.model))}, nearest mileage first` : "Closest we have"}</h3>
            <div className="card-grid four">
              {comps.map((d) => <ListingCard key={d.listing_id} level={4} {...cardProps(d)} />)}
            </div>
            {Math.abs(milesOff) > 2000 && <p className="note">This car has about {fmtN(Math.abs(milesOff))} {milesOff < 0 ? "fewer" : "more"} miles than these.</p>}
          </>
        )}
      </section>

      {options?.options?.length > 0 && (
        <section className="section" aria-labelledby="options-title">
          <div className="section-head"><h2 id="options-title">Factory options</h2></div>
          <div className="panel why">
            {options.combined_msrp != null && <p>Sticker price when new: {fmt$(options.combined_msrp)}</p>}
            <ul className="why-list">
              {options.options.map((o, i) => (
                <li key={`${o.code}-${i}`}>
                  <span>{o.name}</span>
                  <span className="num">{o.msrp != null ? fmt$(o.msrp) : ""}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {specsWithLength.length > 0 && (
        <section className="section" aria-labelledby="specs-title">
          <div className="section-head"><h2 id="specs-title">Specifications</h2></div>
          <div className="panel specs">
            {specsWithLength.map((g, i) => (
              <details key={g.group} open={i === 0}>
                <summary>{g.group}</summary>
                <dl className="facts">
                  {g.rows.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}
                </dl>
              </details>
            ))}
            <p className="specs-note">Specs from the dealer’s listing and NHTSA. Confirm details with the dealer.</p>
          </div>
        </section>
      )}

    </main>
  );
}
