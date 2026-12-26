import { useEffect } from "react";
import { marketPath, seg, useApi } from "./api";
import { MonthlyMedians, TableDisclosure } from "./charts";
import { gapWords, kusd, mon, num, plural, usd } from "./format";
import { Crumbs, ErrorBox, KeyFacts, Link, Section, Skeleton, SourceNote } from "./parts";

const MODEL_MIN = 40; // a model row needs this many cars to be worth a line
const BRAND_MIN = 10;
const SMALL_MIN = 50;

const DEALER_KINDS = [["franchise", "Franchise", "great"], ["independent", "Independent", "good"], ["not_stated", "Not stated", "nr"]];

const GAP_HEAD = "Asking price vs estimate";

export function BrandsTable({ rows }) {
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label="Brands table">
      <table>
        <thead>
          <tr>
            <th scope="col">Brand</th><th scope="col">Cars we hold</th><th scope="col">Median price</th><th scope="col">{GAP_HEAD}</th><th scope="col">Days on market</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.make}>
              <th scope="row"><Link to={marketPath(m.make)}>{m.make}</Link></th>
              <td>{num(m.n)}</td><td>{usd(m.median_price)}</td><td>{gapWords(m.median_gap_pct)}</td><td>{num(m.median_dom)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BrandIndex() {
  const { data, error, reload } = useApi("/market/makes");
  useEffect(() => { document.title = "Used car market by brand | Car Intel"; }, []);
  const rows = data?.filter((m) => m.n >= BRAND_MIN);
  return (
    <>
      <div className="view-head solo"><h1 className="page-title">Brands</h1></div>
      <SourceNote counts />
      {error ? (
        <ErrorBox error={error} onRetry={reload} />
      ) : !data ? (
        <Skeleton label="Loading brands" bare />
      ) : (
        <Section id="idx-h1" title="All brands" src={`${rows.length} of ${data.length} brands`} first>
          <div className="panel">
            {rows.length ? <BrandsTable rows={rows} /> : <p className="empty-inline">No brand has enough cars yet.</p>}
          </div>
        </Section>
      )}
    </>
  );
}

export function BrandView({ make: makeIn }) {
  const { data: d, error, reload } = useApi(`/market/make/${seg(makeIn)}`);
  useEffect(() => { document.title = d ? `${d.make} used car prices | Car Intel` : "Brand | Car Intel"; }, [d]);
  if (error) return <ErrorBox error={error} onRetry={reload} notFound={`We have no listings for ${makeIn}.`} back={{ to: "/market", text: "See all brands" }} />;
  if (!d) return <Skeleton label="Loading the brand" />;

  const { make, summary: s, dealer_types: dealerTypes } = d;
  let models = d.models.filter((m) => m.n >= MODEL_MIN);
  const big = models.length;
  if (!models.length) models = d.models.slice(0, 10);
  const top = d.models[0];
  const scaleMax = Math.max(10000, Math.ceil(Math.max(...models.map((m) => m.p75)) / 10000) * 10000);
  const monthly = d.monthly.filter((m) => m.months.filter((x) => x.n >= 5).length >= 2);

  return (
    <>
      <Crumbs items={[{ text: "All brands", to: "/market" }, { text: make }]} />
      <div className="view-head"><h1 className="page-title">{make}</h1></div>
      <section className="panel section first" aria-label="Summary">
        <KeyFacts
          items={[
            { k: "Cars we hold", v: num(s.n), s: top && s.n > 0 && d.models.length > 1 ? `${Math.round((top.n / s.n) * 100)}% are ${plural(top.model)}` : null },
            { k: "Models", v: num(s.models), s: `${big} with ${MODEL_MIN}+ cars` },
            { k: "Median asking price", v: usd(s.median_price) },
            { k: "Median days on market", v: num(s.median_dom) },
          ]}
        />
      </section>
      <SourceNote counts />

      {dealerTypes && dealerTypes.franchise + dealerTypes.independent > 0 && (
        <Section id="br-dealers" title="Dealer type">
          <div className="panel fig">
            <div className="mix" role="img" aria-label={`Dealer type: ${DEALER_KINDS.map(([k, l]) => `${num(dealerTypes[k])} ${l.toLowerCase()}`).join(", ")}.`}>
              {DEALER_KINDS.map(([k, , cls]) => (dealerTypes[k] ? <span key={k} className={cls} style={{ flex: dealerTypes[k] }} /> : null))}
            </div>
            <ul className="legend">
              {DEALER_KINDS.map(([k, l, cls]) => <li key={k}><i className={cls} />{l} <b className="num">{num(dealerTypes[k])}</b></li>)}
            </ul>
          </div>
        </Section>
      )}

      <Section id="br-h1" title="Models">
        <div className="panel">
          <div className="scroll" tabIndex={0} role="region" aria-label="Models table">
            <table>
              <thead>
                <tr>
                  <th scope="col">Model</th><th scope="col">Cars</th><th scope="col">Median price</th>
                  <th scope="col" className="rangecell hide-sm l">Middle half, $0 to {kusd(scaleMax)}</th>
                  <th scope="col">{GAP_HEAD}</th><th scope="col" className="hide-sm">Days on market</th><th scope="col" className="hide-sm">Usual error</th><th scope="col" className="hide-sm">Not rated</th>
                </tr>
              </thead>
              <tbody>
                {models.map((m) => (
                  <tr key={m.model}>
                    <th scope="row"><Link to={marketPath(make, m.model)}>{m.model}</Link></th>
                    <td>{num(m.n)}</td><td>{usd(m.p50)}</td>
                    <td className="rangecell hide-sm l">
                      <div className="rng" role="img" aria-label={`${usd(m.p25)} to ${usd(m.p75)}`}>
                        <i style={{ left: `${(m.p25 / scaleMax) * 100}%`, width: `${((m.p75 - m.p25) / scaleMax) * 100}%` }} />
                        <b style={{ left: `${(m.p50 / scaleMax) * 100}%` }} />
                      </div>
                    </td>
                    <td>{gapWords(m.median_gap_pct)}</td><td className="hide-sm">{num(m.median_dom)}</td>
                    <td className="hide-sm">{m.usual_error_pct != null ? `${m.usual_error_pct.toFixed(1)}%` : "—"}</td><td className="hide-sm">{num(m.unrated)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Section>

      {monthly.length > 0 && (
        <Section id="br-h2" title="Median price by month first seen">
          <div className="panel fig">
            <ul className="legend top" style={{ marginTop: 0 }}><li><i className="medk a" />{SMALL_MIN} or more cars</li><li><i className="medk thin" />Under {SMALL_MIN} cars</li></ul>
            <div className="four">
              {monthly.map((m) => {
                const drawn = m.months.filter((x) => x.n >= 5);
                return (
                  <figure key={m.model}>
                    <MonthlyMedians rows={m.months} minN={SMALL_MIN} title={m.model} label={`${m.model} monthly median asking price, ${mon(drawn[0])} to ${mon(drawn[drawn.length - 1])}, latest ${usd(drawn[drawn.length - 1].p50)}.`} />
                  </figure>
                );
              })}
            </div>
            <TableDisclosure
              head={[{ text: "Model" }, { text: "Month" }, { text: "Cars" }, { text: "Median" }]}
              rows={monthly.flatMap((m) => m.months.map((x) => ({ cells: [m.model, mon(x), num(x.n), usd(x.p50)] })))}
            />
          </div>
        </Section>
      )}
    </>
  );
}
