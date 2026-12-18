// Restore the saved theme before first paint (loaded from index.html, not
// inlined, so the Content-Security-Policy can forbid inline scripts). With no
// saved choice the CSS follows prefers-color-scheme.
try {
  var t = localStorage.getItem("carintel-theme");
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
} catch (e) {}

// Fonts: a stylesheet link in the HTML would make the app's script wait for
// Google's server, so load it on the side and switch it on when it arrives.
var f = document.createElement("link");
f.rel = "stylesheet";
f.media = "print";
f.onload = function () { f.media = "all"; };
f.href = "https://fonts.googleapis.com/css2?family=Red+Hat+Display:wght@500;600&family=Red+Hat+Mono&family=Red+Hat+Text:wght@400;500;600&display=swap";
document.head.appendChild(f);

// Start the requests every page makes while the app's code is still
// downloading; its own fetch() calls then pick up these responses.
if (location.hostname === "cars.danielpark.fyi") {
  ["deals?limit=100", "stats", "model-card", "facets"].forEach(function (path) {
    var l = document.createElement("link");
    l.rel = "preload";
    l.as = "fetch";
    l.crossOrigin = "anonymous";
    l.href = "https://cars-api.danielpark.fyi/api/" + path;
    document.head.appendChild(l);
  });
}
