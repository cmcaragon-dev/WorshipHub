/* CHORDIO plus: service checklist, song "last used", one-page band setlist.
   Uses window.chordioServicesApi (js/app.js). Runs on the Home page. */
(function () {
  "use strict";
  if (window.parent !== window) return;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function api() { return window.chordioServicesApi; }
  function services() { try { return (api() && api().list()) || []; } catch (_) { return []; } }
  function iso(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function today() { return iso(new Date()); }
  function dayDiff(a, b) { var x = a.split("-"), y = b.split("-"); return Math.round((new Date(+x[0], x[1] - 1, +x[2]) - new Date(+y[0], y[1] - 1, +y[2])) / 86400000); }
  function dateOf(s) { var d = String(s.date || "").trim().slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : ""; }
  function nice(isoDate) { var p = isoDate.split("-"); return new Date(+p[0], p[1] - 1, +p[2]).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }); }

  /* ---------- which service is "next" ---------- */
  function nextService() {
    var t = today(), l = services().filter(dateOf).sort(function (a, b) { return dateOf(a) < dateOf(b) ? -1 : 1; });
    if (!l.length) return null;
    return l.filter(function (s) { return dateOf(s) >= t; })[0] || l[l.length - 1];
  }

  /* ---------- 2. song usage ---------- */
  function usageMap() {
    var map = {}, t = today();
    services().forEach(function (s) {
      var d = dateOf(s); if (!d) return;
      (s.songs || []).forEach(function (song) {
        var id = String(song.id || ""); if (!id) return;
        var u = map[id] = map[id] || { last: "", lastName: "", next: "", nextName: "", count: 0 };
        u.count++;
        if (d <= t) { if (d > u.last) { u.last = d; u.lastName = s.name || ""; } }
        else if (!u.next || d < u.next) { u.next = d; u.nextName = s.name || ""; }
      });
    });
    return map;
  }
  function ago(n) { if (n <= 0) return "today"; if (n === 1) return "yesterday"; if (n < 14) return n + " days ago"; if (n < 60) return Math.round(n / 7) + " weeks ago"; return Math.round(n / 30) + " months ago"; }
  function badge(u, skipServiceId) {
    if (!u) return "";
    var t = today(), bits = "", warn = false;
    if (u.last) { var n = dayDiff(t, u.last); warn = n <= 14; bits += (warn ? "⚠ " : "") + "Used " + ago(n); }
    if (u.next) bits += (bits ? " · " : "") + "Planned " + nice(u.next).replace(/, \d{4}$/, "");
    if (!bits) return "";
    return '<span class="cp-used' + (warn ? " warn" : "") + '" title="' + esc((u.last ? "Last used " + nice(u.last) + (u.lastName ? " (" + u.lastName + ")" : "") : "") + (u.next ? " · Planned " + nice(u.next) : "") + " · used " + u.count + "×") + '">' + esc(bits) + "</span>";
  }
  function paintUsage() {
    var m = usageMap();
    $$(".song-card[data-song-id]").forEach(function (c) {
      var old = $(".cp-used", c); var b = badge(m[c.getAttribute("data-song-id")]);
      if (old) old.remove();
      if (b) { var h = $("h3", c); if (h) h.insertAdjacentHTML("afterend", b); }
    });
  }

  /* ---------- 1. checklist ---------- */
  var DEFAULTS = ["Songs & keys confirmed", "Slides ready", "Band rehearsed", "Sound check", "Screens / projector tested"];
  function itemsOf(s) {
    if (Array.isArray(s.checklist)) return s.checklist;
    return DEFAULTS.map(function (t, i) { return { id: "d" + i, t: t, done: false }; });
  }
  function find(id) { return services().filter(function (s) { return String(s.id) === String(id); })[0]; }
  async function setItems(s, items) { s.checklist = items; if (api()) await api().save(); }
  function checklistHtml(s) {
    var it = itemsOf(s), done = it.filter(function (x) { return x.done; }).length;
    return '<div class="cp-check" data-sid="' + esc(s.id) + '"><div class="cp-check-h"><b>✅ Service checklist</b><span>' + done + "/" + it.length + '</span><i style="--p:' + (it.length ? Math.round(done / it.length * 100) : 0) + '%"></i></div>' +
      '<ul>' + it.map(function (x, i) { return '<li class="' + (x.done ? "on" : "") + '"><label><input type="checkbox" data-i="' + i + '"' + (x.done ? " checked" : "") + "> <span>" + esc(x.t) + '</span></label><button type="button" class="cp-del" data-del="' + i + '" aria-label="Remove">✕</button></li>'; }).join("") + "</ul>" +
      '<form class="cp-add"><input type="text" placeholder="Add an item…" maxlength="60" aria-label="New checklist item"><button type="submit">＋</button></form></div>';
  }
  document.addEventListener("click", function (e) { if (e.target.closest && e.target.closest(".cp-check")) e.stopPropagation(); }, true);
  document.addEventListener("keydown", function (e) { if (e.target.closest && e.target.closest(".cp-check")) e.stopPropagation(); }, true);
  document.addEventListener("change", async function (e) {
    var cb = e.target.closest && e.target.closest(".cp-check input[type=checkbox]"); if (!cb) return;
    var box = cb.closest(".cp-check"), s = find(box.getAttribute("data-sid")); if (!s) return;
    var items = itemsOf(s).map(function (x) { return { id: x.id, t: x.t, done: x.done }; }); items[+cb.getAttribute("data-i")].done = cb.checked;
    await setItems(s, items); renderAllChecklists();
  });
  document.addEventListener("click", async function (e) {
    var del = e.target.closest && e.target.closest(".cp-del"); if (!del) return;
    var s = find(del.closest(".cp-check").getAttribute("data-sid")); if (!s) return;
    var items = itemsOf(s).filter(function (x, i) { return i !== +del.getAttribute("data-del"); });
    await setItems(s, items); renderAllChecklists();
  });
  document.addEventListener("submit", async function (e) {
    var f = e.target.closest && e.target.closest(".cp-add"); if (!f) return; e.preventDefault();
    var inp = $("input", f), v = inp.value.trim(); if (!v) return;
    var s = find(f.closest(".cp-check").getAttribute("data-sid")); if (!s) return;
    var items = itemsOf(s).map(function (x) { return { id: x.id, t: x.t, done: x.done }; }); items.push({ id: "c" + Date.now(), t: v, done: false });
    await setItems(s, items); renderAllChecklists();
  });

  /* ---------- 4. one-page band setlist ---------- */
  function setlistHtml(s) {
    var d = dateOf(s), songs = (s.songs || []);
    var rows = songs.map(function (x, i) {
      var key = x.serviceKey || x.key || x.originalKey || "";
      return '<tr><td class="n">' + (i + 1) + '</td><td class="t"><b>' + esc(x.title || "Untitled") + "</b>" + (x.artist ? "<small>" + esc(x.artist) + "</small>" : "") + (x.presentationNote ? '<em>' + esc(x.presentationNote) + "</em>" : "") + '</td><td class="k">' + esc(key || "—") + "</td></tr>";
    }).join("");
    var size = songs.length > 14 ? "13px" : songs.length > 9 ? "15px" : "17px";
    var html = '<!doctype html><html><head><meta charset="utf-8"><title>' + esc((s.name || "Setlist") + " — setlist") + '</title><style>' +
      '@page{size:A4;margin:12mm}*{box-sizing:border-box}body{margin:0;font:' + size + '/1.35 Arial,Helvetica,sans-serif;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.h{display:flex;align-items:center;gap:14px;border-bottom:3px solid #0f766e;padding-bottom:10px;margin-bottom:12px}.h img{height:54px;width:auto}.h div{flex:1}.h small{display:block;letter-spacing:.14em;text-transform:uppercase;font-size:10px;color:#0f766e;font-weight:700}.h h1{margin:2px 0 0;font-size:26px}.h span{font-size:13px;color:#444}' +
      'table{width:100%;border-collapse:collapse}tr{border-bottom:1px solid #d9dee3;page-break-inside:avoid}td{padding:8px 6px;vertical-align:middle}td.n{width:34px;font-weight:800;color:#0f766e;font-size:1.2em}td.t b{font-size:1.1em}td.t small{display:block;color:#555}td.t em{display:block;color:#7c5e00;font-style:normal;font-size:.9em}td.k{width:84px;text-align:center;font-weight:800;font-size:1.7em;background:#ecfdf5;border-left:3px solid #0f766e}' +
      '.f{margin-top:14px;font-size:11px;color:#666;display:flex;justify-content:space-between}</style></head><body>' +
      '<div class="h"><img src="images/jfcm-logo.png" alt="" onerror="this.remove()"><div><small>Band setlist</small><h1>' + esc(s.name || "Service") + "</h1><span>" + (d ? esc(nice(d)) : "Date not set") + " · " + songs.length + " song" + (songs.length === 1 ? "" : "s") + "</span></div></div>" +
      "<table>" + (rows || '<tr><td>No songs in this service yet.</td></tr>') + '</table><div class="f"><span>Keys are the keys chosen for this service.</span><span>CHORDIO</span></div></body></html>';
    return html;
  }
  function printSetlist(s) {
    if (!s) return;
    var html = setlistHtml(s);
    var fr = document.createElement("iframe"); fr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0"; document.body.appendChild(fr);
    var doc = fr.contentWindow.document; doc.open(); doc.write(html); doc.close();
    var go = function () { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (_) {} setTimeout(function () { fr.remove(); }, 4000); };
    var img = doc.querySelector("img"); if (img && !img.complete) { img.onload = img.onerror = go; setTimeout(go, 1200); } else setTimeout(go, 150);
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-cp-setlist]"); if (!b) return;
    e.stopPropagation(); printSetlist(find(b.getAttribute("data-cp-setlist")));
  }, true);

  /* ---------- rendering ---------- */
  function renderHome() {
    var dash = $("#cqHome") || $(".dashboard"); if (!dash) return;
    var box = $("#cpHome"); if (!box) { box = document.createElement("section"); box.id = "cpHome"; box.setAttribute("aria-label", "Service preparation"); dash.insertAdjacentElement("afterend", box); }
    var s = nextService(); if (!s) { box.hidden = true; return; }
    var m = usageMap(), warn = (s.songs || []).filter(function (x) { var u = m[String(x.id || "")]; if (!u || !u.last) return false; /* ignore this service's own date */ var n = dayDiff(dateOf(s) || today(), u.last); return n > 0 && n <= 14; });
    var warnHtml = warn.length ? '<div class="cp-card cp-warn"><small>Song usage</small><b>Used in the last 2 weeks</b><ul>' + warn.map(function (x) { var u = m[String(x.id)]; return "<li><span>" + esc(x.title) + "</span><em>" + esc(ago(dayDiff(today(), u.last))) + (u.lastName ? " · " + esc(u.lastName) : "") + "</em></li>"; }).join("") + "</ul></div>" : "";
    box.hidden = false;
    box.innerHTML = '<div class="cp-card">' + '<small>' + esc(s.name || "Service") + " · " + esc(dateOf(s) ? nice(dateOf(s)) : "No date") + "</small>" + checklistHtml(s) +
      '<div class="cp-row"><button type="button" class="cp-btn" data-cp-setlist="' + esc(s.id) + '">🎼 Print band setlist</button></div></div>' + warnHtml;
  }
  function renderPlanner() {
    $$("#serviceList .service-item").forEach(function (el) {
      var s = find(el.getAttribute("data-service-id")); if (!s) return;
      var bar = $(".service-action-bar", el); if (!bar) return;
      if (!$("[data-cp-setlist]", bar)) { var b = document.createElement("button"); b.type = "button"; b.setAttribute("data-cp-setlist", s.id); b.textContent = "🎼 Band setlist"; bar.appendChild(b); }
      var w = $(".cp-wrap", el), open = !!(w && w.open), it = itemsOf(s), dn = it.filter(function (x) { return x.done; }).length;
      var h = '<details class="cp-wrap"' + (open ? " open" : "") + '><summary>✅ Service checklist <span>' + dn + "/" + it.length + "</span></summary>" + checklistHtml(s) + "</details>";
      if (w) { w.outerHTML = h; } else { var hint = $(".service-song-hint", el); (hint || bar).insertAdjacentHTML(hint ? "beforebegin" : "afterend", h); }
    });
  }
  function renderAllChecklists() { renderHome(); renderPlanner(); }
  function renderAll() { renderHome(); renderPlanner(); paintUsage(); }

  function init() {
    var t, sched = function () { clearTimeout(t); t = setTimeout(renderAll, 200); };
    ["#serviceList", "#songGrid"].forEach(function (sel) { var el = $(sel); if (el && window.MutationObserver) new MutationObserver(function (muts) { if (muts.every(function (m) { return m.target.closest && m.target.closest(".cp-check"); })) return; sched(); }).observe(el, { childList: true }); });
    window.addEventListener("pageshow", sched);
    var n = 0, iv = setInterval(function () { renderAll(); if (++n > 20 || services().length) { if (services().length) clearInterval(iv); } }, 600);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
  window.chordioPlus = { usage: usageMap, badge: badge, next: nextService, printSetlist: printSetlist, setlistHtml: setlistHtml };
})();
