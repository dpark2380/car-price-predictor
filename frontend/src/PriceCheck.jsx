import { useEffect, useState } from "react";
import { Select } from "./components/Select";
import { getJson } from "./market/api";
import { fmt$, fmtN, keep } from "./utils/format";
import { carName } from "./market/format";

const EXAMPLE = { make: "toyota", model: "camry", trim: "", year: "2020", mileage: "60000" };

// The price check form and its estimate. est holds the form's inputs; setEst merges a change into them.
export default function PriceCheck({ est, setEst, estResult, setEstResult, estLoading, estError, runEstimate, makeOptions, modelOptions, trimOptions, label, showListings, pathLink }) {
  const maxYearInput = new Date().getFullYear() + 1;
  const u = estResult?.used || {};
  const stale = estResult && (u.year !== est.year || u.mileage !== est.mileage || u.trim !== est.trim);
  // How many listings are this make, model and year: the count the See listings button opens.
  const [matches, setMatches] = useState(0);
  const matchQuery = estResult ? new URLSearchParams({ make: u.make, model: u.model, min_year: u.year, max_year: u.year }).toString() : "";
  useEffect(() => {
    setMatches(0);
    if (!matchQuery) return undefined;
    const ctl = new AbortController();
    getJson(`/deals/count?${matchQuery}`, ctl.signal)
      .then((d) => setMatches(d.count))
      .catch(() => {});
    return () => ctl.abort();
  }, [matchQuery]);
  const carTitle = `${u.year} ${carName(label(u.make), label(u.model))}`;
  return (
    <main className="wrap" id="main" tabIndex={-1}>
      <h1 id="pc-title" className="page-title">Check a used car's price</h1>
      <div className="pc-layout">
        <section className="panel" aria-labelledby="pc-title">
          <form className="pc-form" onSubmit={(e) => { e.preventDefault(); runEstimate(); }}>
            <Select label="Make" value={est.make} onChange={(v) => { setEst({ make: v, model: "", trim: "" }); setEstResult(null); }}>
              <option value="">Choose a make</option>
              {keep(makeOptions, est.make).map((m) => <option key={m} value={m}>{label(m)}</option>)}
            </Select>
            <Select label="Model" value={est.model} onChange={(v) => { setEst({ model: v, trim: "" }); setEstResult(null); }} disabled={!est.make}>
              <option value="">Choose a model</option>
              {keep(modelOptions, est.model).map((m) => <option key={m} value={m}>{label(m)}</option>)}
            </Select>
            {keep(trimOptions, est.trim).length > 0 && (
              <Select label="Trim (optional)" value={est.trim} onChange={(v) => { setEst({ trim: v }); setEstResult(null); }}>
                <option value="">Any trim</option>
                {keep(trimOptions, est.trim).map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
            )}
            <div className="pair">
              <label className="field">
                <span>Year</span>
                <input type="number" inputMode="numeric" placeholder="e.g. 2019" min="1980" max={maxYearInput} value={est.year} onChange={(e) => setEst({ year: e.target.value })} />
              </label>
              <label className="field">
                <span>Mileage</span>
                <input type="number" inputMode="numeric" placeholder="e.g. 45000" min="0" value={est.mileage} onChange={(e) => setEst({ mileage: e.target.value })} />
              </label>
            </div>
            {estError && <div className="alert" role="alert">{estError}</div>}
            <button className="btn" type="submit" disabled={estLoading}>
              {estLoading ? "Checking…" : "Check price"}
            </button>
            <button className="btn-link" type="button" disabled={estLoading} onClick={() => { setEst(EXAMPLE); runEstimate(EXAMPLE); }}>
              Try an example: 2020 Toyota Camry, 60,000 miles
            </button>
          </form>
        </section>

        <section className="panel pc-result" aria-live="polite" aria-labelledby="pc-result-title">
          {estResult ? (
            <>
            {stale && <p className="note" style={{ margin: "0 0 10px" }}>Press Check price to update.</p>}
            <div className={stale ? "stale" : undefined}>
              <h2 id="pc-result-title" className="label">
                Typical asking price for a {carTitle}{u.trim ? ` ${u.trim}` : ""} with {fmtN(Number(u.mileage))} miles
              </h2>
              <div className="value num">{fmt$(estResult.predicted_price)}</div>
              {estResult.range_low != null && (
                <div className="range">
                  <div className="range-track">
                    <div className="range-band" />
                    <div className="range-mid" />
                  </div>
                  <div className="range-ends num">
                    <span>{fmt$(estResult.range_low)}</span>
                    <span>{fmt$(estResult.range_high)}</span>
                  </div>
                  <p className="note">About half of similar cars are listed within this range.</p>
                </div>
              )}
              {estResult.comparables > 0 && (
                <p className="note">
                  Based on {fmtN(estResult.comparables)} similar {estResult.comparables === 1 ? "car" : "cars"}.
                  {estResult.typical_error_pct != null && ` For cars like this the estimate is usually within ${estResult.typical_error_pct.toFixed(1)}%.`}{" "}
                  <a {...pathLink("/market/method")}>How accurate is this?</a>
                </p>
              )}
              <p className="note">
                {estResult.comparables != null && estResult.comparables < 3 ? "We've seen very few of this car recently, so treat this as a rough guide. " : ""}
                Condition, options and service history can move a real price either way.
              </p>
              {matches > 0 && (
                <button
                  className="btn-quiet"
                  style={{ marginTop: 18 }}
                  onClick={() => showListings({ make: u.make, model: u.model, year_from: String(u.year), year_to: String(u.year) })}
                >
                  See {fmtN(matches)} {carTitle} {matches === 1 ? "listing" : "listings"}
                </button>
              )}
            </div>
            </>
          ) : (
            <>
              <h2 id="pc-result-title" className="label">Your estimate</h2>
              <p className="note" style={{ marginTop: 8 }}>
                {estLoading ? "Checking the price…" : <>
                Enter a car to see what similar ones are listed for and the range about half of them fall in. Use it to judge an ad, or to price your own car.
              </>}
              </p>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
