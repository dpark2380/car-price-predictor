import { useState } from "react";
import { carName } from "../market/format";
import { fmt$, fmtN } from "../utils/format";
import { listingPath } from "../urls";
import { CardSkeleton, DealPill, Photo, PriceBar, isPlainClick, vsMarket } from "./ui";

const Chevron = ({ d }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d={d} /></svg>
);

// The home page's top deals as a tilted stack. Next, a click on the front card or →
// sends the front card to the back; only the front card is in the tab order.
export function Deck({ deals, onOpen, label }) {
  const [at, setAt] = useState(0);
  const [toss, setToss] = useState(null); // the card mid-toss, animated by CSS
  const n = deals.length;
  if (!n) return <div className="deck"><div className="dcard" data-pos="0"><CardSkeleton /></div></div>;
  const go = (d) => {
    if (d > 0) setToss(at);
    setAt((at + d + n) % n);
  };
  return (
    <>
      <div className="deck" role="region" aria-roledescription="carousel" aria-label={label} tabIndex={0}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          go(e.key === "ArrowRight" ? 1 : -1);
        }}>
        {deals.map((d, i) => {
          const pos = (i - at + n) % n;
          const name = `${d.year} ${carName(d.make, d.model)}`;
          const vm = vsMarket(d.savings);
          const place = [d.location_city, d.location_state].filter(Boolean).join(", ");
          return (
            <article key={d.listing_id} className={toss === i ? "dcard toss" : "dcard"} data-pos={Math.min(pos, 4)}
              inert={pos !== 0} aria-hidden={pos !== 0 || undefined} onAnimationEnd={() => setToss(null)}
              onClick={(e) => { if (!e.target.closest("a")) go(1); }}>
              <div className="dphoto">
                <Photo src={d.photo_url} alt={name} />
                <DealPill score={d.deal_score} />
              </div>
              <div className="dbody">
                <h3 className="dname">
                  <a href={listingPath(d.listing_id)} onClick={(e) => { if (!isPlainClick(e)) return; e.preventDefault(); onOpen(d); }}>{name}</a>
                </h3>
                <div className="dsub">{[d.trim, `${fmtN(d.mileage)} mi`, place].filter(Boolean).join(" · ")}</div>
                <div className="dprice num"><strong>{fmt$(d.price)}</strong><span className={vm.cls}>{vm.text}</span></div>
                <div className="dmv num">Market value {fmt$(d.predicted_price)}{d.reduced && ` · Reduced ${fmt$(d.reduced.amount)}`}</div>
                <PriceBar score={d.deal_score} />
              </div>
            </article>
          );
        })}
      </div>
      <div className="deck-ctl">
        <button type="button" className="icon-btn" aria-label="Previous car" onClick={() => go(-1)}><Chevron d="m15 18-6-6 6-6" /></button>
        <span className="num" aria-live="polite">{at + 1} of {n}</span>
        <button type="button" className="icon-btn" aria-label="Next car" onClick={() => go(1)}><Chevron d="m9 18 6-6-6-6" /></button>
      </div>
    </>
  );
}
