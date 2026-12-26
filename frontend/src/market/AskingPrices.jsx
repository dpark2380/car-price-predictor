import { DotStrip, TableDisclosure } from "./charts";
import { carName, num, plural, usd } from "./format";

export const hasAskingPrices = ({ cohort }) => cohort?.n >= 5 && cohort.prices?.length >= 5;

// Asking prices of the same make, model and year with this car marked. car: the /api/car/<vin> payload.
export function AskingPrices({ car }) {
  if (!hasAskingPrices(car)) return null;
  const { cohort } = car;
  const { prices, n: nCoh } = cohort;
  const name = `${car.year} ${carName(car.make, car.model)}`;
  const err = car.typical_error_pct;
  const estimate = car.deal_score != null ? car.predicted_price : null;
  return (
    <>
      <ul className="legend top">
        <li><i className="dotk" />One of {num(nCoh)} cars we hold</li>
        {estimate != null && err != null && <li><i className="bandk" />Model estimate ±{err.toFixed(1)}%</li>}
        <li><i className="iqrk" />Middle half</li>
      </ul>
      <DotStrip
        prices={prices} median={cohort.p50} p25={cohort.p25} p75={cohort.p75} mine={car.price}
        band={estimate != null && err != null ? [estimate * (1 - err / 100), estimate * (1 + err / 100)] : null}
        label={`Dot plot of asking prices for ${num(nCoh)} ${plural(name)} we hold. Median ${usd(cohort.p50)}, middle half ${usd(cohort.p25)} to ${usd(cohort.p75)}. This car is at ${usd(car.price)}.`}
      />
      <TableDisclosure
        head={[{ text: "Figure" }, { text: "Asking price" }]}
        rows={[
          { cells: ["Cars we hold, this one included", num(nCoh)] },
          { cells: ["Lowest", usd(prices[0])] },
          { cells: ["Middle half, low", usd(cohort.p25)] },
          { cells: ["Median asking price", usd(cohort.p50)] },
          { cells: ["Middle half, high", usd(cohort.p75)] },
          { cells: ["Highest", usd(prices[prices.length - 1])] },
          { cells: ["This car", usd(car.price)] },
        ]}
      />
    </>
  );
}
