/* CHORDIO quick helpers (simple, per device):
   Home      - "Quick access": next service, recently opened songs, favourite songs.
   Song page - favourite star, auto-scroll (Space), remembers recently opened songs.
   Multi Screen - service timer. "/" jumps to song search. */
(function () {
  "use strict";
  var path = (location.pathname.split("/").pop() || "index.html").toLowerCase();
  var page = path.indexOf("custom-song") === 0 ? "song" : (path === "" || path === "index.html") ? "index" : "";
  if (!page || window.parent !== window) return;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };
  function load(k) { try { return JSON.parse(localStorage.getItem(k) || "[]") || []; } catch (_) { return []; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  var RECENT = "chordio-recent", FAV = "chordio-fav";
  function songId() { return new URLSearchParams(location.search).get("id") || ""; }
  function typing(e) { var t = e.target; return t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable); }

  /* ================= HOME ================= */
  function homeBuild() {
    var dash = $(".dashboard"); if (!dash) return;
    var box = $("#cqHome");
    if (!box) { box = document.createElement("section"); box.id = "cqHome"; box.setAttribute("aria-label", "Quick access"); dash.insertAdjacentElement("afterend", box); }
    var html = "";
    /* next service (from the Service Planner list that is already on the page) */
    var items = $$("#serviceList .service-item").map(function (el) {
      var d = ($(".chordio-service-date", el) || {}).textContent || "";
      return { id: el.getAttribute("data-service-id"), name: (($(".service-name-text", el) || {}).textContent || "Service").trim(), date: /^\d{4}-\d{2}-\d{2}/.test(d.trim()) ? d.trim().slice(0, 10) : "", count: (($(".chordio-service-song-count", el) || {}).textContent || "").trim() };
    }).filter(function (x) { return x.id; });
    if (items.length) {
      var t = new Date(), today = t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
      var dated = items.filter(function (x) { return x.date; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      var up = dated.filter(function (x) { return x.date >= today; })[0], pick = up || dated[dated.length - 1] || items[0], label = up ? "Next service" : "Latest service";
      html += '<div class="cq-card cq-next"><div><small>' + label + '</small><b>' + esc(pick.name) + '</b><span>' + esc(pick.date || "No date") + (pick.count ? " · " + esc(pick.count) : "") + '</span></div>' +
        '<div class="cq-btns"><button type="button" data-cq="ms" data-id="' + esc(pick.id) + '">🖥 Multi-Screen</button><button type="button" data-cq="sp" data-id="' + esc(pick.id) + '">🎵 Songs</button></div></div>';
    }
    function chips(title, list, icon) {
      if (!list.length) return "";
      return '<div class="cq-card"><small>' + title + '</small><div class="cq-chips">' + list.map(function (s) { return '<a class="cq-chip" href="custom-song.html?id=' + encodeURIComponent(s.id) + '" data-cq="song">' + icon + " " + esc(s.title) + (s.key ? "<em>" + esc(s.key) + "</em>" : "") + "</a>"; }).join("") + "</div></div>";
    }
    html += chips("Favourites", load(FAV).slice(0, 12), "★") + chips("Recently opened", load(RECENT).slice(0, 8), "🎵");
    box.innerHTML = html; box.hidden = !html;
  }
  function homeInit() {
    homeBuild();
    box_events();
    var sl = $("#serviceList"), t;
    if (sl && window.MutationObserver) new MutationObserver(function () { clearTimeout(t); t = setTimeout(homeBuild, 250); }).observe(sl, { childList: true });
    window.addEventListener("pageshow", homeBuild);
    setTimeout(homeBuild, 1500);
  }
  function box_events() {
    document.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-cq]"); if (!b) return;
      var a = b.getAttribute("data-cq"), id = b.getAttribute("data-id");
      if (a === "ms" && window.startMultiScreenService) window.startMultiScreenService(id);
      else if (a === "sp" && window.openServiceSongPage) window.openServiceSongPage(id);
      else if (a === "song") { try { sessionStorage.setItem("worshiphubSongOpenedFromIndex", "true"); } catch (_) {} }
    });
  }

  /* ================= SONG PAGE ================= */
  var timer = null, speed = 3;
  function stopScroll() { clearInterval(timer); timer = null; var b = $("#cqScroll"); if (b) { b.classList.remove("on"); b.firstChild.textContent = "▶"; } }
  function startScroll() { stopScroll(); var b = $("#cqScroll"); if (b) { b.classList.add("on"); b.firstChild.textContent = "⏸"; } timer = setInterval(function () { var m = document.scrollingElement; if (m.scrollTop + innerHeight >= m.scrollHeight - 2) { stopScroll(); return; } window.scrollBy(0, speed * 0.4); }, 30); }
  function songInit() {
    var params = new URLSearchParams(location.search);
    if (params.get("multiScreen") === "1") return;            // output windows: nothing to add
    msInit();                                                  // timer + shortcuts appear whenever the Multi Screen toolbar exists
    if (params.get("multiScreenStart") === "1") return;
    var id = songId(); if (!id) return;
    var bar = document.createElement("div"); bar.id = "cqBar";
    bar.innerHTML = '<button type="button" id="cqFav" title="Favourite" aria-label="Favourite">☆</button>' +
      '<div id="cqScrollBox"><button type="button" id="cqScroll" title="Auto-scroll (Space)"><span>▶</span> Scroll</button><input id="cqSpeed" type="range" min="1" max="10" value="3" title="Speed (+ / -)" aria-label="Scroll speed"></div>';
    document.body.appendChild(bar);
    var fav = $("#cqFav");
    function paintFav() { var on = load(FAV).some(function (s) { return s.id === id; }); fav.textContent = on ? "★" : "☆"; fav.classList.toggle("on", on); fav.setAttribute("aria-pressed", String(on)); }
    function info() { var t = (($("#songTitle") || {}).textContent || "").trim(), k = (($("#songKey") || {}).textContent || "").trim(); return { id: id, title: t, key: k === "—" ? "" : k }; }
    fav.onclick = function () { var i = info(), l = load(FAV), n = l.filter(function (s) { return s.id !== id; }); if (n.length === l.length) n.unshift(i); save(FAV, n); paintFav(); };
    $("#cqScroll").onclick = function () { timer ? stopScroll() : startScroll(); };
    $("#cqSpeed").oninput = function (e) { speed = +e.target.value; };
    document.addEventListener("keydown", function (e) {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === "Space") { e.preventDefault(); timer ? stopScroll() : startScroll(); }
      else if (e.key === "+" || e.key === "=") { speed = Math.min(10, speed + 1); $("#cqSpeed").value = speed; }
      else if (e.key === "-") { speed = Math.max(1, speed - 1); $("#cqSpeed").value = speed; }
    });
    ["wheel", "touchstart"].forEach(function (ev) { window.addEventListener(ev, function (e) { if (timer && !(e.target.closest && e.target.closest("#cqBar"))) stopScroll(); }, { passive: true }); });
    /* remember as recent once the title has loaded */
    var tries = 0, w = setInterval(function () {
      var i = info(); tries++;
      if (i.title && i.title !== "CHORDIO") {
        clearInterval(w); paintFav();
        var l = load(RECENT).filter(function (s) { return s.id !== id; }); l.unshift(i); save(RECENT, l.slice(0, 12));
        var fl = load(FAV).map(function (s) { return s.id === id ? i : s; }); save(FAV, fl); /* keep favourite title/key fresh */
      } else if (tries > 40) clearInterval(w);
    }, 500);
    paintFav();
  }

  /* ================= MULTI SCREEN ================= */
  var t0 = 0, acc = 0, running = false;
  function fmt(ms) { var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); s = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : String(m).padStart(2, "0")) + ":" + String(s).padStart(2, "0"); }
  function msInit() {
    try { var st = JSON.parse(sessionStorage.getItem("cq-timer") || "null"); if (st) { acc = st.acc || 0; running = !!st.run; t0 = st.t0 || 0; } } catch (_) {}
    function persist() { try { sessionStorage.setItem("cq-timer", JSON.stringify({ acc: acc, run: running, t0: t0 })); } catch (_) {} }
    function elapsed() { return acc + (running ? Date.now() - t0 : 0); }
    function paint() { var b = $("#cqTimer"); if (b) { b.querySelector("b").textContent = fmt(elapsed()); b.classList.toggle("run", running); } }
    function inject() {
      var tb = $("#ewToolbar"); if (!tb || $("#cqTimer")) return;
      var g = document.createElement("div"); g.className = "ew-grp";
      g.innerHTML = '<button type="button" id="cqTimer" title="Service timer: click = start / pause, double-click = reset"><i>⏱</i><b>00:00</b></button>';
      var out = $("#ewOutputs"); out ? tb.insertBefore(g, out) : tb.appendChild(g);
      $("#cqTimer").onclick = function () { if (running) { acc += Date.now() - t0; running = false; } else { t0 = Date.now(); running = true; } persist(); paint(); };
      $("#cqTimer").ondblclick = function () { acc = 0; running = false; persist(); paint(); };
      paint();
    }
    setInterval(function () { inject(); paint(); }, 500);
    document.addEventListener("keydown", function (e) {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!$("#multiScreenControl.show")) return;
      if (e.key === "/") { var s = $("#ewSearch"); if (s) { e.preventDefault(); s.focus(); s.select(); } }
    }, true);
  }

  function ready() { if (page === "index") homeInit(); else songInit(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready); else ready();
})();
