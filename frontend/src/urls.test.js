import { EMPTY, apiQuery, fromUrlParams, sortQuery, toUrl } from "./urls";

const parse = (qs, view = "results") => fromUrlParams(new URLSearchParams(qs), view);

test("fromUrlParams reads filters, sort and price-check inputs", () => {
  const u = parse("make=honda&model=civic&price_to=15000&grade=4&photo=1&reduced=yes&sort=price&dir=DESC");
  expect(u.filters).toEqual({ ...EMPTY, make: "honda", model: "civic", price_to: "15000", grade: 4, photo: "1" });
  expect(u.sortKey).toBe("price");
  expect(u.sortDir).toBe("desc");
  expect(parse("make=ford&model=f-150&year=2019&mileage=40000", "estimator").est).toEqual({ make: "ford", model: "f-150", trim: "", year: "2019", mileage: "40000" });
});

test("fromUrlParams falls back on bad or missing values, and ignores the home page's query", () => {
  const u = parse("grade=2&sort=nonsense&dir=sideways");
  expect(u.filters.grade).toBe("");
  expect(u.sortKey).toBe("featured");
  expect(u.sortDir).toBe("desc");
  expect(parse("sort=price").sortDir).toBe("asc");
  expect(parse("make=honda&grade=5", "home").filters).toEqual(EMPTY);
});

test("toUrl drops empty values and round-trips through fromUrlParams", () => {
  expect(toUrl("results", EMPTY)).toBe("/listings");
  expect(toUrl("home", {})).toBe("/");
  const filters = { ...EMPTY, make: "toyota", body: "SUV", year_from: "2018", miles_to: "50000", grade: 3, color: "red,blue", reduced: "1", drivetrain: "awd", fuel: "hybrid" };
  const url = toUrl("results", filters);
  expect(url).toBe("/listings?make=toyota&body=SUV&year_from=2018&miles_to=50000&grade=3&reduced=1&drivetrain=awd&fuel=hybrid&color=red%2Cblue");
  expect(parse(url.split("?")[1]).filters).toEqual(filters);
  const est = { make: "mazda", model: "cx-5", trim: "Touring", year: "2020", mileage: "30000" };
  expect(parse(toUrl("estimator", est).split("?")[1], "estimator").est).toEqual(est);
});

test("apiQuery maps URL names to the API's and the grade to its lowest score", () => {
  expect(apiQuery(EMPTY)).toBe("");
  expect(apiQuery({ ...EMPTY, make: "bmw", price_from: "5000", price_to: "20000", miles_to: "75000", photo: "1", grade: 4 })).toBe(
    "make=bmw&min_price=5000&max_price=20000&max_miles=75000&has_photo=1&min_score=65"
  );
  expect(apiQuery({ ...EMPTY, grade: 5 })).toBe("min_score=90");
  expect(apiQuery({ ...EMPTY, drivetrain: "4wd", fuel: "diesel" })).toBe("drivetrain=4wd&fuel=diesel");
});

test("sortQuery sends the sort and its direction, or Featured with the seed", () => {
  expect(sortQuery("price", "asc", "7")).toBe("sort=price&dir=asc");
  expect(sortQuery("found", "desc", "7")).toBe("sort=found&dir=desc");
  expect(sortQuery("featured", "desc", "7")).toBe("sort=featured&seed=7");
});
