/* Idle screen with a moving logo while a page is loading. Include first in <head>. */
(function () {
  "use strict";
  if (window.parent !== window) return; // not inside embedded frames (song editor)
  var el = document.createElement("div");
  el.id = "chordioLoader";
  el.setAttribute("role", "status");
  el.setAttribute("aria-label", "Loading");
  el.innerHTML = "<style>" +
    "#chordioLoader{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:#0b1220;transition:opacity .35s}" +
    "#chordioLoader img{width:120px;height:auto;animation:clFloat 1.6s ease-in-out infinite}" +
    "#chordioLoader i{width:80px;height:10px;border-radius:50%;background:rgba(0,0,0,.55);animation:clShadow 1.6s ease-in-out infinite}" +
    "#chordioLoader b{font:700 13px/1 Inter,'Segoe UI',Arial,sans-serif;letter-spacing:.3em;color:#cbd5e1}" +
    "#chordioLoader.out{opacity:0;pointer-events:none}" +
    "@keyframes clFloat{0%,100%{transform:translateY(0) rotate(-6deg)}50%{transform:translateY(-22px) rotate(6deg)}}" +
    "@keyframes clShadow{0%,100%{transform:scaleX(1);opacity:.9}50%{transform:scaleX(.6);opacity:.4}}" +
    "@media (prefers-reduced-motion:reduce){#chordioLoader img,#chordioLoader i{animation:none}}" +
    "@media print{#chordioLoader{display:none!important}}" +
    "</style><img src=\"images/chordio-topbar.png\" alt=\"\"><i></i><b>CHORDIO</b>";
  document.documentElement.appendChild(el);
  var start = Date.now(), done = false;
  function hide() {
    if (done) return; done = true;
    setTimeout(function () { el.classList.add("out"); setTimeout(function () { el.remove(); }, 400); }, Math.max(0, 600 - (Date.now() - start)));
  }
  window.addEventListener("load", hide);
  window.addEventListener("pageshow", function (e) { if (e.persisted) hide(); });
  setTimeout(hide, 8000); // never block the app on a slow connection
})();
