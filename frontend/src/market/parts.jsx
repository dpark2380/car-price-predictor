import { Fragment, createContext, useContext } from "react";
import { isPlainClick } from "../components/ui";

// The shell supplies navigate(path); links stay real hrefs so middle-click and copy work.
export const NavContext = createContext((path) => { window.location.assign(path); });

export function Link({ to, children, className, ...rest }) {
  const navigate = useContext(NavContext);
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        if (!isPlainClick(e)) return;
        e.preventDefault();
        navigate(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}

export const Src = ({ children }) => <span className="src">{children}</span>;

// One per page. counts: the page totals cars, so say why it holds more than the listings pages show.
export const SourceNote = ({ counts }) => (
  <p className="note source">
    Source: our own database, filled daily from the MarketCheck API.
    {counts && " Totals here are all the cars we hold that aren't marked inactive, one per VIN, including some we haven't seen lately. The listings pages show fewer: cars seen in the last three weeks, on sale for about six months at most, from dealers whose site is up."}
  </p>
);

export function Crumbs({ items }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      {items.map((c, i) => (
        <Fragment key={i}>
          {i > 0 && " / "}
          {c.to ? <Link to={c.to}>{c.text}</Link> : <span aria-current="page">{c.text}</span>}
        </Fragment>
      ))}
    </nav>
  );
}

// [{k, v, s, cls}] as the mockup's four-up summary.
export function KeyFacts({ items }) {
  return (
    <dl className="keyfacts">
      {items.filter(Boolean).map((it) => (
        <div key={it.k}>
          <dt>{it.k}</dt>
          <dd className={`num${it.cls ? ` ${it.cls}` : ""}`}>{it.v}</dd>
          {it.s != null && <dd className="s">{it.s}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function Fig({ title, src, children, as: Title = "h3" }) {
  return (
    <div className="panel fig">
      <div className="fig-head"><Title>{title}</Title>{src && <Src>{src}</Src>}</div>
      {children}
    </div>
  );
}

export function Section({ id, title, src, children, first }) {
  return (
    <section className={`section${first ? " first" : ""}`} aria-labelledby={id}>
      <div className="section-head"><h2 id={id}>{title}</h2>{src && <Src>{src}</Src>}</div>
      {children}
    </section>
  );
}

// Uses the page's own classes so the content lands where the skeleton was. bare: the page already shows its heading.
export function Skeleton({ label = "Loading", bare }) {
  return (
    <div role="status" aria-busy="true" aria-label={label}>
      {!bare && (
        <>
          <div className="crumbs"><div className="skeleton" style={{ height: "1.5em", width: 120 }} /></div>
          <div className="view-head"><div className="page-title skeleton" style={{ height: "1.2em", width: "50%", maxWidth: 360 }} /></div>
        </>
      )}
      <div className="panel section first"><div className="skeleton" style={{ height: 14, width: "60%" }} /><div className="skeleton" style={{ height: 70, marginTop: 14 }} /></div>
      <div className="panel section"><div className="skeleton" style={{ height: 14, width: "40%" }} /><div className="skeleton" style={{ height: 220, marginTop: 14 }} /></div>
    </div>
  );
}

export function ErrorBox({ error, onRetry, notFound, back }) {
  if (error.status === 404) {
    return (
      <div className="empty" style={{ marginTop: 20 }}>
        <p>{notFound || "We have no data for this page."}</p>
        {back && <p style={{ marginTop: 8 }}><Link className="btn-link" to={back.to}>{back.text}</Link></p>}
      </div>
    );
  }
  return (
    <div className="alert" role="alert" style={{ marginTop: 20 }}>
      <p>{error.status ? `The server couldn't load this page (error ${error.status}).` : "Couldn't reach the server. Check your connection and try again."}</p>
      <p style={{ marginTop: 10 }}><button type="button" className="btn-quiet" onClick={onRetry}>Try again</button></p>
    </div>
  );
}
