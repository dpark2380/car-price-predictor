// Market pages: which failure shows what, the retry after a rate limit, and the order of the Method page.
const { test, expect } = require("@playwright/test");
const { mockApi } = require("./fixtures");

const API = "http://localhost:5001/api";
const PAGES = [
  ["/market/method", `${API}/model-card`, "The model card isn't published yet.", "How the estimate works"],
  ["/market/Toyota/Camry", `${API}/market/model/Toyota/Camry`, "We have no listings for Toyota Camry.", "Toyota Camry"],
];

test.beforeEach(async ({ page }) => { await mockApi(page); });

for (const [path, api, missing, heading] of PAGES) {
  test(`${path}: a 500 offers Try again, which loads the page`, async ({ page }) => {
    await page.route(api, (r) => r.fulfill({ status: 500, json: { error: "boom" } }));
    await page.goto(path);
    await expect(page.getByRole("alert")).toContainText("error 500");
    await expect(page.getByText(missing)).toHaveCount(0);
    await page.unroute(api);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
  });

  test(`${path}: a 404 says the data is missing`, async ({ page }) => {
    await page.route(api, (r) => r.fulfill({ status: 404, json: { error: "none" } }));
    await page.goto(path);
    await expect(page.getByText(missing)).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  });
}

for (const [name, fail] of [
  ["a 429", (r) => r.fulfill({ status: 429, headers: { "Retry-After": "1", "Access-Control-Expose-Headers": "Retry-After" }, json: {} })],
  ["a network failure", (r) => r.abort()],
]) {
  test(`${name} is retried once without showing an error`, async ({ page }) => {
    let first; // the dev server's StrictMode asks twice at once, so fail by time, not by count
    await page.route(`${API}/market/makes`, (r) => (Date.now() - (first ??= Date.now()) < 500 ? fail(r) : r.fallback()));
    await page.goto("/market");
    await expect(page.getByRole("link", { name: "Toyota" })).toBeVisible();
  });
}

test("the audit result comes first on the Method page", async ({ page }) => {
  await page.goto("/market/method");
  await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText("Latest audit");
  await expect(page.locator(".audit .lead")).toHaveText("7.7%");
});

test("tapping the model scatter shows a car's price", async ({ page, hasTouch }) => {
  await page.goto("/market/Toyota/Camry");
  const plot = page.getByRole("img", { name: /^Scatter plot/ });
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.locator(".dot").nth(20).boundingBox();
  const at = [box.x + box.width / 2, box.y + box.height / 2];
  if (hasTouch) await page.touchscreen.tap(...at);
  else await page.mouse.click(...at);
  await expect(page.locator(".tip")).toContainText("$21,000");
});
