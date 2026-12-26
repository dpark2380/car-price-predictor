// The main paths through the site, on desktop and phone (see playwright.config.js).
const { test, expect } = require("@playwright/test");
const { DEALS, mockApi } = require("./fixtures");

test.beforeEach(async ({ page }) => mockApi(page));

const noSideScroll = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("home shows the top deals with photos and links to the listings", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Used cars, graded on price.");
  await expect(page.locator(".home .lead")).toContainText("Search 3 listings");
  await expect(page.locator(".deck .dcard")).toHaveCount(2); // the car without a photo is left out
  // Only the front card's title is a reachable link to its listing.
  await expect(page.locator(".deck").getByRole("link")).toHaveCount(1);
  await expect(page.locator(".deck").getByRole("link")).toHaveAttribute("href", /^\/listings\//);
  expect(await noSideScroll(page)).toBe(true);
  await page.getByRole("button", { name: "Show 3 cars" }).click();
  await expect(page).toHaveURL(/\/listings$/);
});

test("the home deck advances with the next button and the arrow keys, which keep focus", async ({ page }) => {
  await page.goto("/");
  const deck = page.getByRole("region", { name: "Great deals right now" });
  const count = page.locator(".deck-ctl [aria-live=polite]");
  await expect(count).toHaveText("2020 Honda Accord, 1 of 2");
  await page.getByRole("button", { name: "Next car" }).click();
  await expect(count).toHaveText("2019 Toyota Camry, 2 of 2");
  await deck.getByRole("link").focus();
  await page.keyboard.press("ArrowRight");
  await expect(count).toHaveText("2020 Honda Accord, 1 of 2");
  await expect(deck).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(count).toHaveText("2019 Toyota Camry, 2 of 2");
});

test("a swipe on the deck changes the car without opening it; a tap on the photo opens it", async ({ page }) => {
  await page.goto("/");
  const count = page.locator(".deck-ctl [aria-live=polite]");
  await expect(count).toContainText("1 of 2");
  await page.locator(".deck").scrollIntoViewIfNeeded();
  const swipe = async (by) => {
    const box = await page.locator(".dcard[data-pos='0'] .dphoto").boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + by, y, { steps: 5 });
    await page.mouse.up();
  };
  await swipe(-100);
  await expect(count).toContainText("2 of 2");
  await swipe(100);
  await expect(count).toContainText("1 of 2");
  await swipe(20); // too short to change the car, and still not a click
  await expect(count).toContainText("1 of 2");
  await expect(page).toHaveURL(/\/$/);
  await page.locator(".dcard[data-pos='0'] .dphoto").click({ force: true }); // the title's link covers the card
  await expect(page).toHaveURL(/\/listings\/a1$/);
  await expect(page.locator("#main")).toBeFocused();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Used cars, graded on price.");
  await expect(page.locator("#main")).toBeFocused();
});

test("the deck leaves out a car whose only photo may be a placeholder", async ({ page }) => {
  await page.route("http://localhost:5001/api/deals?limit=100", (r) => r.fulfill({ json: [{ ...DEALS[0], photo_count: 1 }, { ...DEALS[1], photo_count: null }] }));
  await page.goto("/");
  await expect(page.locator(".deck-ctl [aria-live=polite]")).toHaveText("2019 Toyota Camry, 1 of 1");
});

test("a listing loads only what it needs; going home then loads the home page's data", async ({ page }) => {
  const asked = [];
  page.on("request", (r) => r.url().includes("/api/") && asked.push(r.url().split("/api/")[1]));
  await page.goto("/listings/b2");
  await expect(page.getByRole("img", { name: /^Dot plot of asking prices/ })).toBeVisible();
  await expect(page.getByText(/^Listings updated/)).toBeVisible();
  expect(asked.filter((u) => /^(deals|model-card)/.test(u))).toEqual([]);
  await page.getByRole("link", { name: "Car Intel" }).click();
  await expect(page.locator(".deck .dcard")).toHaveCount(2);
  await expect(page.locator(".home .lead")).toContainText("7.7%");
});

test("the footer names the data source and links to the code", async ({ page }) => {
  await page.goto("/price-check");
  const footer = page.getByRole("contentinfo");
  await expect(footer).toContainText("Listings come from the MarketCheck API, updated daily.");
  await expect(footer).toContainText("Daniel Park");
  await expect(footer.getByRole("link", { name: "Code on GitHub (opens in a new tab)" })).toHaveAttribute("href", "https://github.com/dpark2380/car-price-predictor");
});

test("the price check example fills the form and runs", async ({ page }) => {
  await page.goto("/price-check");
  await page.getByRole("button", { name: /^Try an example/ }).click();
  await expect(page.locator(".pc-result .value")).toHaveText("$21,300");
  await expect(page.getByText("Based on 12 similar cars.")).toBeVisible();
  await expect(page.getByLabel("Year")).toHaveValue("2020");
  await expect(page).toHaveURL(/make=toyota&model=camry&year=2020&mileage=60000/);
});

test("a filter picked from the dropdown narrows the results and the URL", async ({ page }) => {
  await page.goto("/listings");
  await expect(page.getByRole("status")).toHaveText("3 results");
  await page.getByRole("button", { name: "Make All makes" }).click();
  await page.getByRole("option", { name: "Toyota" }).click();
  await page.getByRole("button", { name: "Show 2 cars" }).click(); // the count follows the pending filters; the list changes on Show
  await expect(page.getByRole("status")).toHaveText("2 results");
  await expect(page).toHaveURL(/make=toyota/);
  expect(await noSideScroll(page)).toBe(true);
});

test("the sort dropdown works from the keyboard", async ({ page }) => {
  await page.goto("/listings");
  const sort = page.getByRole("button", { name: /^Sort by/ });
  await sort.focus();
  await page.keyboard.press("ArrowDown"); // opens the menu
  await expect(page.getByRole("listbox", { name: "Sort by" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter"); // fourth option: Price (after Featured, Deal score, Below market)
  await expect(sort).toHaveText("Price");
  await expect(sort).toBeFocused();
  await expect(page).toHaveURL(/sort=price/);
});

test("a listing opens from its card and shows the spec sheet", async ({ page }) => {
  await page.goto("/listings");
  await page.getByRole("link", { name: "2020 Honda Accord" }).click();
  await expect(page).toHaveURL(/\/listings\/a1$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("2020 Honda Accord");
  await expect(page.getByText("$4,000 below market")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Specifications" })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
});

test("the listing gallery steps through its photos", async ({ page }) => {
  await page.goto("/listings/a1");
  await expect(page.locator(".gallery-count")).toHaveText("1 / 3");
  await page.getByRole("button", { name: "Next photo" }).click();
  await expect(page.locator(".gallery-count")).toHaveText("2 / 3");
  await page.getByRole("button", { name: "Previous photo" }).click();
  await page.getByRole("button", { name: "Previous photo" }).click(); // wraps to the last
  await expect(page.locator(".gallery-count")).toHaveText("3 / 3");
  await page.getByRole("button", { name: "Photo 1" }).click();
  await expect(page.getByRole("img", { name: /photo 1 of 3/ })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
});

test("price check shows an estimate and its range", async ({ page }) => {
  await page.goto("/price-check");
  await page.getByRole("button", { name: /^Make/ }).click();
  await page.getByRole("option", { name: "Honda" }).click();
  await page.getByRole("button", { name: /^Model/ }).click();
  await page.getByRole("option", { name: "Accord" }).click();
  await page.getByLabel("Year").fill("2020");
  await page.getByLabel("Mileage").fill("40000");
  await page.getByRole("button", { name: "Check price" }).click();
  await expect(page.locator(".pc-result .value")).toHaveText("$21,300");
  await expect(page.getByText("$19,800")).toBeVisible();
  await page.getByLabel("Year").fill("1850");
  await expect(page.getByText("Press Check price to update.")).toBeVisible();
  await expect(page.locator("#pc-result-title")).toContainText("2020 Honda Accord"); // the heading keeps the inputs the result is for
  expect(await noSideScroll(page)).toBe(true);
});

test("a home chip keeps the dropdown choices and the method link is in the nav", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Make/ }).click();
  await page.getByRole("option", { name: "Toyota" }).click();
  await page.getByRole("button", { name: "Under $15,000" }).click();
  await expect(page).toHaveURL(/make=toyota/);
  await expect(page).toHaveURL(/price_to=15000/);
  await page.goto("/market/method");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Method" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Market" })).not.toHaveAttribute("aria-current", "page");
});

test("the theme toggle switches to dark and survives a reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await page.getByRole("button", { name: "Use dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: "Use light theme" })).toBeVisible();
});

test("the listings come a page at a time, and Show more adds the next page", async ({ page }) => {
  const many = Array.from({ length: 70 }, (_, i) => ({ ...DEALS[2], listing_id: `p${i}`, year: 2000 + (i % 20), price: 10000 + i }));
  await page.route("http://localhost:5001/api/deals?**", (route) => {
    const q = new URL(route.request().url()).searchParams;
    const offset = Number(q.get("offset")) || 0;
    return route.fulfill({ json: many.slice(offset, offset + Number(q.get("limit"))) });
  });
  await page.route("http://localhost:5001/api/deals/count?**", (route) => route.fulfill({ json: { count: many.length, mpg: 0 } }));
  await page.goto("/listings?sort=price");
  await expect(page.getByRole("status")).toHaveText("70 results");
  await expect(page.locator(".card-grid .card")).toHaveCount(60);
  await page.getByRole("button", { name: "Show more cars (10 more)" }).click();
  await expect(page.locator(".card-grid .card")).toHaveCount(70);
  await expect(page.getByRole("button", { name: /^Show more cars/ })).toHaveCount(0);
});

test("Show more stops at a short page even when an older cached count promised more", async ({ page }) => {
  const many = Array.from({ length: 65 }, (_, i) => ({ ...DEALS[2], listing_id: `p${i}`, price: 10000 + i }));
  await page.route("http://localhost:5001/api/deals?**", (route) => {
    const q = new URL(route.request().url()).searchParams;
    const offset = Number(q.get("offset")) || 0;
    return route.fulfill({ json: many.slice(offset, offset + Number(q.get("limit"))) });
  });
  await page.route("http://localhost:5001/api/deals/count?**", (route) => route.fulfill({ json: { count: 80 } }));
  await page.goto("/listings?sort=price");
  await page.getByRole("button", { name: "Show more cars (20 more)" }).click();
  await expect(page.locator(".card-grid .card")).toHaveCount(65);
  await expect(page.getByRole("button", { name: /^Show more cars/ })).toHaveCount(0);
});

test("cars without a photo get a short band, and the photo filter hides them", async ({ page }) => {
  await page.goto("/listings");
  const noPhoto = page.locator(".card").filter({ hasText: "2018 Toyota Corolla" });
  await expect(noPhoto.getByText("No photo available")).toBeVisible();
  const box = await noPhoto.locator(".card-photo").boundingBox();
  expect(box.height / box.width).toBeLessThan(0.45); // 16:6, not the 16:10 photo box
  await page.getByRole("button", { name: /^More filters/ }).click();
  await page.getByLabel("Only cars with a photo").check();
  await page.getByRole("button", { name: "Show 2 cars" }).click();
  await expect(page.getByRole("status")).toHaveText("2 results");
  await expect(page).toHaveURL(/photo=1/);
});

test("More filters is closed at first; a colour filter shows as a chip and narrows the list", async ({ page }) => {
  await page.goto("/listings");
  const more = page.getByRole("button", { name: /^More filters/ });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: "Black" })).toHaveCount(0);
  await more.click();
  await page.getByRole("button", { name: "Black" }).click();
  await page.getByRole("button", { name: "Show 1 car" }).click();
  await expect(page.getByRole("status")).toHaveText("1 result");
  await expect(page.getByRole("button", { name: "Remove filter: Colour: Black" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^More filters · 1/ })).toBeVisible();
  await expect(page).toHaveURL(/color=black/);
});

test("a drivetrain filter narrows the list and the URL, and the listing shows its facts line", async ({ page }) => {
  await page.goto("/listings");
  await page.getByRole("button", { name: /^More filters/ }).click();
  await page.getByRole("button", { name: "Drivetrain Any drivetrain" }).click();
  await page.getByRole("option", { name: "AWD" }).click();
  await expect(page.getByText("Cars with no drivetrain, fuel or colour listed are hidden")).toBeVisible();
  await page.getByRole("button", { name: "Show 1 car" }).click();
  await expect(page.getByRole("status")).toHaveText("1 result");
  await expect(page).toHaveURL(/drivetrain=awd/);
  await page.getByRole("link", { name: "2020 Honda Accord" }).click();
  await expect(page.getByText("AWD · 2.0L 4-cyl · Hybrid · 4 doors", { exact: true })).toBeVisible(); // a sedan: no seats
});

test("a shared price-check link shows its car and progress while data loads", async ({ page }) => {
  // Hold the dropdown options.
  await page.route("http://localhost:5001/api/facets", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.fallback();
  });
  await page.goto("/price-check?make=honda&model=accord&year=2020&mileage=40000");
  // Before the options arrive (1.5 s), the dropdowns already show the car from the link.
  await expect(page.getByRole("button", { name: /^Make/ })).toHaveText("Honda", { timeout: 1000 });
  await expect(page.getByRole("button", { name: /^Model/ })).toHaveText("Accord", { timeout: 1000 });
  await expect(page.locator(".pc-result .value")).toHaveText("$21,300");
});

test("the Market brand index links to a brand and a model, and the nav marks Market", async ({ page }) => {
  await page.goto("/market");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Brands");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Market" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "Toyota" }).click();
  await expect(page).toHaveURL(/\/market\/Toyota$/);
  await page.getByRole("link", { name: "Camry" }).click();
  await expect(page).toHaveURL(/\/market\/Toyota\/Camry$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Toyota Camry");
  expect(await noSideScroll(page)).toBe(true);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Toyota");
});

test("a model page loads on direct visit and a chart's figures open as a table", async ({ page }) => {
  await page.goto("/market/Toyota/Camry");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Toyota Camry");
  await expect(page.getByRole("img", { name: /^Histogram of Camry/ })).toBeVisible();
  const first = page.locator("details.tbl summary").first();
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("details.tbl[open] table").first()).toBeVisible();
});

test("the car page shows its price points, and the load-full-history control reports an unavailable lookup", async ({ page }) => {
  await page.route("http://localhost:5001/api/history**", (r) => r.fulfill({ json: { available: false } }));
  await page.goto("/car/4T1B11HK5KU123456");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("2019 Toyota Camry SE");
  await expect(page.getByRole("img", { name: /^Step chart of asking price/ })).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await page.getByRole("button", { name: "Load full history" }).click();
  await expect(page.getByRole("alert")).toContainText("Full history isn't available today");
  expect(await noSideScroll(page)).toBe(true);
});

test("the method page reads the model card, and a listing links to the Market pages", async ({ page }) => {
  await page.goto("/market/method");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("How the estimate works");
  await expect(page.getByRole("heading", { name: "Grades across 100 cars we hold" })).toBeVisible();
  await page.goto("/listings/b2");
  await expect(page.getByRole("link", { name: "Price history" })).toHaveAttribute("href", "/car/4T1B11HK5KU123456");
  await expect(page.getByRole("link", { name: "All Toyota Camrys" })).toHaveAttribute("href", "/market/Toyota/Camry");
  await page.getByRole("link", { name: "How accurate is this?" }).click();
  await expect(page).toHaveURL(/\/market\/method$/);
});
