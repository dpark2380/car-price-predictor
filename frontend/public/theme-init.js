// Restore the saved theme before first paint (loaded from index.html, not
// inlined, so the Content-Security-Policy can forbid inline scripts). With no
// saved choice the CSS follows prefers-color-scheme.
try {
  var t = localStorage.getItem("carintel-theme");
  if (t === "light" || t === "dark") {
    document.documentElement.dataset.theme = t;
    // The browser bar's colour: --ground in src/theme.css.
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) { m.content = t === "dark" ? "#121212" : "#f1f1ee"; });
  }
} catch (e) {}

// Fonts: a stylesheet link in the HTML would make the app's script wait for
// Google's server, so load it on the side and switch it on when it arrives.
var f = document.createElement("link");
f.rel = "stylesheet";
f.media = "print";
f.onload = function () { f.media = "all"; };
f.href = "https://fonts.googleapis.com/css2?family=Red+Hat+Display:wght@500;600&family=Red+Hat+Mono&family=Red+Hat+Text:wght@400;500;600&display=swap";
document.head.appendChild(f);

// Start this page's first requests while the app's code is still downloading;
// its own fetch() calls then pick up these responses. Keep the list in step
// with what the page fetches (useOnce in car-intel-dashboard.jsx).
if (location.hostname === "cars.danielpark.fyi") {
  var p = location.pathname;
  var market = /^\/(market$|market\/|car\/)/.test(p);
  var home = !market && !/^\/(price-check$|listings$|listings\/)/.test(p);
  ["stats"].concat(
    home ? ["deals?limit=100", "model-card"] : [],
    p === "/market/method" ? ["model-card"] : [],
    market || /^\/listings\/./.test(p) ? [] : ["facets"]
  ).forEach(function (path) {
    var l = document.createElement("link");
    l.rel = "preload";
    l.as = "fetch";
    l.crossOrigin = "anonymous";
    l.href = "https://cars-api.danielpark.fyi/api/" + path;
    document.head.appendChild(l);
  });
}
