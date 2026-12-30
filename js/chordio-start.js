/* After login the app opens on the Home page (index.html). The Multi Screen opens first only when the user
   ticks "Open CHORDIO in the Multi Screen" in Settings. Loaded first in index.html. */
(function () {
  try {
    // One-time: an older version could save "start in Multi Screen" automatically. Home is the landing page.
    if (!localStorage.getItem("chordio-start-reset-v2")) { localStorage.setItem("chordio-start-reset-v2", "1"); localStorage.setItem("chordio-start-mode", "home"); }
    var p = new URLSearchParams(location.search);
    if (p.has("home") || location.hash || p.has("nostart")) { sessionStorage.setItem("chordio-home", "1"); return; } // came for the dashboard (or a #link such as #new-song)
    if (sessionStorage.getItem("chordio-home") === "1") return;                  // already chose Home during this visit
    if (localStorage.getItem("chordio-start-mode") !== "multi") return;          // Home is the default; Multi Screen only if ticked in Settings
    if (window.parent !== window) return;
    if (window.matchMedia && window.matchMedia("(max-width:820px)").matches) return;                  // phones: the Multi Screen is a desktop/tablet tool, start on Home                                        // never inside an iframe
    var id = "", sid = localStorage.getItem("currentServiceId") || "";
    try { var snap = JSON.parse(localStorage.getItem("currentServiceSnapshot") || "null"); if (snap && snap.songs && snap.songs.length) { id = snap.songs[0].id || ""; if (!sid) sid = snap.id || ""; } } catch (_) {}
    if (!id) id = localStorage.getItem("chordio-last-song-id") || "amazing-grace";
    sessionStorage.setItem("chordio-started", "1");
    location.replace("custom-song.html?id=" + encodeURIComponent(id) + (sid ? "&serviceId=" + encodeURIComponent(sid) : "") + "&multiScreenStart=1");
  } catch (_) {}
})();
