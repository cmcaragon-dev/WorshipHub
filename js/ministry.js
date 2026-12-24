import { auth, db } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ADMIN_EMAILS = new Set(["jfcm.s07@gmail.com", "cmcaragon@gmail.com"]);
const DEFAULT_ROLES = ["Worship Leader","Back Up Singers","Lead Guitar","Rhythm Guitar","Bass Guitar","Multimedia","Sound System","Keyboard","Synthesizer","Drummer"];
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid8 = () => Math.random().toString(36).slice(2, 10);
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || uid8();

let user = null;
let roster = { church: "", title: "", note: "", coord: "", span: 1, plain: false, roles: DEFAULT_ROLES.map(n => ({ id: slug(n), name: n, type: "person", merge: n === "Worship Leader" })), members: [] };
let monthKey = "";           // YYYY-MM
let sched = { dates: [] };   // { dates:[{id,date,label,assign:{roleId:[memberId]}}] }
let saveTimer = null, saving = 0;

/* ---------- storage ---------- */
const rosterRef = () => doc(db, "users", user.uid, "ministry", "roster");
const schedRef = key => doc(db, "users", user.uid, "ministry", "sched-" + key);
function setStatus(t) { const e = $("#mnSave"); if (e) e.textContent = t; }
function queueSave(kind) {
  setStatus("Saving…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => flush(), 600);
  queueSave.dirty = queueSave.dirty || new Set(); queueSave.dirty.add(kind);
}
async function flush() {
  const kinds = Array.from(queueSave.dirty || []); queueSave.dirty = new Set();
  try {
    if (kinds.includes("roster")) await setDoc(rosterRef(), { church: roster.church, title: roster.title, note: roster.note, coord: roster.coord, span: roster.span, plain: roster.plain, roles: roster.roles, members: roster.members, updatedAt: serverTimestamp() }, { merge: true });
    if (kinds.includes("sched")) await setDoc(schedRef(monthKey), { month: monthKey, dates: sched.dates, updatedAt: serverTimestamp() }, { merge: true });
    setStatus("Saved ✓");
  } catch (e) { console.warn(e); setStatus("Could not save"); alert("Could not save. Check your connection and try again."); }
}
async function loadRoster() {
  try {
    const s = await getDoc(rosterRef());
    if (s.exists()) {
      const d = s.data() || {};
      if (Array.isArray(d.roles) && d.roles.length) roster.roles = d.roles.map(r => ({ type: "person", merge: false, ...r }));
      ["title", "note", "coord"].forEach(k => roster[k] = d[k] || "");
      roster.span = Number(d.span) || 1; roster.plain = d.plain === true;
      if (Array.isArray(d.members)) roster.members = d.members;
      roster.church = d.church || "";
    }
  } catch (e) { console.warn(e); }
}
function sundays(key) {
  const [y, m] = key.split("-").map(Number); const out = []; const d = new Date(y, m - 1, 1);
  while (d.getMonth() === m - 1) { if (d.getDay() === 0) out.push(fmtISO(d)); d.setDate(d.getDate() + 1); }
  return out;
}
const fmtISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
async function loadMonth(key) {
  monthKey = key; $("#mnMonth").value = key;
  sched = { dates: [] };
  try {
    const s = await getDoc(schedRef(key));
    if (s.exists() && Array.isArray(s.data().dates)) sched.dates = s.data().dates;
  } catch (e) { console.warn(e); }
  if (!sched.dates.length) { sched.dates = sundays(key).map(d => ({ id: uid8(), date: d, label: "", assign: {} })); }
  renderGrid();
}

/* ---------- members ---------- */
const memberById = id => roster.members.find(m => m.id === id);
const eligible = roleId => roster.members.filter(m => (m.roles || []).includes(roleId)).sort((a, b) => a.name.localeCompare(b.name));
function renderTasks() {
  const host = $("#mnTaskList"); if (!host) return;
  host.innerHTML = roster.roles.map((r, i) => `<div class="mn-trow" data-r="${esc(r.id)}"><span class="nm">${esc(r.name)}</span><span class="ty">${r.type === "text" ? "text" : "people"}</span><label class="mg"><input type="checkbox" data-merge ${r.merge ? "checked" : ""}> Merge</label><button type="button" class="mn-btn" data-up ${i === 0 ? "disabled" : ""} aria-label="Move up">▲</button><button type="button" class="mn-btn" data-dn ${i === roster.roles.length - 1 ? "disabled" : ""} aria-label="Move down">▼</button><button type="button" class="mn-btn danger" data-rmrole aria-label="Delete task">✕</button></div>`).join("");
}
function renderMembers() {
  renderTasks();
  const host = $("#mnMemberList");
  const list = roster.members.slice().sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) { host.innerHTML = '<div class="mn-empty">No members yet. Add a name above, then click the tasks that person does.</div>'; return; }
  host.innerHTML = list.map(m => `<div class="mn-card" data-id="${esc(m.id)}">
    <div class="top"><input class="nm" value="${esc(m.name)}" aria-label="Name"><input class="phone" value="${esc(m.phone || "")}" placeholder="Phone" aria-label="Phone"></div>
    <div class="mn-tasks">${roster.roles.filter(r => r.type !== "text").map(r => `<button type="button" class="mn-task" data-role="${esc(r.id)}" aria-pressed="${(m.roles || []).includes(r.id)}">${esc(r.name)}</button>`).join("")}</div>
    <div class="foot"><span>${(m.roles || []).length} task${(m.roles || []).length === 1 ? "" : "s"}</span><button type="button" class="mn-btn danger" data-del>Remove</button></div></div>`).join("");
}
function wireMembers() {
  $("#mnAddForm").addEventListener("submit", e => {
    e.preventDefault(); const name = $("#mnNewName").value.trim(); if (!name) return;
    roster.members.push({ id: uid8(), name, phone: $("#mnNewPhone").value.trim(), roles: [] });
    $("#mnNewName").value = ""; $("#mnNewPhone").value = ""; renderMembers(); queueSave("roster"); $("#mnNewName").focus();
  });
  $("#mnRoleForm").addEventListener("submit", e => {
    e.preventDefault(); const name = $("#mnNewRole").value.trim(); if (!name) return;
    if (roster.roles.some(r => r.name.toLowerCase() === name.toLowerCase())) { alert("That task already exists."); return; }
    let id = slug(name); while (roster.roles.some(r => r.id === id)) id += "-" + uid8().slice(0, 3);
    const type = $("#mnNewRoleType").value === "text" || /^uniform$/i.test(name) ? "text" : "person";
    roster.roles.push({ id, name, type, merge: false }); $("#mnNewRole").value = ""; renderMembers(); renderGrid(); queueSave("roster");
  });
  $("#mnTaskList").addEventListener("click", e => {
    const row = e.target.closest(".mn-trow"); if (!row) return; const i = roster.roles.findIndex(r => r.id === row.dataset.r); if (i < 0) return;
    if (e.target.closest("[data-up]") && i > 0) [roster.roles[i - 1], roster.roles[i]] = [roster.roles[i], roster.roles[i - 1]];
    else if (e.target.closest("[data-dn]") && i < roster.roles.length - 1) [roster.roles[i + 1], roster.roles[i]] = [roster.roles[i], roster.roles[i + 1]];
    else if (e.target.closest("[data-rmrole]")) { if (!confirm(`Delete the task "${roster.roles[i].name}"? Names already scheduled for it will no longer show.`)) return; const id = roster.roles[i].id; roster.roles.splice(i, 1); roster.members.forEach(m => m.roles = (m.roles || []).filter(x => x !== id)); }
    else return;
    renderMembers(); renderGrid(); queueSave("roster");
  });
  $("#mnTaskList").addEventListener("change", e => { const row = e.target.closest(".mn-trow"); const r = row && roster.roles.find(x => x.id === row.dataset.r); if (r && e.target.matches("[data-merge]")) { r.merge = e.target.checked; queueSave("roster"); } });
  const host = $("#mnMemberList");
  host.addEventListener("click", e => {
    const card = e.target.closest(".mn-card"); if (!card) return; const m = memberById(card.dataset.id); if (!m) return;
    const t = e.target.closest(".mn-task");
    if (t) { const r = t.dataset.role; m.roles = m.roles || []; const i = m.roles.indexOf(r); if (i >= 0) m.roles.splice(i, 1); else m.roles.push(r); renderMembers(); renderGrid(); queueSave("roster"); return; }
    if (e.target.closest("[data-del]")) {
      if (!confirm(`Remove ${m.name}? They will also be removed from the schedules you have already made.`)) return;
      roster.members = roster.members.filter(x => x.id !== m.id); renderMembers(); queueSave("roster");
      removeEverywhere(m.id);
    }
  });
  host.addEventListener("change", e => {
    const card = e.target.closest(".mn-card"); const m = card && memberById(card.dataset.id); if (!m) return;
    if (e.target.classList.contains("nm")) { m.name = e.target.value.trim() || m.name; e.target.value = m.name; renderGrid(); }
    if (e.target.classList.contains("phone")) m.phone = e.target.value.trim();
    queueSave("roster");
  });
}
async function removeEverywhere(id) {
  // current month now; other months are tidied lazily (unknown ids are ignored when drawing).
  let changed = false;
  sched.dates.forEach(d => Object.keys(d.assign || {}).forEach(r => { const a = d.assign[r]; const n = a.filter(x => x !== id); if (n.length !== a.length) { d.assign[r] = n; changed = true; } }));
  if (changed) { renderGrid(); queueSave("sched"); }
}

/* ---------- schedule grid ---------- */
const niceDate = iso => { if (!iso) return ""; const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }); };
function sortDates() { sched.dates.sort((a, b) => String(a.date).localeCompare(String(b.date))); }
function renderGrid() {
  const g = $("#mnGrid"); if (!g) return;
  sortDates();
  const dayIndex = new Map(); // per date: memberId -> count of roles that day
  sched.dates.forEach(d => { const c = {}; Object.values(d.assign || {}).forEach(a => a.forEach(id => c[id] = (c[id] || 0) + 1)); dayIndex.set(d.id, c); });
  const head = `<thead><tr><th>Task</th>${sched.dates.map(d => `<th data-d="${esc(d.id)}"><div class="mn-dh"><input type="date" value="${esc(d.date)}" aria-label="Date"><input type="text" value="${esc(d.label || "")}" placeholder="Service (e.g. 9 AM)" aria-label="Service label"><button type="button" class="x" data-rm>Remove date</button></div></th>`).join("")}</tr></thead>`;
  const body = roster.roles.map(r => r.type === "text" ? `<tr data-r="${esc(r.id)}" class="txt"><th scope="row">${esc(r.name)}</th>${sched.dates.map(d => `<td data-d="${esc(d.id)}"><input class="mn-txt" type="text" value="${esc(((d.text || {})[r.id]) || "")}" aria-label="${esc(r.name)}"></td>`).join("")}</tr>` : `<tr data-r="${esc(r.id)}"><th scope="row">${esc(r.name)}</th>${sched.dates.map(d => {
    const ids = ((d.assign || {})[r.id] || []).filter(memberById);
    const opts = eligible(r.id).filter(m => !ids.includes(m.id));
    const counts = dayIndex.get(d.id) || {};
    return `<td data-d="${esc(d.id)}"><div class="mn-cell">${ids.map(id => `<span class="mn-chip${counts[id] > 1 ? " warn" : ""}" title="${counts[id] > 1 ? "Also scheduled for another task on this date" : ""}">${esc(memberById(id).name)}<button type="button" data-x="${esc(id)}" aria-label="Remove ${esc(memberById(id).name)}">✕</button></span>`).join("")}${opts.length ? `<select aria-label="Add person to ${esc(r.name)}"><option value="">${ids.length ? "＋ add another" : "— choose —"}</option>${opts.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("")}</select>` : (ids.length ? "" : '<span style="color:#94a3b8;font-size:12px">no one assigned this task</span>')}</div></td>`;
  }).join("")}</tr>`).join("");
  g.innerHTML = head + `<tbody>${body}</tbody>`;
}
function wireGrid() {
  const g = $("#mnGrid");
  g.addEventListener("change", e => {
    const th = e.target.closest("th[data-d]"), td = e.target.closest("td[data-d]");
    if (th) { const d = sched.dates.find(x => x.id === th.dataset.d); if (!d) return;
      if (e.target.type === "date") { if (!e.target.value) return; d.date = e.target.value; if (d.date.slice(0, 7) !== monthKey) { /* keep on this month's sheet; allowed */ } }
      else d.label = e.target.value.trim();
      renderGrid(); queueSave("sched"); return; }
    if (td && e.target.classList.contains("mn-txt")) { const d = sched.dates.find(x => x.id === td.dataset.d); const rid = e.target.closest("tr").dataset.r; d.text = d.text || {}; d.text[rid] = e.target.value.trim(); queueSave("sched"); return; }
    if (td && e.target.tagName === "SELECT" && e.target.value) {
      const d = sched.dates.find(x => x.id === td.dataset.d); const rid = e.target.closest("tr").dataset.r;
      d.assign = d.assign || {}; (d.assign[rid] = d.assign[rid] || []).push(e.target.value); renderGrid(); queueSave("sched");
    }
  });
  g.addEventListener("click", e => {
    const th = e.target.closest("th[data-d]");
    if (th && e.target.closest("[data-rm]")) { if (!confirm("Remove this date and its names from the schedule?")) return; sched.dates = sched.dates.filter(x => x.id !== th.dataset.d); renderGrid(); queueSave("sched"); return; }
    const x = e.target.closest("[data-x]"); if (x) { const td = x.closest("td"); const d = sched.dates.find(v => v.id === td.dataset.d); const rid = x.closest("tr").dataset.r; d.assign[rid] = (d.assign[rid] || []).filter(i => i !== x.dataset.x); renderGrid(); queueSave("sched"); }
  });
  $("#mnAddDate").addEventListener("click", () => {
    const last = sched.dates.length ? sched.dates[sched.dates.length - 1].date : monthKey + "-01";
    const base = new Date(last + "T00:00:00"); base.setDate(base.getDate() + 1);
    sched.dates.push({ id: uid8(), date: fmtISO(base), label: "", assign: {} }); renderGrid(); queueSave("sched");
  });
  $("#mnClear").addEventListener("click", () => { if (!confirm("Clear all names for this month? Dates stay.")) return; sched.dates.forEach(d => { d.assign = {}; d.text = {}; }); renderGrid(); queueSave("sched"); });
  $("#mnAuto").addEventListener("click", autoFill);
  $("#mnPrev").addEventListener("click", () => shiftMonth(-1));
  $("#mnNext").addEventListener("click", () => shiftMonth(1));
  $("#mnMonth").addEventListener("change", e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) goMonth(e.target.value); });
  [["#mnChurch", "church"], ["#mnTitle", "title"], ["#mnCoord", "coord"], ["#mnNote", "note"]].forEach(([sel, k]) => $(sel).addEventListener("change", e => { roster[k] = e.target.value.trim(); queueSave("roster"); }));
  $("#mnSpan").addEventListener("change", e => { roster.span = Number(e.target.value) || 1; queueSave("roster"); });
  $("#mnPlain").addEventListener("change", e => { roster.plain = e.target.checked; queueSave("roster"); });
  $("#mnPrint").addEventListener("click", printSheet);
}
async function goMonth(key) { clearTimeout(saveTimer); if (queueSave.dirty && queueSave.dirty.size) await flush(); await loadMonth(key); }
function shiftMonth(n) { const [y, m] = monthKey.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); goMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); }
function autoFill() {
  if (!roster.members.length) { alert("Add members and tick their tasks first (Members & tasks tab)."); return; }
  const load = {}; roster.members.forEach(m => load[m.id] = 0);
  sched.dates.forEach(d => Object.values(d.assign || {}).forEach(a => a.forEach(id => { if (id in load) load[id]++; })));
  let filled = 0;
  sched.dates.forEach(d => {
    d.assign = d.assign || {};
    const busy = new Set(); Object.values(d.assign).forEach(a => a.forEach(id => busy.add(id)));
    roster.roles.filter(r => r.type !== "text").forEach(r => {
      if ((d.assign[r.id] || []).filter(memberById).length) return;
      let pool = eligible(r.id).filter(m => !busy.has(m.id)).sort((a, b) => load[a.id] - load[b.id] || a.name.localeCompare(b.name));
      if (!pool.length) pool = eligible(r.id).sort((a, b) => load[a.id] - load[b.id] || a.name.localeCompare(b.name)); // nobody free: allow double duty (shown in yellow)
      if (!pool.length) return;
      d.assign[r.id] = [pool[0].id]; busy.add(pool[0].id); load[pool[0].id]++; filled++;
    });
  });
  renderGrid(); queueSave("sched");
  setStatus(filled ? `Filled ${filled} box${filled === 1 ? "" : "es"}` : "Nothing to fill");
}

/* ---------- print (one page) ---------- */
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = iso => { const [y, m, d] = iso.split("-").map(Number); return `${d}-${MON[m - 1]}`; };
async function datesForPrint() {
  const out = []; const [y0, m0] = monthKey.split("-").map(Number); const n = Math.max(1, Math.min(3, roster.span || 1));
  for (let i = 0; i < n; i++) {
    const dt = new Date(y0, m0 - 1 + i, 1); const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
    if (key === monthKey) { out.push(...sched.dates); continue; }
    let dates = null;
    try { const s = await getDoc(schedRef(key)); if (s.exists() && Array.isArray(s.data().dates)) dates = s.data().dates; } catch (_) {}
    out.push(...(dates || sundays(key).map(d => ({ id: uid8(), date: d, label: "", assign: {}, text: {} }))));
  }
  return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}
async function printSheet() {
  sortDates();
  const dates = await datesForPrint();
  const first = dates[0] ? dates[0].date : monthKey + "-01", last = dates.length ? dates[dates.length - 1].date : first;
  const mlabel = iso => { const [y, m] = iso.split("-").map(Number); return `${MON[m - 1].toUpperCase()} ${y}`; };
  const range = first.slice(0, 7) === last.slice(0, 7) ? mlabel(first) : `${mlabel(first)} – ${mlabel(last)}`;
  const cols = Math.max(1, dates.length), rows = roster.roles.length;
  const people = (d, r) => ((d.assign || {})[r.id] || []).map(id => memberById(id)).filter(Boolean).map(x => x.name);
  const textOf = (d, r) => r.type === "text" ? [((d.text || {})[r.id]) || ""].filter(Boolean) : people(d, r);
  // size text to what fits on a single landscape page
  const lines = roster.roles.map(r => Math.max(1, ...dates.map(d => textOf(d, r).length)));
  const totalLines = lines.reduce((a, b) => a + b, 0) + 2.5;
  const pf = Math.max(6.5, Math.min(12, Math.min(150 / (totalLines * 1.55) * 2.83 * 0.75, 13.5 - cols * 0.45)));
  const bodyRows = roster.roles.map((r, ri) => {
    let tds = "", i = 0;
    while (i < dates.length) {
      const v = textOf(dates[i], r).join("|"); let j = i + 1;
      if (r.merge && v) while (j < dates.length && textOf(dates[j], r).join("|") === v) j++;
      tds += `<td${j - i > 1 ? ` colspan="${j - i}"` : ""}>${textOf(dates[i], r).map(esc).join("<br>")}</td>`; i = j;
    }
    return `<tr class="${r.type === "text" ? "txt" : ""}"><th>${esc(r.name)}</th>${tds}</tr>`;
  }).join("");
  const sheet = $("#mnPrintSheet");
  sheet.className = roster.plain ? "plain" : "";
  sheet.innerHTML = `<div class="banner"><h2>${esc(roster.church || "Ministry Schedule")}</h2>${roster.title ? `<div class="sub">${esc(roster.title)}</div>` : ""}</div>
   <table style="--pf:${pf.toFixed(2)}pt"><colgroup><col style="width:36mm">${dates.map(() => "<col>").join("")}</colgroup>
   <thead><tr><th class="rng">${esc(range)}</th>${dates.map(d => `<th>${esc(shortDate(d.date))}${d.label ? `<small>${esc(d.label)}</small>` : ""}</th>`).join("")}</tr></thead>
   <tbody>${bodyRows}</tbody></table>
   ${roster.note || roster.coord ? `<div class="foot">${roster.note ? `<div class="note">${esc(roster.note)}</div>` : ""}${roster.coord ? `<div class="coord">${esc(roster.coord)}</div>` : ""}</div>` : ""}`;
  sheet.setAttribute("aria-hidden", "false");
  setTimeout(() => window.print(), 80);
}

/* ---------- boot ---------- */
function isAdminProfile(email, p) { return ADMIN_EMAILS.has(String(email || "").trim().toLowerCase()) || p?.role === "admin" || p?.isAdmin === true || p?.admin === true; }
function wireTabs() {
  $$(".mn-tabs button").forEach(b => b.addEventListener("click", () => {
    $$(".mn-tabs button").forEach(x => x.classList.toggle("on", x === b));
    $("#mnSched").classList.toggle("on", b.dataset.tab === "sched"); $("#mnMembers").classList.toggle("on", b.dataset.tab === "members");
    if (b.dataset.tab === "sched") renderGrid(); else renderMembers();
  }));
}
onAuthStateChanged(auth, async u => {
  const gate = $("#mnGate");
  if (!u) { gate.innerHTML = 'Please <a href="login.html">log in</a> to continue.'; return; }
  user = u;
  let profile = null;
  try { const s = await getDoc(doc(db, "users", u.uid)); profile = s.exists() ? s.data() : null; } catch (_) {}
  if (!isAdminProfile(u.email, profile)) { gate.innerHTML = "The Ministry Schedule is available to administrators only. <br><br><a href='index.html'>← Back to Dashboard</a>"; return; }
  await loadRoster();
  $("#mnChurch").value = roster.church; $("#mnTitle").value = roster.title; $("#mnCoord").value = roster.coord; $("#mnNote").value = roster.note; $("#mnSpan").value = String(roster.span); $("#mnPlain").checked = roster.plain;
  gate.hidden = true; $("#mnApp").hidden = false;
  wireTabs(); wireMembers(); wireGrid(); renderMembers();
  const now = new Date();
  await loadMonth(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
  window.addEventListener("beforeunload", () => { if (queueSave.dirty && queueSave.dirty.size) flush(); });
});
