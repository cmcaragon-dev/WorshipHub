/* Multi Screen: show "Used 9 days ago" next to songs in the library, so the same song is not repeated two Sundays in a row. */
import { auth, db } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

if (new URLSearchParams(location.search).get("multiScreen") !== "1" && window.parent === window) {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const diff = (a, b) => { const x = a.split("-"), y = b.split("-"); return Math.round((new Date(+x[0], x[1] - 1, +x[2]) - new Date(+y[0], y[1] - 1, +y[2])) / 86400000); };
  const ago = (n) => n <= 0 ? "today" : n === 1 ? "yesterday" : n < 14 ? n + " days ago" : n < 60 ? Math.round(n / 7) + " weeks ago" : Math.round(n / 30) + " months ago";
  let map = null, uid = "";

  async function build() {
    const cur = new URLSearchParams(location.search).get("serviceId") || localStorage.getItem("currentServiceId") || "";
    const snap = await getDocs(collection(db, "users", uid, "services")); const t = iso(new Date()); const m = {};
    snap.forEach((d) => {
      const s = d.data(); const date = String(s.date || "").slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || d.id === cur) return;
      (s.songs || []).forEach((x) => { const id = String(x.id || ""); if (!id) return; const u = (m[id] = m[id] || { last: "", next: "", name: "" });
        if (date <= t) { if (date > u.last) { u.last = date; u.name = s.name || ""; } } else if (!u.next || date < u.next) u.next = date; });
    });
    map = m;
  }
  function paint() {
    if (!map) return; const t = iso(new Date());
    document.querySelectorAll("#ewSongs tr.ew-song[data-id]").forEach((tr) => {
      const td = tr.firstElementChild; if (!td || td.querySelector(".cp-used")) return;
      const u = map[tr.getAttribute("data-id")]; if (!u || !(u.last || u.next)) return;
      const n = u.last ? diff(t, u.last) : 999, warn = u.last && n <= 14;
      const txt = (u.last ? (warn ? "⚠ " : "") + "Used " + ago(n) : "") + (u.next ? (u.last ? " · " : "") + "Planned " + u.next : "");
      td.insertAdjacentHTML("beforeend", `<span class="cp-used${warn ? " warn" : ""}" title="${esc(u.name)}">${esc(txt)}</span>`);
    });
  }
  onAuthStateChanged(auth, (u) => { uid = u ? u.uid : ""; if (uid) build().then(paint).catch(() => {}); });
  setInterval(paint, 800);
}
