/* When the page is being opened for the Multi Screen, cover the Song Page with a loading screen
   until the Multi Screen is ready. Loaded first in custom-song.html, before anything is drawn. */
(function () {
  try {
    var p = new URLSearchParams(location.search);
    if (p.get("multiScreen") === "1") return; // projector output window
    if (p.get("multiScreenStart") !== "1" &&
        localStorage.getItem("startMultiScreenOnLoad") !== "true" &&
        localStorage.getItem("chordioMultiScreenControlOpen") !== "true") return;
  } catch (_) { return; }

  var root = document.documentElement;
  var style = document.createElement("style");
  style.textContent =
    'html.ms-boot{background:#1b1b1b!important}' +
    'html.ms-boot body{visibility:hidden!important}' +
    'html.ms-boot body *{visibility:hidden!important}' +
    'html.ms-boot::after{content:"Opening Multi Screen\\2026";position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#1b1b1b;color:#eee;font:600 18px system-ui,sans-serif;z-index:2147483647}';
  document.head.appendChild(style);
  root.classList.add("ms-boot");

  var started = Date.now();
  var timer = setInterval(function () {
    var panel = document.getElementById("multiScreenControl");
    var ready = panel && panel.classList.contains("show") && panel.classList.contains("ew");
    // Never leave the loading screen up if something fails.
    if (ready || Date.now() - started > 10000) {
      clearInterval(timer);
      root.classList.remove("ms-boot");
    }
  }, 50);
})();
