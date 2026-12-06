# Ideas for showing the unused listing data (dev, 2026-11-24)

Ideas only. Nothing here has been built, and no MarketCheck call was made. Read for this: `PRODUCT.md`, `research/unused_marketcheck_data.md`, the `ListingCard` component in `frontend/src/components/ui.jsx`, the listing page in `car-intel-dashboard.jsx`, and the screenshots of the listing, model and brand pages. There is no `DESIGN.md` yet.

## What exists today

The card shows photo, grade pill, title, trim and body type, price, gap to market, market value, a price bar, and a spec line that already carries mileage, place, days listed, price cut and "Found <date>". It is full.

The listing page has a photo and a right-hand panel with grade, price, a facts list (market value, mileage, location, on sale for, last seen, dealer, address, phone), then three buttons. Below that come "Why this estimate", "Factory options" and a collapsed NHTSA "Specifications" block. The page is already long, and the NHTSA block already holds engine, transmission and dimensions for every car, so dealer-supplied drivetrain and size facts would partly repeat it.

The model page is a stat strip plus chart cards with an "own DB" badge and a "Show as table" disclosure under each. New Market charts should follow that pattern.

## Ranked ideas

Ranking is value to a viewer divided by build effort, best first.

### 1. Drivetrain, fuel and size as filters, plus one line of facts on the listing page

- **Where.** Filters panel, after "Body type": a "Drivetrain" select (AWD or 4WD, FWD, RWD) and a "Fuel" select (Gas, Hybrid, Electric, Diesel). On the listing page, one line directly under the trim line in the right panel.
- **Fields.** drivetrain, fuel_type, powertrain_type, engine_size, cylinders, doors, seats.
- **What the viewer sees.** Under the title: `XL, Truck` becomes a second quiet line `4WD · 5.0L V8 · Gas · 2 doors`. Seats show only when the body type is a van or SUV, because it is rarely news elsewhere. The filters do the real work: someone in the western US mountains wants AWD, and no text on a card says that as fast as a filter. Nothing is added to the card.
- **Missing data.** The line is built from whichever parts exist and is dropped entirely when none do. The filters only count cars that have the field, and the select labels say so ("AWD, 1,204 cars"). Filtering silently hides the other half of the inventory, so the filters panel gets one quiet note: "Half of listings carry no drivetrain data and are hidden while this is set."
- **Size.** Small. Expose the columns in the deals row and `/api/car` in `api.py`, add two filter params there, a select pair and one line in `car-intel-dashboard.jsx`. No scraper change.
- **Doubt.** Only about half of active rows have the fields, so the filter is lossy. The NHTSA block can fill drivetrain for many of the rest by VIN; worth checking before building, since it would lift coverage cheaply.

### 2. Fees note under the price

- **Where.** Listing page, directly under the price in the right panel. On the card, only a small mark when fees are excluded.
- **Fields.** fees, price_includes_fees.
- **What the viewer sees.** Under `$12,995`: `Plus $499 dealer fees` when excluded, or `Includes $122 dealer fees` when included. The grade bar and "below market" figure stay on the asking price, since the model learned from asking prices, so the note must not move the grade. On the card, the price gets a plain `+ fees` suffix in the muted colour only when fees exist and are excluded.
- **Missing data.** Nothing shown. Fees are present on about half; absence means "not stated", not "zero", so no "No fees" line.
- **Size.** Small. Two columns in `data_ingest.py` and `models.py`, expose in `api.py`, one line in the JSX and one in `ListingCard`.
- **Doubt.** The field is the dealer's own and can be a documentation fee only. Word it as "dealer fees", never "out the door".

### 3. Colour: a swatch in the facts and a colour filter

- **Where.** Listing page facts list, one row "Colour" with a small swatch dot and `Gray, black interior`. Filters panel: a "Colour" select using the family field.
- **Fields.** base_ext_color (needs storing), exterior_color as fallback, base_int_color and interior_color for the interior half.
- **What the viewer sees.** `Colour  ● Gray · black interior`. The dot uses a fixed token per family, which also handles dark theme, with a border so white is visible. The filter uses the families only, because the raw text ("STELLAR BLACK METALLIC") is too messy to list.
- **Missing data.** Exterior is 92% filled, so nearly always present. If the interior is missing, show the exterior alone. If both are missing, no row.
- **Size.** Small to medium. One new column `base_ext_color` plus `base_int_color` through the ingest and model, a filter param in `api.py`, a swatch token set in `theme.css`.
- **Doubt.** The interior colour is a nice touch but the least useful part. Cut it first if the facts list grows.

### 4. Days at this dealer versus days on the market

- **Where.** Listing page, replacing the "On sale for" row. Nothing new on the card.
- **Fields.** dos_active, dom, dom_active, dom_180.
- **What the viewer sees.** A single row only when the numbers differ enough to say something:

```
On the market    201 days
At this dealer   155 days
```

  When the car was re-listed (dom well above dos_active), the second row appears and the caution colour applies to the larger figure. When they match, the row stays "On sale for 165 days" as today, one row.
- **Missing data.** These are filled on all rows in the sample, so the fallback is the current row.
- **Size.** Small. Store dos_active, expose it, change one row in the JSX.
- **Doubt.** MarketCheck's counters are not fully documented; dom exceeded dom_active in 36 of 50 sample cars, so "re-listed" would be a guess. Say "days on the market" and "days at this dealer" and draw no conclusion in text.

### 5. Certified mark and a certified premium on the model page

- **Where.** Card and listing page: a small "Certified" tag next to the grade pill. Model page: a row in a new compact "What splits the price" card (see idea 6).
- **Fields.** is_certified.
- **What the viewer sees.** A tag only. On the model page, a two-row table: median price and median mileage, certified versus not, with counts.
- **Missing data.** No tag unless true. The table only renders when both groups hold at least 30 cars; otherwise the whole row is hidden.
- **Size.** Small for the tag (one column, ingest, API, card). Medium for the premium.
- **Doubt.** Only 2 of 50 in the sample are certified, so the premium will be empty for most models, and certified cars are younger and lower mileage, so an unadjusted median gap overstates the premium. Better to show the model's residual for certified cars, and say so on the method page. If the sample holds under 4% overall, drop the premium and keep the tag.

### 6. "What splits the price" on the model page: drivetrain, fuel, colour

- **Where.** Model page, one card after "Price by model year", same card style, "own DB" badge and "Show as table".
- **Fields.** drivetrain, fuel_type, base_ext_color, certified (idea 5).
- **What the viewer sees.** A small range-dot chart like the model-year chart: one row per drivetrain with median dot and middle-half bar, count at the right. Colour mix goes below as a single stacked bar, ordered by share, with the same swatch tokens as idea 3.

```
AWD  ····|—●——|········  $31,200   212 cars
RWD  ···|—●—|··········  $27,800   164 cars
FWD  ··|—●—|···········  $24,100    97 cars
Colour  [white 31%][black 22%][gray 18%][silver 11%][other]
```

- **Missing data.** Group rows with fewer than 15 cars are dropped, and a group list with fewer than two rows hides the chart. The card states "Based on the 53% of cars with this field" in the badge, not in a sentence.
- **Size.** Medium. A new aggregate in `market.py` and `api.py`, one chart in `market/ModelView.jsx` reusing `charts.jsx`.
- **Doubt.** Drivetrain and price are confounded with trim and year; the chart is descriptive. The colour bar is the weakest, since colour has a small price effect, but it is the one chart a casual visitor enjoys. Keep it small.

### 7. Dealer type: a quiet label and a mix bar on the brand page

- **Where.** Listing page facts, on the existing "Dealer" row as a second line (`Automax Of Las Vegas`, then `Independent dealer`). Brand page: a thin stacked bar.
- **Fields.** dealer_type, dealer.website, stock_no.
- **What the viewer sees.** The label next to the dealer name. Stock number sits on the same row in the muted colour (`Stock 5421`), because it is what someone reads out on the phone. The dealer's website host replaces nothing, since the "View on the dealer's website" button already links out; skip the host text.
- **Missing data.** The type is stored for about half; show nothing when absent. Stock number only when present.
- **Size.** Small. Store stock_no, expose it with the stored dealer_type, one line in the JSX. The brand-page bar is another small aggregate.
- **Doubt.** The brand-page mix is interesting for franchise brands but the data is half empty, so the bar would carry a "share with data" qualifier. Treat it as optional.

### 8. Supply from `num_found`: a supply trend on Market

- **Where.** `/market` index above the brand table, as one chart: active supply per body type over time. A model page cannot use it, as the count is per area and body type, not per model.
- **Fields.** num_found per search area per night (already logged).
- **What the viewer sees.** A line per body type (car, SUV, truck), nightly, with a "Show as table" disclosure. It answers "is inventory growing or shrinking", a question the current price data cannot.
- **Missing data.** The chart needs two weeks of nightly counts. Until then the card is hidden, not shown empty.
- **Size.** Medium. A new endpoint reading the nightly log (or table), one chart in `market/Market.jsx`.
- **Doubt.** The areas rotate, so a day-to-day move can be the rotation, not the market. Sum across a fixed set of areas or chart per area; confirm the log's rotation before trusting a trend line.

### 9. Dealer map and metro table

- **Where.** `/market` index, below the supply chart, as a table first. A map only if it can be done with an inline SVG and no tile service.
- **Fields.** dealer.msa_code, dealer latitude and longitude, dealer.id.
- **What the viewer sees.** A table of metro areas: cars, median price, median gap to estimate, median days on market. It shows where deals concentrate, which is a result a recruiter can check. A dot map of dealers sized by listing count is attractive but needs a base map or a state outline, adds weight and uses a lot of space for one fact.
- **Missing data.** Filled on all sampled rows, so little to handle. A metro with under 30 cars is dropped from the table.
- **Size.** Medium to large. Three columns, an aggregate, a table. The map is large; skip it.
- **Doubt.** msa_code is a number; the metro names need a lookup table we do not have. That is the real cost. If no table is quick to add, group by state or by search-area zip instead.

### 10. Size against the model's class

- **Where.** Listing page, inside the collapsed "Specifications" block, under "Dimensions & Weights", as one row: `Length 232 in, 6 in longer than the median full-size truck`.
- **Fields.** overall length, width, height.
- **What the viewer sees.** One comparison row, nothing above the fold. Figures stay in a small table, and the sentence is only the comparison.
- **Missing data.** Row omitted when any dimension is missing. NHTSA often already provides these, so the dealer values are a fallback only.
- **Size.** Medium for little gain: three columns and a class median.
- **Doubt.** This duplicates the NHTSA dimensions on the page. I would not build it unless the NHTSA block proves thin.

### 11. Fuel economy as a sort

- **Where.** Sort control (listings page) and a `34 mpg` figure in the facts list only.
- **Fields.** city and highway MPG.
- **What the viewer sees.** A "Fuel economy" sort option. On the listing page, `Fuel economy  22 city / 29 hwy`, one row, in the drivetrain group of facts.
- **Missing data.** About half empty. The sort puts cars without MPG last, and the sort option is hidden when the active filter leaves fewer than 20 cars with the field.
- **Size.** Small, since the columns exist.
- **Doubt.** Half-filled sorts mislead, and EVs have no MPG, so an electric filter plus MPG sort is odd. Lowest priority.

## Fields I would leave unused

- **msrp.** It equals the asking price, so it says nothing. The factory sticker price already shown comes from the build data.
- **carfax flags.** "False" means the dealer did not mention it, not that the history is bad. Showing them would mislead.
- **seller_email.** Personal contact data, no use on a page that already links to the dealer.
- **Cached photo links, build.vehicle_type, constant fields, first_seen duplicates.** No value or known wrong.
- **in_transit.** False on every sampled row. Revisit only if it ever varies.
- **dom_180 as its own figure.** Idea 4 covers the meaning of re-listing with two numbers; a third would be noise.
- **made_in.** Nobody shops on it and NHTSA gives the plant country anyway.
- **dealer.website as text.** The button already links there.

## How the pieces fit on the listing page

The card changes by one thing only: the "Found <date>" entry leaves the spec line (it duplicates "Listed N days" for most viewers), a "Certified" tag joins the grade pill and a "+ fees" mark joins the price. Drivetrain and colour reach the card through filters, not text. On the listing page the right panel stays as it is, with three small insertions: a drivetrain line under the trim, a fees line under the price, and a colour row. The facts list loses "Last seen" (it only matters on stale cars, where the grade already shows a warning) and "Address" folds into a single line with the dealer, which now also carries the dealer type and stock number. "On sale for" becomes the market-versus-dealer pair from idea 4 only when they differ. Everything else goes behind the disclosures that already exist: MPG, doors, seats, interior colour and the dimension comparison go inside "Specifications", and nothing new gets a heading of its own. Aggregates (drivetrain, colour mix, certified, dealer mix, supply, metro) live on the Market pages where a number needs a chart, and the listing page links to them through the existing "All Ford F-150s" button. The net effect on the listing page is roughly three added lines and two removed rows, with the rest on filters and Market.
