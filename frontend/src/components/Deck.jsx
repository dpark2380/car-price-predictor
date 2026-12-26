import { useRef, useState } from "react";
import { carName } from "../market/format";
import { fmt$, fmtN } from "../utils/format";
import { listingPath } from "../urls";
import { DealPill, Photo, PriceBar, isPlainClick, vsMarket } from "./ui";

const Chevron = ({ d }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d={d} /></svg>
);

// The deck while it loads: the real card's boxes, so nothing moves when the cars arrive.
const Bar = ({ className, width }) => <div className={className}><span className="skeleton" style={{ display: "inline-block", width }}>&nbsp;</span></div>;
const DeckSkeleton = () => (
  <div aria-hidden="true">
    <div className="deck">
      <div className="dcard" data-pos="0" style={{ cursor: "default" }}>
        <div className="dphoto skeleton" style={{ borderRadius: 0 }} />
        <div className="dbody">
          <Bar className="dname" width="70%" />
          <Bar className="dsub" width="85%" />
          <div className="dprice"><strong className="skeleton">$00,000</strong></div>
          <Bar className="dmv" width="50%" />
          <div style={{ visibility: "hidden" }}><PriceBar score={50} /></div>
        </div>
      </div>
    </div>
    <div className="deck-ctl"><span className="icon-btn" style={{ visibility: "hidden" }} /></div>
  </div>
);

// The home page's top deals as a tilted stack. A click on the front card opens it; Next, a swipe
// or an arrow key changes the car. Only the front card is in the tab order.
export function Deck({ deals, onOpen, label }) {
  const [at, setAt] = useState(0);
  const [toss, setToss] = useState(null); // the card mid-toss, animated by CSS
  const drag = useRef(null); // the pointer's start and sideways move while it's down
  const swiped = useRef(false); // true until the click that may follow a swipe has passed
  const n = deals.length;
  if (!n) return <DeckSkeleton />;
  const go = (d) => {
    if (d > 0) setToss(at);
    setAt((at + d + n) % n);
  };
  const dragEnd = (e, cancelled) => {
    const s = drag.current;
    drag.current = null;
    e.currentTarget.style.removeProperty("--dx");
    if (!s?.on) return;
    swiped.current = true;
    setTimeout(() => { swiped.current = false; });
    if (!cancelled && Math.abs(s.dx) > 40 && n > 1) go(s.dx < 0 ? 1 : -1);
  };
  const nameOf = (d) => `${d.year} ${carName(d.make, d.model)}`;
  return (
    <>
      <div className="deck" role="region" aria-roledescription="carousel" aria-label={label} tabIndex={0}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true }); // the card with the focused link is about to turn inert
          go(e.key === "ArrowRight" ? 1 : -1);
        }}
        onPointerDown={(e) => { if (e.isPrimary && e.button === 0) drag.current = { x: e.clientX, dx: 0 }; }}
        onPointerMove={(e) => {
          const s = drag.current;
          if (!s) return;
          if (!e.buttons) { dragEnd(e, true); return; } // let go outside the deck
          s.dx = e.clientX - s.x;
          if (!s.on && Math.abs(s.dx) < 10) return;
          if (!s.on) { s.on = true; e.currentTarget.setPointerCapture(e.pointerId); }
          e.currentTarget.style.setProperty("--dx", `${s.dx}px`);
        }}
        onPointerUp={(e) => dragEnd(e)}
        onPointerCancel={(e) => dragEnd(e, true)}
        onDragStart={(e) => e.preventDefault()}
        onClickCapture={(e) => { if (swiped.current) { e.preventDefault(); e.stopPropagation(); } }}>
        {deals.map((d, i) => {
          const pos = (i - at + n) % n;
          const name = nameOf(d);
          const vm = vsMarket(d.savings, d.deal_score);
          const place = [d.location_city, d.location_state].filter(Boolean).join(", ");
          return (
            <article key={d.listing_id} className={toss === i ? "dcard toss" : "dcard"} data-pos={Math.min(pos, 4)}
              inert={pos !== 0} aria-hidden={pos !== 0 || undefined} onAnimationEnd={() => setToss(null)}>
              <div className="dphoto">
                <Photo src={d.photo_url} alt={name} main={i === 0} />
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
        <span className="num" aria-live="polite"><span className="sr-only">{nameOf(deals[at])}, </span>{at + 1} of {n}</span>
        <button type="button" className="icon-btn" aria-label="Next car" onClick={() => go(1)}><Chevron d="m9 18 6-6-6-6" /></button>
      </div>
    </>
  );
}
