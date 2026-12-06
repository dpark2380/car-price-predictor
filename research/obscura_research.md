# Obscura (h4ckf0r0day/obscura): what it is and whether car-intel can use it

Run date 2026-11-24. Question: what is the open-source project at https://github.com/h4ckf0r0day/obscura, and could it fill any of car-intel's data gaps (hp and 0-60 specs, per-VIN price history, US-wide price ranges for thin cohorts, factory options) within the free-tier limits. I read the repository's README, `docs/`, `SECURITY.md`, `AGENTS.md`, release metadata, workflow file names, issue titles and commit log through `gh` and raw.githubusercontent.com. I did not install, download, build or run obscura, made no MarketCheck call, and did not read `.env`. The only other fetches were public `robots.txt` files. I read this repo's `README.md`-level context from `PRODUCT.md`, `scripts/specs_search_backfill.py`, `scraper/dealer_sites.py`, `research/marketcheck_mcp_research.md`, `research/specs_search_research.md` and `research/cloudflare_access_research.md`. "Verified" below means I read it in the repository; "inferred" means my own judgement.

## Answer first

1. **Obscura is a headless web browser, not a data source.** It is a Rust program that loads web pages, runs their JavaScript in an embedded V8 engine, and lets a script or an AI agent read or click through the result. It stands in for headless Chrome. It supplies no automotive data of its own. Whatever it fetches must come from a site the owner is allowed to read.
2. **It is a poor fit for car-intel today.** Every gap on the list needs a data source that does not exist yet, and the sources that have the data (listing sites, history sites, review sites) either forbid automated access or block it. Where an allowed source exists (EPA files, Wikipedia, NHTSA), it is plain HTTP and needs no browser at all.
3. **The only idea I would keep is narrow:** use obscura as the page-fetching step of `scripts/specs_search_backfill.py` for manufacturer spec pages that need JavaScript to show a number, run without `--stealth`, with `--obey-robots`. Value is low and unmeasured, and I would not start there before the EPA-file route in `research/specs_search_research.md`.
4. **Not recommended:** using it to scrape listing or history sites (CarGurus, Cars.com, Carfax, Autotrader), to get past the Cloudflare blocks already recorded in `research/cloudflare_access_research.md`, or to run on the production Mac mini.
5. **Trust is mixed.** Apache-2.0, very active, 105 contributors, but young (7 months), pre-1.0, 277 open issues, unsigned binaries, and a stealth mode that exists to avoid bot detection.

## 1. What it is (verified)

| Item | Fact | Source |
|---|---|---|
| Purpose | "a headless browser engine written in Rust, built for web scraping and AI agent automation. It runs real JavaScript via V8, supports the Chrome DevTools Protocol, and acts as a drop-in replacement for headless Chrome with Puppeteer and Playwright" | [README](https://raw.githubusercontent.com/h4ckf0r0day/obscura/main/README.md) |
| Language | Rust (GitHub primary language); V8 through `deno_core` | [AGENTS.md](https://raw.githubusercontent.com/h4ckf0r0day/obscura/main/AGENTS.md), `gh repo view` |
| Install | Prebuilt tarballs per OS and architecture from the Releases page (includes macOS Apple Silicon and Intel), Docker image `h4ckf0r0day/obscura`, or build from source with `cargo build --release -p obscura-cli --bins --features render`. First source build is about 5 minutes because V8 compiles from source | README "Install" |
| Variants | Four archive suffixes: none (rendering, no stealth), `-stealth`, `-no-render`, `-no-render-stealth` | README "Install" |
| Dependencies at run time | "No Chrome, no Node.js, no dependencies" | README "Install" |
| CLI | `obscura fetch <URL>` (one page), `obscura scrape <URLS...>` (parallel workers), `obscura serve` (Chrome DevTools Protocol server on port 9222 for Puppeteer or Playwright), `obscura mcp` (Model Context Protocol server, stdio or HTTP) | [CLI-reference.md](https://raw.githubusercontent.com/h4ckf0r0day/obscura/main/docs/CLI-reference.md) |
| Output formats | `fetch --dump` accepts `html`, `text`, `markdown`, `links`, `assets`, `original`, `cookies`; `--eval` runs a JavaScript expression and prints JSON; `-s` writes a PNG screenshot | CLI-reference.md; [Extract-data.md](https://raw.githubusercontent.com/h4ckf0r0day/obscura/main/docs/Extract-data.md) |
| MCP tools | `browser_navigate`, `browser_snapshot`, `browser_markdown`, `browser_extract`, `browser_click`, `browser_fill`, `browser_evaluate`, `browser_get_cookies` and others | [Use-the-MCP-server.md](https://raw.githubusercontent.com/h4ckf0r0day/obscura/main/docs/Use-the-MCP-server.md) |
| Library | A Rust library guide exists; there is no Python package that I found | `docs/Use-as-a-Rust-library.md` (listed, not read) |
| Robots.txt | `--obey-robots` ("Respect robots.txt"), default off, applies to `fetch` and `scrape` | CLI-reference.md |
| Safety defaults | Fetches to loopback, private (RFC 1918), link-local and cloud-metadata addresses are blocked unless `--allow-private-network`; CDP and MCP HTTP servers bind 127.0.0.1 and refuse a non-loopback bind without a 32-byte token | [Environment-variables.md](https://raw.githubusercontent.com/h4ckf0r0day/obscura/main/docs/Environment-variables.md), CLI-reference.md |

Usage examples quoted from the README:

```bash
obscura fetch https://example.com --eval "document.title"
obscura fetch https://news.ycombinator.com --dump markdown --quiet
obscura scrape url1 url2 url3 --concurrency 25 --eval "document.querySelector('h1').textContent" --format json
obscura serve --port 9222
obscura mcp
```

Claims in the README comparison table (30 MB memory against 200+ MB for Chrome, 85 ms page load) are the project's own and are measured in a separate repo, https://github.com/h4ckf0r0day/obscura-benchmark. I did not check them. The README also says a Cloudflare engineering post cites obscura as the inspiration for Cloudflare's Kitesurf prototype; that is a link to a third-party post (https://blog.cloudflare.com/kitesurf/) which I did not read, so treat it as unverified.

### Stealth mode (verified)

`--stealth` is a global flag. The README lists "Per-session fingerprint randomization (GPU, screen, canvas, audio, battery)", `navigator.webdriver = false`, `event.isTrusted = true` for dispatched events, native-function masking, and a blocklist of 3,520 tracker domains. [Configure-stealth-and-proxies.md](https://raw.githubusercontent.com/h4ckf0r0day/obscura/main/docs/Configure-stealth-and-proxies.md) adds browser-matching TLS fingerprints, says it handles "basic bot detection that checks TLS fingerprint or User-Agent", and says it does not handle Cloudflare interactive challenges, Datadome or Akamai active challenges, CAPTCHAs or IP rate limiting ("use proxies"). The default browser identity is a Windows Chrome profile with a Berlin timezone, even on a Mac. The README's sponsor section promotes a residential-proxy vendor with discount codes, and the project plans a hosted "Obscura Cloud" with residential proxies. This is a detection-evasion design. It is a risk to call out for car-intel, not a feature to use.

## 2. Maturity and trust

| Item | Fact | Source |
|---|---|---|
| Licence | Apache-2.0 | `gh repo view` (licenseInfo) |
| Age | Created 2026-04-13; first release v0.1.0 the same day | `gh repo view`, `gh release list` |
| Release cadence | 20 releases in 7 months; latest v0.2.7 on 2026-11-13; roughly every two weeks. Still 0.x | `gh release list` |
| Activity | 1,836 commits on `main`; last push 2026-11-23; v0.2.7 notes say "87 commits since v0.2.6" | GitHub API (commits pagination), release notes |
| Contributors | 105 listed by the contributors API; the release author and the merger of the most recent pull requests is one account, `SGavrl` | `gh api .../contributors`, commit log |
| Popularity | About 37,000 stars, 2,954 forks | `gh repo view` |
| Open issues | 277 (this count includes pull requests) | `gh api repos/h4ckf0r0day/obscura` |
| Issue content | Recent open issues are mostly gaps in browser compatibility: accessibility tree, shadow DOM clicks, `networkidle2` never completing, `EventSource` not connecting, a process abort from stack overflow on an ordinary page (#1644), text measurement that "fabricates widths" (#1650) | `gh issue list` |
| Binaries | Built by the project's own GitHub Actions `release.yml`, uploaded under the release author's account; each asset shows a sha256 digest in the API. I found no signing, notarisation or build-attestation step in the workflow (my grep for "attest", "sign" and "notar" found none) | `gh release view v0.2.7`, [release.yml](https://github.com/h4ckf0r0day/obscura/blob/main/.github/workflows/release.yml) |
| Commercial side | A hosted "Obscura Cloud" is being built; README says "The open-source engine stays Apache-2.0, fully featured. No feature gating, ever." | README |
| Security policy | `SECURITY.md` says obscura "runs real, untrusted JavaScript from arbitrary web pages through V8" in process, that its hardening is "not a substitute for operating system isolation", and advises running it "under OS-level isolation (a container or VM) with a restricted network, the same way you would run headless Chrome". It also says stealth behaviour is out of scope as a vulnerability class | [SECURITY.md](https://raw.githubusercontent.com/h4ckf0r0day/obscura/main/SECURITY.md) |

### What it needs access to when it runs (verified from docs, inferred for the Mac mini)

- Outbound internet to whatever sites it is pointed at. It sends page JavaScript to V8 in the same process as the rest of the tool, so a hostile page that finds a V8 flaw runs code as the user who launched it.
- Optional persistent cookie and localStorage storage under `--storage-dir`.
- `serve` and `mcp --http` open a local port with full browser control; they are loopback only by default.
- Inferred: a Mac downloaded through `curl` carries no quarantine flag, but the binary is unsigned and not notarised, so a download through a browser would trigger Gatekeeper. Neither I nor the docs tested macOS behaviour.

### What would make running it on the production Mac mini risky (inferred, grounded in the above)

- The Mac mini holds the live database, the MarketCheck key in `.env`, the nightly launchd jobs and a Cloudflare tunnel. A pre-1.0, unsigned, in-process-V8 browser fetching arbitrary pages on that host is the situation `SECURITY.md` says needs a container or VM.
- Pre-1.0 releases are fast moving; a flag or output format could change between releases.
- `AGENTS.md` for this repo says installing into `venv` or `frontend/node_modules` in dev changes production. Obscura is a standalone binary and needs neither, but the same rule applies: keep it out of `~/car-intel`.
- If it were ever tried, it should run in `~/car-intel-dev` only, as a downloaded binary whose sha256 is compared with the digest the release page shows, and never alongside the scheduler daemons.

## 3. Where it could fit, ranked by value against effort

None of these is a strong case. They are ordered best to worst.

### 3.1 Page-fetch step for spec searches (low value, low effort, conditional)

- **Touches:** `scripts/specs_search_backfill.py`. Today it asks a hosted language model with a web-search tool to find hp, torque and 0-60 and to return verbatim quotes from two different sites. Obscura would not replace the search; it could only fetch a result page that needs JavaScript so the quote check runs on rendered text (`obscura fetch URL --dump text --quiet`).
- **Fills:** the same fields the script already fills (hp, torque, 0-60) for engines vPIC leaves blank.
- **Supplements, replaces nothing.** The existing design already works through the API's own retrieval, and `research/specs_search_research.md` ranks the EPA test-car file (free, certified hp, no scraping) above anything that reads review sites.
- **Does it hold up?** Weakly. The sites that carry torque and curb weight are the ones that block bots (Edmunds, Cars.com, MotorTrend, Car and Driver, KBB block by name or by Cloudflare, per `specs_search_research.md`). A real browser engine does not change that, and the stealth mode is what people use to try. Manufacturer sites are the legitimate case; the GM media site returned 403 to that note's fetch, and today `https://www.gmc.com/robots.txt` and its terms page returned 403 (Akamai "Access Denied") to my plain `curl`. The earlier note recorded that gmc.com's `robots.txt` allows `/`; I could not re-confirm it today. A site that blocks plain `curl` but allows a JavaScript browser is a site whose terms I would read before proceeding.
- **Better first:** the EPA file for hp and the NHTSA vPIC fields already in use, neither of which needs a browser.

### 3.2 Checking dealer pages for factory options or window stickers (low value, medium effort, mostly blocked)

- **Touches:** a new script; the `vdp_url` field already stored by `scraper/data_ingest.py` (`raw.get("vdp_url")`) gives a dealer page per car. `scraper/dealer_sites.py` already checks which dealer sites are reachable.
- **Would fill:** factory options and packages, where a dealer page lists them.
- **Does it hold up?** Mostly not. `research/cloudflare_access_research.md` (2026-11-08) already found that 93 listings sit on Cloudflare-blocked dealer sites and that getting past the block would add almost nothing. Dealer pages vary in layout across hundreds of sites, so extraction would need a model call per page. Terms differ per dealer and cannot be checked in one pass; each dealer site would need its own review. Using stealth against a dealer site that deliberately blocks bots would be the kind of use the Cloudflare note already weighs and does not recommend.
- **Alternative:** MarketCheck's own NeoVIN options-packages endpoint returns package codes and prices per VIN (`marketcheck_mcp_research.md` section 3), at the cost of calls from a 50-call monthly spare budget.

### 3.3 Per-VIN price history from public listing sites (does not hold up)

- **Idea:** use a browser to read price-history charts on listing sites to fill the gap left by the one-lookup-a-day MarketCheck limit.
- **Why not:** the sites that show history for a VIN are consumer listing and history sites. From today's `robots.txt` fetches: Carfax disallows `/VehicleHistory/`, `/*VIN=` and `/*vin=` for all crawlers (https://www.carfax.com/robots.txt); Autotrader disallows `/research/` and `/cars-for-sale/cbh/history/` (https://www.autotrader.com/robots.txt); `cargurus.com` and `cars.com` returned a Cloudflare "Attention Required" block to my plain fetch, and `specs_search_research.md` recorded the same for Cars.com. The `--obey-robots` flag would stop obscura from fetching the disallowed Carfax and Autotrader paths. Using stealth to get around a block would breach the intent of those sites. I did not read their terms pages, so I cannot say which clauses apply; the robots rules and the blocks are enough to rule this out.
- **Also:** `PRODUCT.md` says the owner shows the site to recruiters. A scraper that evades bot detection on named commercial sites is a poor thing to have in the repository history.

### 3.4 US-wide price ranges for thin cohorts (does not hold up)

- **Idea:** read national prices from a listing site to widen thin cohorts.
- **Why not:** the same sites as 3.3, same robots and blocking results. The recorded fix inside the API budget is MarketCheck statistics calls with `rows=0` (`marketcheck_mcp_research.md` section 2, about 35 calls a month), and the repo already uses US-wide prices for thin cohorts (commit 8f5717b). Scraping would also add rows that cannot be traced to a licensed source, which cuts against the "check any figure against its source" goal in `PRODUCT.md`.

### 3.5 Browsing through `obscura mcp` for research (not relevant to the data gaps)

- The existing research tools can already fetch pages. Obscura's MCP server would add a second browser tool with a different identity (a Windows Chrome profile by default). I see no car-intel task that needs it.

### 3.6 Screenshot or end-to-end testing in place of Playwright (does not hold up)

- `frontend/e2e/app.spec.js` uses Playwright against real Chrome. Obscura says it supports Playwright and Puppeteer over CDP, but its rendering is "an evolving independent engine" whose "long-tail CSS, some Web APIs, media playback, compositor effects, and platform font rasterization may differ from Chromium" (README "Rendering"). Tests for a site shown to recruiters should run in the browsers recruiters use. Not a good swap.

## 4. Limits and risks

- **Terms of use and robots.txt.** Obscura does not check any of them by default; `--obey-robots` is off unless set. Any specific site must be checked first. The sites I looked at today are summarised in section 3.3. `en.wikipedia.org/robots.txt` disallows `/w/` and `/api/` for the generic agent (https://en.wikipedia.org/robots.txt), but article pages under `/wiki/` are fine for a polite fetch. Wikipedia text is CC BY-SA 4.0 (credit and share-alike, per `specs_search_research.md`). Wikipedia pages are static HTML and need no browser, so obscura adds nothing there.
- **Detection evasion.** Stealth, the Windows Chrome identity, residential-proxy sponsorship and the `--dump cookies` help text ("Useful for capturing session tokens set by anti-bot challenges") are all aimed at getting past bot controls. Any use against a site that prohibits automated access breaches that site's rules and is the risk named in the task. Do not combine stealth with a proxy to dodge a block that a site has put in place on purpose.
- **MarketCheck.** Its terms (recorded in `research/marketcheck_mcp_research.md`) bar caching beyond one request and model training on its data without agreement. Replacing MarketCheck rows with scraped rows from other commercial sites would replace one terms question with several, so it solves nothing there.
- **Maintenance.** A pre-1.0 tool with 277 open issues and a two-week release cycle, run by one nightly job, adds an upgrade chore for a gain that is not measured.
- **Reproducibility.** `PRODUCT.md` wants every figure traceable. A browser that runs page scripts can return different content per visit; the specs script's verbatim-quote rule would need the fetched text saved with each answer.

## 5. Minimal first experiment (not yet run)

Purpose: find out whether obscura renders one manufacturer spec page that plain `curl` cannot read, before spending any effort on 3.1. Only worth doing if the owner decides to go ahead. Do it in `~/car-intel-dev` only, on a manufacturer page whose terms the owner has read. Nothing below has been run.

```bash
# 1. Pick the right archive: the Mac mini is macOS; check arch with `uname -m` (arm64 -> aarch64).
mkdir -p ~/car-intel-dev/tmp_obscura && cd ~/car-intel-dev/tmp_obscura   # do not commit this folder
curl -LO https://github.com/h4ckf0r0day/obscura/releases/download/v0.2.7/obscura-aarch64-macos.tar.gz

# 2. Compare with the digest shown on the release page for that asset (github.com/h4ckf0r0day/obscura/releases/tag/v0.2.7).
shasum -a 256 obscura-aarch64-macos.tar.gz
#   Expected (from the API today): fc7e73f23058f18d6d5be983d83b24ba374d12167677657a307a9476c0f5a7c1

# 3. Unpack and run the project's own smoke test (public example page).
tar xzf obscura-aarch64-macos.tar.gz
./obscura fetch https://example.com --eval "document.title" --quiet
#   Expected: "Example Domain"

# 4. Check what the page's robots.txt allows, then fetch ONE spec page with robots honoured and no stealth.
./obscura --obey-robots fetch "<spec page URL the owner has cleared>" --dump markdown --quiet --timeout 30 -o page.md
#   Expected if it works: page.md holds the rendered text including the hp line.
#   Expected if the site blocks it: an error or an Access Denied page. If so, stop; do not add --stealth.
grep -n -i "horsepower\|hp" page.md | head
```

Decision rule: continue only if step 4 returns the number on a site whose terms allow it, and only if a plain `curl` of the same page does not. If `curl` already returns it, obscura is not needed. Also run the binary with network access limited, or inside a container as `SECURITY.md` advises, if the owner wants to go beyond a single trial fetch.

## 6. Could not verify

- Whether the macOS release binaries run on this Mac mini (Gatekeeper, quarantine, glibc-style requirements): not tested, by instruction.
- The 105-contributor figure counts accounts with any commit; I did not measure how much of the code one account wrote (the last several merges were by one account, `SGavrl`).
- The README's performance numbers and the Cloudflare Kitesurf claim.
- Terms of use for CarGurus, Cars.com, Carfax, Autotrader, GMC and any dealer site: I read only robots files (and CarGurus, Cars.com and GMC returned blocks to my plain fetch), not terms pages.
- Whether gmc.com's `robots.txt` still allows `/`: the earlier research note says so, my fetch today returned 403.
- Whether any manufacturer page needs JavaScript to show hp: not tested.
- Details of the obscura Rust library guide and the other docs I did not open (`Run-in-production-at-scale.md`, `Persist-cookies-and-storage.md`, `Architecture-overview.md`).
