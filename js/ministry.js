import { auth, db } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, setDoc, getDocs, deleteDoc, collection } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ADMIN_EMAILS = new Set(["jfcm.s07@gmail.com", "cmcaragon@gmail.com"]);
const DEFAULT_ROLES = ["Worship Leader","Back Up Singers","Lead Guitar","Rhythm Guitar","Bass Guitar","Multimedia","Sound System","Keyboard","Synthesizer","Drummer"];
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid8 = () => Math.random().toString(36).slice(2, 10);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || uid8();

let user = null;
const DEFAULT_FRIDAY = [["Service Coordinator"], ["Opening Prayer"], ["Bible Reader & Announcement"], ["Messenger", "person", true], ["Lord Supper"], ["Closing Prayer & Benediction"], ["Temple Keeping", "text", false, true], ["Usher", "text", false, true], ["Cooking"], ["Dishwashing"]];
const fridayRoles = () => DEFAULT_FRIDAY.map(([n, t, hl, mg]) => ({ id: "fri-" + slug(n), name: n, type: t || "person", merge: !!mg, hl: !!hl }));
let roster = { church: "", roles: DEFAULT_ROLES.map(n => ({ id: slug(n), name: n, type: "person", merge: n === "Worship Leader" })), froles: [], logo: "", members: [] };
roster.froles = fridayRoles();
let cur = null;              // the schedule being edited: {id,name,title,note,coord,plain,dates:[{id,date,label,assign,text}]}
let sched = { dates: [] };   // alias of cur (kept so grid code reads sched.dates)
let kindView = "music";
const allRoles = () => roster.roles.concat(roster.froles);
const curRoles = () => (cur && cur.kind === "friday" ? roster.froles : roster.roles);
const locate = id => { for (const arr of [roster.roles, roster.froles]) { const i = arr.findIndex(r => r.id === id); if (i >= 0) return { arr, i }; } return null; };
let monthKey = new Date().toISOString().slice(0, 7);
let savedList = [];
let saveTimer = null, saving = 0;

/* ---------- storage ---------- */
const rosterRef = () => doc(db, "users", user.uid, "ministry", "roster");
const schRef = id => doc(db, "users", user.uid, "ministry", "sch-" + id);
const legacyRef = key => doc(db, "users", user.uid, "ministry", "sched-" + key);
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
    if (kinds.includes("roster")) await setDoc(rosterRef(), { church: roster.church, logo: roster.logo || "", roles: roster.roles, froles: roster.froles, members: roster.members, bsGroups: roster.bsGroups || "", updatedAtMs: Date.now() }, { merge: true });
    if (kinds.includes("sched") && cur) { cur.updatedAtMs = Date.now(); await setDoc(schRef(cur.id), JSON.parse(JSON.stringify(cur)), { merge: true }); }
    setStatus("Saved ✓ " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  } catch (e) { console.warn(e); setStatus("Could not save"); alert("Could not save. Check your connection and try again."); }
}
async function loadRoster() {
  try {
    const s = await getDoc(rosterRef());
    if (s.exists()) {
      const d = s.data() || {};
      roster.logo = d.logo || "";
      if (Array.isArray(d.froles) && d.froles.length) roster.froles = d.froles.map(r => ({ type: "person", merge: false, ...r }));
      if (Array.isArray(d.roles) && d.roles.length) roster.roles = d.roles.map(r => ({ type: "person", merge: false, ...r }));
      if (Array.isArray(d.members)) roster.members = d.members;
      roster.church = d.church || ""; roster.bsGroups = d.bsGroups || "";
    }
  } catch (e) { console.warn(e); }
}
function sundays(key, dow = 0) {
  const [y, m] = key.split("-").map(Number); const out = []; const d = new Date(y, m - 1, 1);
  while (d.getMonth() === m - 1) { if (d.getDay() === dow) out.push(fmtISO(d)); d.setDate(d.getDate() + 1); }
  return out;
}
const fmtISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const mkDates = (key, n, kind) => { const [y, m] = key.split("-").map(Number); const out = []; for (let i = 0; i < n; i++) { const dt = new Date(y, m - 1 + i, 1); const k = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`; sundays(k, kind === "friday" ? 5 : 0).forEach(d => out.push({ id: uid8(), date: d, label: "", assign: {}, text: {} })); } return out; };
const rangeText = dates => { if (!dates || !dates.length) return "No dates yet"; const a = dates.map(d => d.date).sort(); const f = iso => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MON[m - 1]} ${y}`; }; return a[0] === a[a.length - 1] ? f(a[0]) : `${f(a[0])} – ${f(a[a.length - 1])}`; };
async function loadSaved() {
  let docs = [];
  try { const snap = await getDocs(collection(db, "users", user.uid, "ministry")); docs = snap.docs || []; } catch (e) { console.warn(e); }
  const list = []; const legacy = [];
  docs.forEach(x => { const id = x.id || (x.ref && x.ref.id) || ""; const d = x.data ? x.data() : {}; if (id.startsWith("sch-") && Array.isArray(d.dates)) list.push({ ...d, id: d.id || id.slice(4) }); else if (id.startsWith("sched-") && Array.isArray(d.dates) && !d.migrated) legacy.push({ key: id.slice(6), d }); });
  for (const l of legacy) { // one-time import of schedules made with the earlier monthly version
    const [y, m] = l.key.split("-").map(Number); const nid = uid8();
    const o = { id: nid, name: new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" }), title: "", note: "", coord: "", plain: false, dates: l.d.dates, createdAtMs: Date.now(), updatedAtMs: Date.now() };
    try { await setDoc(schRef(nid), o, { merge: true }); await setDoc(legacyRef(l.key), { migrated: true }, { merge: true }); list.push(o); } catch (_) {}
  }
  savedList = list.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  renderSaved();
}
function renderSaved() {
  const host = $("#mnSavedList");
  const shown = savedList.filter(x => (x.kind || "music") === kindView);
  $$(".mn-kind button").forEach(b => { b.classList.toggle("on", b.dataset.kind === kindView); const n = savedList.filter(x => (x.kind || "music") === b.dataset.kind).length; b.querySelector("i").textContent = n; });
  $("#mnSchName").placeholder = kindView === "friday" ? "Friday Service Schedule 2027" : "Music Ministry Schedule 2026-2027";
  if (!shown.length) { host.innerHTML = '<div class="mn-empty">No saved schedules in this list yet. Create your first one above — it is saved automatically and will appear here.</div>'; return; }
  host.innerHTML = shown.map(x => { const assigned = (x.dates || []).reduce((n, d) => n + Object.values(d.assign || {}).reduce((a, v) => a + v.length, 0), 0);
    return `<article class="mn-saved" data-id="${esc(x.id)}"><div class="hd"><h3>${esc(x.name || "Untitled schedule")}</h3><span class="rg">${esc(rangeText(x.dates))}</span></div>
    <div class="meta">${(x.dates || []).length} date${(x.dates || []).length === 1 ? "" : "s"} · ${assigned} name${assigned === 1 ? "" : "s"} placed${x.updatedAtMs ? " · edited " + new Date(x.updatedAtMs).toLocaleDateString() : ""}</div>
    <div class="ac"><button type="button" class="mn-btn primary" data-open>✏️ Open / Edit</button><button type="button" class="mn-btn" data-dup>⧉ Duplicate</button><button type="button" class="mn-btn" data-print>🖨 Print</button><button type="button" class="mn-btn danger" data-del>Delete</button></div></article>`; }).join("");
}
function showTab(name) {
  $$(".mn-tabs button").forEach(x => x.classList.toggle("on", x.dataset.tab === name));
  ["saved", "sched", "members", "who"].forEach(t => $("#mn" + { saved: "Saved", sched: "Sched", members: "Members", who: "WhoPane" }[t]).classList.toggle("on", t === name));
  if (name === "sched") { renderGrid(); } else if (name === "members") renderMembers(); else if (name === "who") renderByMember(); else renderSaved();
}
async function persistNow() { clearTimeout(saveTimer); if (queueSave.dirty && queueSave.dirty.size) await flush(); }
async function openSchedule(obj, tab) {
  await persistNow();
  cur = JSON.parse(JSON.stringify(obj)); cur.dates = cur.dates || []; cur.dates.forEach(d => { d.assign = d.assign || {}; d.text = d.text || {}; if (!d.id) d.id = uid8(); });
  sched = cur;
  $("#mnName").value = cur.name || ""; $("#mnTitle").value = cur.title || ""; $("#mnVerse").value = cur.verse || ""; $("#mnLogoState").textContent = roster.logo ? "Logo added" : "No logo"; $("#mnCoord").value = cur.coord || ""; $("#mnNote").value = cur.note || ""; $("#mnPlain").checked = cur.plain === true; $("#mnAutoSeq").checked = cur.autoSeq !== false;
  cur.kind = cur.kind || "music";
  $("#mnEditTab").disabled = false; $("#mnPptx").hidden = cur.kind !== "friday"; $("#mnAddMonthLabel").textContent = cur.kind === "friday" ? "Add the Fridays of a month" : "Add the Sundays of a month";
  showTab(tab || "sched");
}
async function createSchedule(name, startKey, months) {
  const o = { id: uid8(), kind: kindView, name: name || (kindView === "friday" ? "Friday Service Schedule" : "New schedule"), title: "", note: "", coord: "", plain: false, dates: mkDates(startKey, months, kindView), createdAtMs: Date.now(), updatedAtMs: Date.now() };
  try { await setDoc(schRef(o.id), o, { merge: true }); } catch (e) { alert("Could not save the new schedule."); return; }
  savedList.unshift(o); await openSchedule(o); setStatus("Created ✓");
}
async function duplicateSchedule(id) {
  const src = savedList.find(x => x.id === id) || (cur && cur.id === id ? cur : null); if (!src) return;
  const o = JSON.parse(JSON.stringify(src)); o.id = uid8(); o.name = (src.name || "Schedule") + " (copy)"; o.createdAtMs = o.updatedAtMs = Date.now(); o.dates.forEach(d => d.id = uid8());
  try { await setDoc(schRef(o.id), o, { merge: true }); } catch (e) { alert("Could not duplicate."); return; }
  savedList.unshift(o); renderSaved(); setStatus("Duplicated ✓");
}
async function deleteSchedule(id) {
  const x = savedList.find(v => v.id === id); if (!x) return;
  if (!confirm(`Delete "${x.name}"? This cannot be undone.`)) return;
  try { await deleteDoc(schRef(id)); } catch (e) { alert("Could not delete."); return; }
  savedList = savedList.filter(v => v.id !== id); if (cur && cur.id === id) { cur = null; sched = { dates: [] }; $("#mnEditTab").disabled = true; }
  renderSaved(); setStatus("Deleted");
}
function wireSaved() {
  $$(".mn-kind button").forEach(b => b.addEventListener("click", () => { kindView = b.dataset.kind; renderSaved(); }));
  $("#mnNewForm").addEventListener("submit", async e => { e.preventDefault(); const k = $("#mnNewStart").value || monthKey; await createSchedule($("#mnSchName").value.trim(), k, Number($("#mnNewMonths").value) || 1); $("#mnSchName").value = ""; });
  $("#mnSavedList").addEventListener("click", async e => {
    const c = e.target.closest(".mn-saved"); if (!c) return; const id = c.dataset.id; const x = savedList.find(v => v.id === id); if (!x) return;
    if (e.target.closest("[data-open]")) await openSchedule(x);
    else if (e.target.closest("[data-dup]")) await duplicateSchedule(id);
    else if (e.target.closest("[data-del]")) await deleteSchedule(id);
    else if (e.target.closest("[data-print]")) { await openSchedule(x, "sched"); printSheet(); }
  });
  $("#mnEditTab").addEventListener("click", e => { if (!cur) e.stopImmediatePropagation(); });
  $("#mnSaveNow").addEventListener("click", async () => { if (!cur) return; queueSave("sched"); queueSave("roster"); clearTimeout(saveTimer); await flush(); const i = savedList.findIndex(v => v.id === cur.id); const snap = JSON.parse(JSON.stringify(cur)); if (i >= 0) savedList[i] = snap; else savedList.unshift(snap); });
  $("#mnSaveCopy").addEventListener("click", async () => { if (!cur) return; await persistNow(); const i = savedList.findIndex(v => v.id === cur.id); if (i >= 0) savedList[i] = JSON.parse(JSON.stringify(cur)); else savedList.unshift(JSON.parse(JSON.stringify(cur))); await duplicateSchedule(cur.id); });
  $("#mnBackList").addEventListener("click", async () => { await persistNow(); if (cur) { const i = savedList.findIndex(v => v.id === cur.id); const snap = JSON.parse(JSON.stringify(cur)); if (i >= 0) savedList[i] = snap; else savedList.unshift(snap); savedList.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0)); } showTab("saved"); });
}

/* ---------- members ---------- */
const memberById = id => roster.members.find(m => m.id === id);
/* rotation sequence: the order people take turns on a task */
const roleById = id => { const L = locate(id); return L ? L.arr[L.i] : null; };
function seqOf(roleId) { // the sequence the user saved for this task; if none, everyone ticked for it (A-Z)
  const r = roleById(roleId);
  if (r && Array.isArray(r.seq) && r.seq.length) return r.seq.map(memberById).filter(Boolean);
  return eligible(roleId);
}
function propagate(d0, rid) { // fill the dates after d0 with the next people in the sequence
  const seq = seqOf(rid); if (seq.length < 2) return 0; sortDates();
  const start = sched.dates.findIndex(x => x.id === d0.id); if (start < 0) return 0;
  let prev = ((d0.assign || {})[rid] || []).filter(memberById)[0]; if (!prev) return 0; let n = 0;
  for (let j = start + 1; j < sched.dates.length; j++) {
    const d = sched.dates[j]; d.assign = d.assign || {}; d.auto = d.auto || {};
    const have = (d.assign[rid] || []).filter(memberById);
    if (have.length && d.auto[rid] !== true) { prev = have[0]; continue; } // typed by hand: keep it, continue from it
    const idx = seq.findIndex(m => m.id === prev); const next = seq[(idx + 1) % seq.length]; if (!next) break;
    d.assign[rid] = [next.id]; d.auto[rid] = true; prev = next.id; n++;
  }
  return n;
}
const eligible = roleId => roster.members.filter(m => (m.roles || []).includes(roleId)).sort((a, b) => a.name.localeCompare(b.name));
let seqOpen = "", seqDraft = [];
function seqEditor(r) {
  const used = new Set(seqDraft); const free = roster.members.filter(m => !used.has(m.id)).sort((a, b) => a.name.localeCompare(b.name));
  if (!roster.members.length) return '<div class="mn-seq"><em>Add members first (Members tab), then build the sequence here.</em></div>';
  return `<div class="mn-seq" data-seqfor="${esc(r.id)}"><div class="t">Build the order for <b>${esc(r.name)}</b>. On the schedule, choosing the first person fills the next dates with the next person below, then starts again.</div>` +
    (seqDraft.length ? seqDraft.map((id, i) => `<div class="si" data-m="${esc(id)}"><span class="n">${i + 1}</span><span class="nm">${esc(memberById(id).name)}</span><button type="button" class="mn-btn" data-sup ${i === 0 ? "disabled" : ""} aria-label="Move up">▲</button><button type="button" class="mn-btn" data-sdn ${i === seqDraft.length - 1 ? "disabled" : ""} aria-label="Move down">▼</button><button type="button" class="mn-btn danger" data-srm aria-label="Remove">✕</button></div>`).join("") : '<div class="t"><em>No one yet — add people below.</em></div>') +
    `<div class="sadd"><select data-sadd aria-label="Add person to sequence"><option value="">＋ Add person…</option>${free.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("")}</select><button type="button" class="mn-btn" data-sall>Add everyone</button><button type="button" class="mn-btn" data-saz>A–Z</button></div>` +
    `<div class="sact"><button type="button" class="mn-btn pri" data-ssave>💾 Save sequence</button><button type="button" class="mn-btn" data-scancel>Cancel</button>${(r.seq || []).length ? '<button type="button" class="mn-btn danger" data-sclear>Delete saved sequence</button>' : ""}</div></div>`;
}
function renderTasks() {
  const host = $("#mnTaskList"); if (!host) return;
  const grp = (title, arr) => `<h4 class="mn-gh">${title}</h4>` + arr.map((r, i) => `<div class="mn-trow" data-r="${esc(r.id)}"><span class="nm">${esc(r.name)}</span><span class="ty">${r.type === "text" ? "text" : "people"}</span><label class="mg"><input type="checkbox" data-merge ${r.merge ? "checked" : ""}> Merge</label><label class="mg"><input type="checkbox" data-hl ${r.hl ? "checked" : ""}> Highlight</label><button type="button" class="mn-btn" data-up ${i === 0 ? "disabled" : ""} aria-label="Move up">▲</button><button type="button" class="mn-btn" data-dn ${i === arr.length - 1 ? "disabled" : ""} aria-label="Move down">▼</button><button type="button" class="mn-btn" data-seq aria-label="Edit sequence">${r.type === "text" ? "" : ((r.seq || []).length ? "⇅ Edit sequence" : "⇅ Create sequence")}</button><button type="button" class="mn-btn danger" data-rmrole aria-label="Delete task">✕</button></div>${r.type !== "text" && (r.seq || []).length && seqOpen !== r.id ? `<div class="mn-seqsum">⇅ ${(r.seq || []).map(id => memberById(id)).filter(Boolean).map(m => esc(m.name)).join(" → ")} <small>(then repeats)</small></div>` : ""}${seqOpen === r.id && r.type !== "text" ? seqEditor(r) : ""}`).join("");
  host.innerHTML = grp("🎵 Music ministry tasks", roster.roles) + grp("✝ Friday service tasks", roster.froles) + '<button type="button" class="mn-btn" id="mnJfcm" style="margin-top:10px">↺ Use the Jesus First Friday format</button>';
}
function renderMembers() {
  renderTasks();
  const host = $("#mnMemberList");
  const list = roster.members.slice().sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) { host.innerHTML = '<div class="mn-empty">No members yet. Add a name above, then click the tasks that person does.</div>'; return; }
  host.innerHTML = list.map(m => `<div class="mn-card" data-id="${esc(m.id)}">
    <div class="top"><input class="nm" value="${esc(m.name)}" aria-label="Name"><input class="phone" value="${esc(m.phone || "")}" placeholder="Phone" aria-label="Phone"></div>
    ${[["Music ministry", roster.roles], ["Friday service", roster.froles]].map(([t, arr]) => `<div class="mn-tg">${t}</div><div class="mn-tasks">${arr.filter(r => r.type !== "text").map(r => `<button type="button" class="mn-task" data-role="${esc(r.id)}" aria-pressed="${(m.roles || []).includes(r.id)}">${esc(r.name)}</button>`).join("")}</div>`).join("")}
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
    const fri = $("#mnNewRoleProg").value === "friday"; const arr = fri ? roster.froles : roster.roles;
    if (arr.some(r => r.name.toLowerCase() === name.toLowerCase())) { alert("That task already exists."); return; }
    let id = (fri ? "fri-" : "") + slug(name); while (allRoles().some(r => r.id === id)) id += "-" + uid8().slice(0, 3);
    const type = $("#mnNewRoleType").value === "text" || /^uniform$/i.test(name) ? "text" : "person";
    arr.push({ id, name, type, merge: false }); $("#mnNewRole").value = ""; renderMembers(); renderGrid(); queueSave("roster");
  });
  $("#mnTaskList").addEventListener("change", e => { const sa = e.target.closest("[data-sadd]"); if (!sa || !sa.value) return; const sq = sa.closest(".mn-seq"); if (!sq || !memberById(sa.value) || seqDraft.includes(sa.value)) return; seqDraft.push(sa.value); renderTasks(); });
  $("#mnTaskList").addEventListener("click", e => {
    const sq = e.target.closest(".mn-seq");
    if (sq) { const r = roleById(sq.dataset.seqfor); if (!r) return; const row = e.target.closest(".si"); const i = row ? seqDraft.indexOf(row.dataset.m) : -1;
      if (e.target.closest("[data-sup]") && i > 0) [seqDraft[i - 1], seqDraft[i]] = [seqDraft[i], seqDraft[i - 1]];
      else if (e.target.closest("[data-sdn]") && i >= 0 && i < seqDraft.length - 1) [seqDraft[i + 1], seqDraft[i]] = [seqDraft[i], seqDraft[i + 1]];
      else if (e.target.closest("[data-srm]") && i >= 0) seqDraft.splice(i, 1);
      else if (e.target.closest("[data-sall]")) roster.members.slice().sort((a, b) => a.name.localeCompare(b.name)).forEach(m => { if (!seqDraft.includes(m.id)) seqDraft.push(m.id); });
      else if (e.target.closest("[data-saz]")) seqDraft.sort((a, b) => memberById(a).name.localeCompare(memberById(b).name));
      else if (e.target.closest("[data-scancel]")) seqOpen = "";
      else if (e.target.closest("[data-sclear]")) { if (!confirm("Delete the saved sequence for " + r.name + "?")) return; delete r.seq; seqOpen = ""; queueSave("roster"); renderGrid(); }
      else if (e.target.closest("[data-ssave]")) {
        r.seq = seqDraft.slice(); seqDraft.forEach(id => { const m = memberById(id); if (m && !(m.roles || []).includes(r.id)) (m.roles = m.roles || []).push(r.id); }); // people in the sequence are ticked for the task
        seqOpen = ""; queueSave("roster"); renderMembers(); renderGrid(); setStatus("Sequence saved ✓"); return; }
      else return;
      renderTasks(); return; }
    const sb = e.target.closest("[data-seq]"); if (sb) { const id = sb.closest(".mn-trow").dataset.r; seqOpen = seqOpen === id ? "" : id; const rr = roleById(id); seqDraft = seqOpen ? (rr && rr.seq && rr.seq.length ? rr.seq.filter(memberById) : eligible(id).map(m => m.id)) : []; renderTasks(); return; }
    if (e.target.closest("#mnJfcm")) { if (!confirm("Replace the Friday service tasks with Service Coordinator, Opening Prayer, Bible Reader, Messenger, Lord Supper, Closing Prayer, Temple Keeping, Usher, Cooking and Dishwashing?")) return; const keep = new Set(); roster.froles = fridayRoles(); roster.froles.forEach(r => keep.add(r.id)); roster.members.forEach(m => m.roles = (m.roles || []).filter(x => !x.startsWith("fri-") || keep.has(x))); renderMembers(); renderGrid(); queueSave("roster"); return; }
    const row = e.target.closest(".mn-trow"); if (!row) return; const L = locate(row.dataset.r); if (!L) return; const { arr, i } = L;
    if (e.target.closest("[data-up]") && i > 0) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
    else if (e.target.closest("[data-dn]") && i < arr.length - 1) [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
    else if (e.target.closest("[data-rmrole]")) { if (!confirm(`Delete the task "${arr[i].name}"? Names already scheduled for it will no longer show.`)) return; const id = arr[i].id; arr.splice(i, 1); roster.members.forEach(m => m.roles = (m.roles || []).filter(x => x !== id)); }
    else return;
    renderMembers(); renderGrid(); queueSave("roster");
  });
  $("#mnTaskList").addEventListener("change", e => { const row = e.target.closest(".mn-trow"); const L = row && locate(row.dataset.r); const r = L && L.arr[L.i]; if (r && e.target.matches("[data-merge]")) { r.merge = e.target.checked; queueSave("roster"); } else if (r && e.target.matches("[data-hl]")) { r.hl = e.target.checked; queueSave("roster"); } });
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
  const body = curRoles().map(r => r.type === "text" ? `<tr data-r="${esc(r.id)}" class="txt"><th scope="row">${esc(r.name)}<button type="button" class="mn-same" data-same title="Copy the first filled box to every date">⇉ same for all dates</button></th>${sched.dates.map(d => `<td data-d="${esc(d.id)}"><input class="mn-txt" type="text" value="${esc(((d.text || {})[r.id]) || "")}" aria-label="${esc(r.name)}"></td>`).join("")}</tr>` : `<tr data-r="${esc(r.id)}"${r.hl ? ' class="hl"' : ""}><th scope="row">${esc(r.name)}${seqOf(r.id).length > 1 ? '<button type="button" class="mn-same" data-fillrow title="Continue the rotation along this row from the first filled date">↻ fill row in sequence</button>' : ""}</th>${sched.dates.map(d => {
    const ids = ((d.assign || {})[r.id] || []).filter(memberById);
    const seqAll = seqOf(r.id); const opts = seqAll.filter(m => !ids.includes(m.id));
    const counts = dayIndex.get(d.id) || {};
    return `<td data-d="${esc(d.id)}"><div class="mn-cell">${ids.map(id => `<span class="mn-chip${counts[id] > 1 ? " warn" : ""}" title="${counts[id] > 1 ? "Also scheduled for another task on this date" : ""}">${esc(memberById(id).name)}<button type="button" data-x="${esc(id)}" aria-label="Remove ${esc(memberById(id).name)}">✕</button></span>`).join("")}${opts.length ? `<select aria-label="Add person to ${esc(r.name)}"><option value="">${ids.length ? "＋ add another" : "— choose —"}</option>${opts.map(m => `<option value="${esc(m.id)}">${seqAll.indexOf(m) + 1}. ${esc(m.name)}</option>`).join("")}</select>` : (ids.length ? "" : '<span style="color:#94a3b8;font-size:12px">no one assigned this task</span>')}</div></td>`;
  }).join("")}</tr>`).join("");
  g.innerHTML = head + `<tbody>${body}</tbody>`;
}
function wireGrid() {
  const g = $("#mnGrid");
  g.addEventListener("change", e => {
    const th = e.target.closest("th[data-d]"), td = e.target.closest("td[data-d]");
    if (th) { const d = sched.dates.find(x => x.id === th.dataset.d); if (!d) return;
      if (e.target.type === "date") { if (!e.target.value) return; d.date = e.target.value; }
      else d.label = e.target.value.trim();
      renderGrid(); queueSave("sched"); return; }
    if (td && e.target.classList.contains("mn-txt")) { const d = sched.dates.find(x => x.id === td.dataset.d); const rid = e.target.closest("tr").dataset.r; d.text = d.text || {}; d.text[rid] = e.target.value.trim(); queueSave("sched"); return; }
    if (td && e.target.tagName === "SELECT" && e.target.value) {
      const d = sched.dates.find(x => x.id === td.dataset.d); const rid = e.target.closest("tr").dataset.r;
      d.assign = d.assign || {}; d.auto = d.auto || {}; (d.assign[rid] = d.assign[rid] || []).push(e.target.value); d.auto[rid] = false;
      if (cur.autoSeq !== false && d.assign[rid].length === 1) { const n = propagate(d, rid); if (n) setStatus(`Next ${n} date${n === 1 ? "" : "s"} filled in sequence`); }
      renderGrid(); queueSave("sched");
    }
  });
  g.addEventListener("click", e => {
    const th = e.target.closest("th[data-d]");
    if (th && e.target.closest("[data-rm]")) { if (!confirm("Remove this date and its names from the schedule?")) return; sched.dates = sched.dates.filter(x => x.id !== th.dataset.d); renderGrid(); queueSave("sched"); return; }
    const fr = e.target.closest("[data-fillrow]"); if (fr) { const rid = fr.closest("tr").dataset.r; sortDates(); const d0 = sched.dates.find(d => ((d.assign || {})[rid] || []).filter(memberById).length); if (!d0) { alert("Pick a person on the first date first, then the rest follow the sequence."); return; } const n = propagate(d0, rid); renderGrid(); queueSave("sched"); setStatus(n ? `Filled ${n} date${n === 1 ? "" : "s"} in sequence` : "Row already follows the sequence"); return; }
    const sm = e.target.closest("[data-same]"); if (sm) { const rid = sm.closest("tr").dataset.r; const src = sched.dates.map(d => (d.text || {})[rid]).find(Boolean); if (src) { sched.dates.forEach(d => { d.text = d.text || {}; d.text[rid] = src; }); renderGrid(); queueSave("sched"); } return; }
    const x = e.target.closest("[data-x]"); if (x) { const td = x.closest("td"); const d = sched.dates.find(v => v.id === td.dataset.d); const rid = x.closest("tr").dataset.r; d.assign[rid] = (d.assign[rid] || []).filter(i => i !== x.dataset.x); renderGrid(); queueSave("sched"); }
  });
  $("#mnAddDate").addEventListener("click", () => {
    const last = sched.dates.length ? sched.dates[sched.dates.length - 1].date : monthKey + "-01";
    const base = new Date(last + "T00:00:00"); base.setDate(base.getDate() + 1);
    sched.dates.push({ id: uid8(), date: fmtISO(base), label: "", assign: {} }); renderGrid(); queueSave("sched");
  });
  $("#mnClear").addEventListener("click", () => { if (!confirm("Clear all names for this month? Dates stay.")) return; sched.dates.forEach(d => { d.assign = {}; d.text = {}; }); renderGrid(); queueSave("sched"); });
  $("#mnAuto").addEventListener("click", autoFill);
  $("#mnAddMonthBtn").addEventListener("click", () => { const k = $("#mnAddMonth").value; if (!/^\d{4}-\d{2}$/.test(k)) { alert("Choose a month first."); return; } const have = new Set(sched.dates.map(d => d.date)); mkDates(k, 1).forEach(d => { if (!have.has(d.date)) sched.dates.push(d); }); renderGrid(); queueSave("sched"); });
  $("#mnName").addEventListener("change", e => { cur.name = e.target.value.trim() || "Untitled schedule"; queueSave("sched"); });
  [["#mnTitle", "title"], ["#mnVerse", "verse"], ["#mnCoord", "coord"], ["#mnNote", "note"]].forEach(([sel, k]) => $(sel).addEventListener("change", e => { cur[k] = e.target.value.trim(); queueSave("sched"); }));
  $("#mnPlain").addEventListener("change", e => { cur.plain = e.target.checked; queueSave("sched"); });
  $("#mnAutoSeq").addEventListener("change", e => { cur.autoSeq = e.target.checked; queueSave("sched"); });
  $("#mnLogo").addEventListener("change", e => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return; const img = new Image(); const url = URL.createObjectURL(f);
    img.onload = () => { const k = Math.min(1, 260 / Math.max(img.width, img.height)); const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); roster.logo = c.toDataURL("image/png"); URL.revokeObjectURL(url); $("#mnLogoState").textContent = "Logo added"; queueSave("roster"); };
    img.onerror = () => { URL.revokeObjectURL(url); alert("That picture could not be read."); }; img.src = url; });
  $("#mnLogoClear").addEventListener("click", () => { roster.logo = ""; $("#mnLogoState").textContent = "No logo"; queueSave("roster"); });
  $("#mnChurch").addEventListener("change", e => { roster.church = e.target.value.trim(); queueSave("roster"); });
  $("#mnPrint").addEventListener("click", printSheet);
}
function autoFill() {
  if (!roster.members.length) { alert("Add members and tick their tasks first (Members & tasks tab)."); return; }
  const load = {}; roster.members.forEach(m => load[m.id] = 0);
  sched.dates.forEach(d => Object.values(d.assign || {}).forEach(a => a.forEach(id => { if (id in load) load[id]++; })));
  let filled = 0;
  sched.dates.forEach(d => {
    d.assign = d.assign || {};
    const busy = new Set(); Object.values(d.assign).forEach(a => a.forEach(id => busy.add(id)));
    curRoles().filter(r => r.type !== "text").forEach(r => {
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
const shortDate = iso => { const [y, m, d] = iso.split("-").map(Number); return `${d}-${MON[m - 1]}`; };
async function printSheet() {
  sortDates();
  if (!cur) return; const dates = sched.dates.slice();
  const first = dates[0] ? dates[0].date : monthKey + "-01", last = dates.length ? dates[dates.length - 1].date : first;
  const mlabel = iso => { const [y, m] = iso.split("-").map(Number); return `${MON[m - 1].toUpperCase()} ${y}`; };
  const range = first.slice(0, 7) === last.slice(0, 7) ? mlabel(first) : `${mlabel(first)} – ${mlabel(last)}`;
  const cols = Math.max(1, dates.length), rows = curRoles().length;
  const people = (d, r) => ((d.assign || {})[r.id] || []).map(id => memberById(id)).filter(Boolean).map(x => x.name);
  const textOf = (d, r) => r.type === "text" ? [((d.text || {})[r.id]) || ""].filter(Boolean) : people(d, r);
  // size text to what fits on a single landscape page
  const lines = curRoles().map(r => Math.max(1, ...dates.map(d => textOf(d, r).length)));
  const totalLines = lines.reduce((a, b) => a + b, 0) + 2.5;
  const pf = Math.max(6.5, Math.min(12, Math.min(150 / (totalLines * 1.55) * 2.83 * 0.75, 13.5 - cols * 0.45)));
  const bodyRows = curRoles().map((r, ri) => {
    let tds = "", i = 0;
    while (i < dates.length) {
      const v = textOf(dates[i], r).join("|"); let j = i + 1;
      if (r.merge && v) while (j < dates.length && textOf(dates[j], r).join("|") === v) j++;
      tds += `<td${j - i > 1 ? ` colspan="${j - i}"` : ""}>${textOf(dates[i], r).map(esc).join("<br>")}</td>`; i = j;
    }
    return `<tr class="${r.type === "text" ? "txt" : ""}${r.hl ? " hl" : ""}"><th>${esc(r.name)}</th>${tds}</tr>`;
  }).join("");
  const sheet = $("#mnPrintSheet");
  sheet.className = (cur.plain ? "plain " : "") + (cur.kind === "friday" ? "fri" : "");
  const fri = cur.kind === "friday";
  const logoSrc = roster.logo || "images/jfcm-logo.png";
  const logoImg = `<img class="logo" src="${logoSrc}" alt="">`;
  const banner = fri
    ? `<div class="banner fb">${logoImg}<div class="fbt"><h2>${esc(roster.church || "Church name")}</h2><div class="sub">${esc(cur.title || "Service Schedule")}</div>${cur.verse ? `<div class="verse">${esc(cur.verse)}</div>` : ""}</div></div>`
    : `<div class="banner mb">${logoImg}<div class="fbt"><h2>${esc(roster.church || "Ministry Schedule")}</h2>${cur.title ? `<div class="sub">${esc(cur.title)}</div>` : ""}</div></div>`;
  sheet.innerHTML = `${banner}
   <table style="--pf:${pf.toFixed(2)}pt"><colgroup><col style="width:${fri ? 40 : 36}mm">${dates.map(() => "<col>").join("")}</colgroup>
   <thead><tr><th class="rng">${fri ? "Part of the service" : esc(range)}</th>${dates.map(d => `<th>${esc(shortDate(d.date))}${d.label ? `<small>${esc(d.label)}</small>` : ""}</th>`).join("")}</tr></thead>
   <tbody>${bodyRows}</tbody></table>
   ${cur.note || cur.coord ? `<div class="foot">${cur.note ? `<div class="note">${esc(cur.note)}</div>` : ""}${cur.coord ? `<div class="coord">${esc(cur.coord)}</div>` : ""}</div>` : ""}`;
  sheet.setAttribute("aria-hidden", "false");
  await Promise.all($$("img", sheet).map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  await Promise.all($$("img", sheet).map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  setTimeout(() => window.print(), 80);
}


/* add slide transitions + automatic entrance animations (PptxGenJS has none): fade each group in, one after another */
function animXml(xml, kind) {
  const found = {}; const re = /<p:(sp|pic)>(?:(?!<\/p:\1>)[\s\S])*?<p:cNvPr id="(\d+)" name="anim-(\d+)"/g; let m;
  while ((m = re.exec(xml))) (found[m[3]] = found[m[3]] || []).push({ id: m[2], sp: m[1] === "sp" });
  const keys = Object.keys(found).map(Number).sort((a, b) => a - b); let n = 3, steps = "", bld = "";
  const outer = n++;
  keys.forEach((g, gi) => {
    let eff = "";
    found[g].forEach((t, ti) => {
      const a = n++, b = n++, c = n++;
      eff += `<p:par><p:cTn id="${a}" presetID="10" presetClass="entr" presetSubtype="0" fill="hold"${t.sp ? ' grpId="0"' : ""} nodeType="${ti ? "withEffect" : "afterEffect"}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="${b}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${t.id}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set><p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${c}" dur="600"/><p:tgtEl><p:spTgt spid="${t.id}"/></p:tgtEl></p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par>`;
      if (t.sp) bld += `<p:bldP spid="${t.id}" grpId="0" animBg="1"/>`;
    });
    const w = n++;
    steps += `<p:par><p:cTn id="${w}" fill="hold"><p:stCondLst><p:cond delay="${gi * 450}"/></p:stCondLst><p:childTnLst>${eff}</p:childTnLst></p:cTn></p:par>`;
  });
  const trans = kind === "title" ? '<p:transition spd="slow"><p:fade/></p:transition>' : '<p:transition spd="med"><p:push dir="l"/></p:transition>';
  const timing = keys.length ? `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="${outer}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst>${steps}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>${bld ? `<p:bldLst>${bld}</p:bldLst>` : ""}</p:timing>` : "";
  return xml.replace("</p:sld>", trans + timing + "</p:sld>");
}
async function pptxBlob(pres) {
  if (!window.JSZip) await new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = "js/vendor/jszip.min.js"; sc.onload = res; sc.onerror = () => rej(new Error("Could not load JSZip")); document.head.appendChild(sc); });
  const zip = await window.JSZip.loadAsync(await pres.write({ outputType: "arraybuffer" }));
  const files = Object.keys(zip.files).filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f));
  for (const f of files) { const num = Number(f.match(/slide(\d+)/)[1]); zip.file(f, animXml(await zip.file(f).async("string"), num === 1 ? "title" : "date")); }
  return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
}

/* ---------- Friday service: export PowerPoint (one slide per chosen date) ---------- */
let pptxLib = null;
function loadPptx() { return pptxLib || (pptxLib = new Promise((res, rej) => { if (window.PptxGenJS) return res(window.PptxGenJS); const sc = document.createElement("script"); sc.src = "js/vendor/pptxgen.bundle.js"; sc.onload = () => res(window.PptxGenJS); sc.onerror = () => { pptxLib = null; rej(new Error("Could not load the PowerPoint library (are you offline?)")); }; document.head.appendChild(sc); })); }
function imgData(src) { return new Promise(res => { const i = new Image(); i.onload = () => { const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext("2d").drawImage(i, 0, 0); res({ data: c.toDataURL("image/png"), w: i.naturalWidth, h: i.naturalHeight }); }; i.onerror = () => res(null); i.src = src; }); }
async function buildPptx(ids, opts = {}) {
  const P = await loadPptx(); const pres = new P(); pres.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 in
  const W = 13.33, H = 7.5, G = "1F3D14", G2 = "3F6212", GOLD = "C9A24B", CREAM = "FBF9F2", INK = "1F2A1A", MUTE = "7A8473";
  const logo = await imgData(roster.logo || "images/jfcm-logo.png");
  const logoAt = (sl, x, y, h, on) => { if (logo) sl.addImage({ data: logo.data, x, y, h, w: h * logo.w / logo.h, ...(on ? { objectName: on } : {}) }); };
  const A = g => ({ objectName: "anim-" + g }); // animation group: shapes with the same number appear together
  const ds = sortedDates().filter(d => ids.includes(d.id)); if (!ds.length) throw new Error("Choose at least one date.");
  const CHURCH_FULL = "Jesus First Christian Ministries - Sector 7"; const church = roster.church || CHURCH_FULL, title = cur.title || cur.name || "Friday Service Schedule";
  // title slide
  let s = pres.addSlide(); s.background = { color: G };
  s.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: 0.35, h: H, fill: { color: GOLD }, line: { color: GOLD, width: 0 } });
  if (logo) logoAt(s, 1.1, 1.0, 1.5, "anim-0");
  s.addText(title.toUpperCase(), { x: 1.1, y: 2.9, w: 11, h: 0.5, fontFace: "Calibri", fontSize: 16, charSpacing: 6, color: GOLD, bold: true, margin: 0, ...A(1) });
  s.addText(CHURCH_FULL, { x: 1.1, y: 3.4, w: 11.3, h: 1.3, fontFace: "Georgia", fontSize: 34, color: "FFFFFF", bold: true, margin: 0, valign: "top", fit: "shrink", ...A(2) });
  s.addShape(pres.ShapeType.line, { x: 1.1, y: 4.85, w: 2.2, h: 0, line: { color: GOLD, width: 2 }, ...A(3) });
  const first = ds[0].date, last = ds[ds.length - 1].date; const fmt = iso => longDate(iso).replace(/^\w+,?\s*/, "");
  s.addText(ds.length === 1 ? fmt(first) : `${fmt(first)}  –  ${fmt(last)}`, { x: 1.1, y: 5.05, w: 11, h: 0.5, fontFace: "Calibri", fontSize: 18, color: "DDE6D3", margin: 0, ...A(4) });
  if (cur.verse) s.addText(cur.verse, { x: 1.1, y: 5.8, w: 10.5, h: 0.9, fontFace: "Georgia", italic: true, fontSize: 15, color: "B9C7AC", margin: 0, valign: "top", ...A(5) });
  // section slides: same dark design + same animation as the title slide
  const secSlide = text => {
    const x = pres.addSlide(); x.background = { color: G };
    x.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: 0.35, h: H, fill: { color: GOLD }, line: { color: GOLD, width: 0 } });
    if (logo) logoAt(x, 1.1, 1.0, 1.5, "anim-0");
    x.addText(CHURCH_FULL.toUpperCase(), { x: 1.1, y: 2.9, w: 11, h: 0.5, fontFace: "Calibri", fontSize: 16, charSpacing: 6, color: GOLD, bold: true, margin: 0, ...A(1) });
    x.addText(text, { x: 1.1, y: 3.4, w: 11.3, h: 1.3, fontFace: "Georgia", fontSize: 48, color: "FFFFFF", bold: true, margin: 0, valign: "top", fit: "shrink", ...A(2) });
    x.addShape(pres.ShapeType.line, { x: 1.1, y: 4.85, w: 2.2, h: 0, line: { color: GOLD, width: 2 }, ...A(3) });
  };
  if (opts.extra) { secSlide("Testimony"); secSlide("Service Announcement"); }
  // one slide per date
  const roles = curRoles(); const n = roles.length; const cols = n > 12 ? 3 : 2; const per = Math.ceil(n / cols);
  ds.forEach((d, di) => {
    const sl = pres.addSlide(); sl.background = { color: CREAM };
    sl.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: W, h: 1.55, fill: { color: G }, line: { color: G, width: 0 } });
    sl.addShape(pres.ShapeType.rect, { x: 0, y: 1.55, w: W, h: 0.06, fill: { color: GOLD }, line: { color: GOLD, width: 0 } });
    const [y, m, dd] = d.date.split("-").map(Number); const dt = new Date(y, m - 1, dd);
    sl.addText(dt.toLocaleDateString(undefined, { weekday: "long" }).toUpperCase(), { x: 0.7, y: 0.28, w: 8, h: 0.35, fontFace: "Calibri", fontSize: 14, charSpacing: 6, bold: true, color: GOLD, margin: 0 });
    sl.addText(dt.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }), { x: 0.7, y: 0.62, w: 9, h: 0.75, fontFace: "Georgia", fontSize: 34, bold: true, color: "FFFFFF", margin: 0 });
    if (d.label) sl.addText(d.label, { x: 8.5, y: 0.45, w: 3.2, h: 0.4, fontFace: "Calibri", fontSize: 13, color: "DDE6D3", align: "right", margin: 0 });
    if (logo) logoAt(sl, W - 1.55, 0.2, 1.15);
    const top = 1.95, bottom = H - 0.75, cw = (W - 1.4 - (cols - 1) * 0.5) / cols, rh = Math.min(0.95, (bottom - top) / per);
    roles.forEach((r, i) => {
      const c = Math.floor(i / per), k = i % per; const x = 0.7 + c * (cw + 0.5), yy = top + k * rh;
      const names = r.type === "text" ? [((d.text || {})[r.id]) || ""].filter(Boolean) : ((d.assign || {})[r.id] || []).map(id => memberById(id)).filter(Boolean).map(x => x.name);
      if (r.hl) sl.addShape(pres.ShapeType.rect, { x: x - 0.12, y: yy + 0.04, w: cw + 0.24, h: rh - 0.08, fill: { color: "F6EBC8" }, line: { color: "F6EBC8", width: 0 }, ...A(i + 1) });
      sl.addShape(pres.ShapeType.rect, { x, y: yy + 0.12, w: 0.07, h: rh - 0.26, fill: { color: r.hl ? GOLD : G2 }, line: { color: r.hl ? GOLD : G2, width: 0 }, ...A(i + 1) });
      sl.addText(r.name.toUpperCase(), { x: x + 0.22, y: yy + 0.1, w: cw - 0.3, h: 0.28, fontFace: "Calibri", fontSize: 11, bold: true, charSpacing: 2, color: G2, margin: 0, ...A(i + 1) });
      sl.addText(names.length ? names.join("  ·  ") : "—", { x: x + 0.22, y: yy + 0.36, w: cw - 0.3, h: rh - 0.5, fontFace: "Georgia", fontSize: names.join(" · ").length > 34 ? 15 : 20, bold: !!names.length, color: names.length ? INK : "B5BBAE", margin: 0, valign: "top", fit: "shrink", ...A(i + 1) });
    });
    sl.addText(`${church}  ·  ${title}`, { x: 0.7, y: H - 0.5, w: 9, h: 0.3, fontFace: "Calibri", fontSize: 10, color: MUTE, margin: 0 });
    sl.addText(`${di + 1} / ${ds.length}`, { x: W - 1.7, y: H - 0.5, w: 1, h: 0.3, fontFace: "Calibri", fontSize: 10, color: MUTE, align: "right", margin: 0 });
  });
  if (opts.extra) {
    // BS Groups: real text boxes (editable in PowerPoint), same header design + animation as the date slides
    const rows = parseBs(opts.bs); const sl = pres.addSlide(); sl.background = { color: CREAM };
    sl.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: W, h: 1.55, fill: { color: G }, line: { color: G, width: 0 } });
    sl.addShape(pres.ShapeType.rect, { x: 0, y: 1.55, w: W, h: 0.06, fill: { color: GOLD }, line: { color: GOLD, width: 0 } });
    sl.addText("WEEKLY SCHEDULE", { x: 0.7, y: 0.28, w: 8, h: 0.35, fontFace: "Calibri", fontSize: 14, charSpacing: 6, bold: true, color: GOLD, margin: 0 });
    sl.addText("BS Groups", { x: 0.7, y: 0.62, w: 9, h: 0.75, fontFace: "Georgia", fontSize: 34, bold: true, color: "FFFFFF", margin: 0 });
    if (logo) logoAt(sl, W - 1.55, 0.2, 1.15);
    const top = 1.85, bottom = H - 0.7, rh = Math.min(0.7, (bottom - top) / Math.max(1, rows.length));
    rows.forEach((r, i) => {
      const yy = top + i * rh;
      if (r.note) { sl.addText(r.note, { x: 6.3, y: yy - 0.12, w: 6.4, h: 0.3, fontFace: "Calibri", fontSize: 12, italic: true, color: MUTE, margin: 0, ...A(i + 1) }); return; }
      sl.addShape(pres.ShapeType.rect, { x: 0.7, y: yy + 0.1, w: 0.07, h: rh - 0.2, fill: { color: G2 }, line: { color: G2, width: 0 }, ...A(i + 1) });
      sl.addText(r.name, { x: 0.95, y: yy, w: 5.2, h: rh - 0.04, fontFace: "Georgia", fontSize: 20, bold: true, color: G2, margin: 0, valign: "middle", fit: "shrink", ...A(i + 1) });
      sl.addText(r.when, { x: 6.3, y: yy, w: 6.4, h: rh - 0.04, fontFace: "Calibri", fontSize: 18, color: INK, margin: 0, valign: "middle", fit: "shrink", ...A(i + 1) });
    });
    sl.addText(`${church}  ·  BS Groups`, { x: 0.7, y: H - 0.5, w: 9, h: 0.3, fontFace: "Calibri", fontSize: 10, color: MUTE, margin: 0 });
    ["Prayer Meeting Announcement", "Additional Announcement", "Tithes and Offering", "Closing Prayer"].forEach(secSlide);
  }
  return pres;
}
const BS_DEFAULT = "B.S. AIC | EVERY MONDAY @ 8PM\nB.S. ONLINE | EVERY TUESDAY @ 8PM - ONLINE\nB.S. COUPLES | EVERY WEDNESDAY @ 8PM\nB.S. LADIES & B.S. BACHELOR | EVERY FRIDAY @ 3PM\nB.S. KUMRAH | EVERY FRIDAY @ 3PM\nB.S. MUSIC MINISTRY | EVERY THURSDAY @ 8PM\nCOACHING AND MENTORING | EVERY SATURDAY @ 4AM - ONLINE\nEXCEPT LAST SATURDAY OF THE MONTH";
function parseBs(txt) { // "name | when" per line (a tab or 2+ spaces also work); a line with no separator is a note under the previous row
  return String(txt || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => { const m = l.split(/\t+|\s\|\s|\s{2,}/).map(x => x.trim()).filter(Boolean); return m.length > 1 ? { name: m[0], when: m.slice(1).join(" ") } : { note: l }; });
}
const sortedDates = () => (cur.dates || []).slice().sort((a, b) => a.date.localeCompare(b.date));
function openPptxDialog() {
  if (!cur) return; const ds = sortedDates(); if (!ds.length) { setStatus("Add a date first"); return; }
  const old = $("#mnDlg"); if (old) old.remove();
  const el = document.createElement("div"); el.id = "mnDlg"; el.className = "mn-dlg";
  el.innerHTML = `<div class="box" role="dialog" aria-label="Export PowerPoint"><h3>📽 Export PowerPoint</h3><p>Choose the Fridays to include. Each date becomes one slide listing every task and the people assigned. Everything else is optional.</p>
    <div class="ops"><button type="button" class="mn-btn" data-all>Select all</button><button type="button" class="mn-btn" data-none>None</button></div>
    <div class="lst">${ds.map(d => `<label><input type="checkbox" value="${esc(d.id)}" checked> ${esc(longDate(d.date))}${d.label ? ` <small>${esc(d.label)}</small>` : ""}</label>`).join("")}</div>
    <label class="chk"><input type="checkbox" id="mnXExtra" checked> Also add: Testimony, Service Announcement, BS Groups, Prayer Meeting, Additional Announcement, Tithes and Offering, Closing Prayer</label><label class="mn-bsl">BS Groups (one per line: name | day and time) — saved for next time<textarea id="mnXBs" rows="6">${esc(roster.bsGroups || BS_DEFAULT)}</textarea></label>
    <div class="act"><button type="button" class="mn-btn" data-cancel>Cancel</button><button type="button" class="mn-btn primary" data-go>⬇ Create PowerPoint</button></div></div>`;
  document.body.appendChild(el);
  el.addEventListener("click", async e => {
    if (e.target === el || e.target.closest("[data-cancel]")) return el.remove();
    if (e.target.closest("[data-all]")) $$("input", el).forEach(i => i.checked = true);
    if (e.target.closest("[data-none]")) $$("input", el).forEach(i => i.checked = false);
    if (e.target.closest("[data-go]")) {
      const ids = $$("input:checked", el).map(i => i.value); if (!ids.length) { alert("Choose at least one date."); return; }
      const b = e.target.closest("[data-go]"); b.disabled = true; b.textContent = "Creating…";
      try { const bs = $("#mnXBs", el).value; if (bs.trim() !== (roster.bsGroups || BS_DEFAULT).trim()) { roster.bsGroups = bs; queueSave("roster"); } const pres = await buildPptx(ids, { extra: $("#mnXExtra", el).checked, bs }); const nm = (cur.name || "Friday Service Schedule").replace(/[^\p{L}\p{N} ._-]/gu, "").trim() || "Friday Service Schedule"; const blob = await pptxBlob(pres); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nm + ".pptx"; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); el.remove(); setStatus("PowerPoint created ✓"); }
      catch (err) { b.disabled = false; b.textContent = "⬇ Create PowerPoint"; alert(err.message || "Could not create the PowerPoint."); }
    }
  });
}


/* ---------- Share: pick dates, then send as text or image (phone share sheet -> Messenger / WhatsApp groups, etc.) ---------- */
const CHURCH_FULL_NAME = "Jesus First Christian Ministries - Sector 7";
function cardsToText(cards) {
  return cards.map(c => [c.title + (c.sub ? " — " + c.sub : ""), ...c.sections.flatMap(sec => [(sec.heading ? "\n📅 " + sec.heading : ""), ...sec.rows.map(([k, v]) => v ? `• ${k}: ${v}` : `• ${k}`)])].filter(x => x !== "").join("\n")).join("\n\n————————\n\n");
}
function wrapLines(ctx, text, maxW) { const words = String(text).split(/\s+/); const out = []; let line = ""; words.forEach(w => { const t = line ? line + " " + w : w; if (ctx.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t; }); if (line) out.push(line); return out; }
async function cardToPng(card) {
  const W = 1080, P = 60, logo = await imgData(roster.logo || "images/jfcm-logo.png");
  const c = document.createElement("canvas"); c.width = W; const g = c.getContext("2d");
  // measure first
  const items = []; let y = 250;
  card.sections.forEach(sec => {
    if (sec.heading) { items.push({ t: "h", text: sec.heading, y }); y += 70; }
    sec.rows.forEach(([k, v]) => {
      g.font = "bold 36px Georgia, serif"; const vl = wrapLines(g, v || k, W - P * 2 - 28);
      items.push({ t: "r", k: v ? k : "", lines: vl, y }); y += (v ? 30 : 0) + vl.length * 46 + 30;
    });
    y += 10;
  });
  const H = Math.max(y + 100, 520); c.height = H;
  g.fillStyle = "#FBF9F2"; g.fillRect(0, 0, W, H);
  g.fillStyle = "#1F3D14"; g.fillRect(0, 0, W, 210); g.fillStyle = "#C9A24B"; g.fillRect(0, 210, W, 8);
  g.textBaseline = "alphabetic";
  g.fillStyle = "#C9A24B"; g.font = "bold 24px Calibri, Arial, sans-serif"; g.fillText((card.kicker || "").toUpperCase(), P, 70);
  g.fillStyle = "#fff"; g.font = "bold 54px Georgia, serif"; wrapLines(g, card.title, W - P * 2 - 150).slice(0, 2).forEach((l, i) => g.fillText(l, P, 135 + i * 58));
  if (card.sub) { g.fillStyle = "#DDE6D3"; g.font = "26px Calibri, Arial, sans-serif"; g.fillText(card.sub, P, 196); }
  if (logo) { const lh = 130, lw = lh * logo.w / logo.h; const im = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = logo.data; }); g.drawImage(im, W - P - lw, 40, lw, lh); }
  items.forEach(it => {
    if (it.t === "h") { g.fillStyle = "#F6EBC8"; g.fillRect(P - 14, it.y - 36, W - P * 2 + 28, 56); g.fillStyle = "#1F3D14"; g.font = "bold 30px Georgia, serif"; g.fillText(it.text, P, it.y + 2); return; }
    let yy = it.y; g.fillStyle = "#3F6212"; g.fillRect(P - 14, yy - 28, 7, (it.k ? 30 : 0) + it.lines.length * 46 + 8);
    if (it.k) { g.font = "bold 22px Calibri, Arial, sans-serif"; g.fillStyle = "#3F6212"; g.fillText(it.k.toUpperCase(), P + 8, yy); yy += 38; } else yy += 4;
    g.fillStyle = "#1F2A1A"; g.font = "bold 36px Georgia, serif"; it.lines.forEach((l, i) => g.fillText(l, P + 8, yy + i * 46));
  });
  g.fillStyle = "#7A8473"; g.font = "20px Calibri, Arial, sans-serif"; g.fillText(CHURCH_FULL_NAME, P, H - 40);
  const blob = await new Promise(r => c.toBlob(r, "image/png")); return blob;
}
const fileSafe = t => (String(t).replace(/[^\p{L}\p{N} ._-]/gu, "").trim() || "Schedule");
function openShareDialog(head, options, build) {
  const old = $("#mnDlg"); if (old) old.remove();
  const canShare = typeof navigator.share === "function";
  const el = document.createElement("div"); el.id = "mnDlg"; el.className = "mn-dlg";
  el.innerHTML = `<div class="box" role="dialog" aria-label="Share"><h3>📤 ${esc(head)}</h3><p>Choose the dates to share, then how to send them.</p>
    <div class="ops"><button type="button" class="mn-btn" data-all>Select all</button><button type="button" class="mn-btn" data-none>None</button></div>
    <div class="lst">${options.map(o => `<label><input type="checkbox" value="${esc(o.id)}" ${o.on ? "checked" : ""}> ${esc(o.label)}</label>`).join("")}</div>
    <div class="fmt"><label><input type="radio" name="mnShFmt" value="text" checked> 📝 Text</label><label><input type="radio" name="mnShFmt" value="image"> 🖼 Image</label></div>
    <div class="act"><button type="button" class="mn-btn" data-cancel>Close</button><button type="button" class="mn-btn" data-copy>📋 Copy text</button><button type="button" class="mn-btn" data-dl>⬇ Download image</button>${canShare ? '<button type="button" class="mn-btn primary" data-share>📤 Share…</button>' : ""}</div>
    <p class="msg" style="min-height:1em"></p></div>`;
  document.body.appendChild(el);
  const msg = t => { $(".msg", el).textContent = t; };
  const fmt = () => $("input[name=mnShFmt]:checked", el).value;
  const sync = () => { const im = fmt() === "image"; $("[data-copy]", el).hidden = im; $("[data-dl]", el).hidden = !im; }; sync();
  el.addEventListener("change", sync);
  el.addEventListener("click", async e => {
    if (e.target === el || e.target.closest("[data-cancel]")) return el.remove();
    if (e.target.closest("[data-all]")) return $$(".lst input", el).forEach(i => i.checked = true);
    if (e.target.closest("[data-none]")) return $$(".lst input", el).forEach(i => i.checked = false);
    const act = ["copy", "dl", "share"].find(a => e.target.closest(`[data-${a}]`)); if (!act) return;
    const ids = $$(".lst input:checked", el).map(i => i.value); if (!ids.length) return msg("Choose at least one date.");
    const cards = build(ids); const text = cardsToText(cards); const name = fileSafe(cards[0].title);
    try {
      if (act === "copy") { try { await navigator.clipboard.writeText(text); } catch (_) { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); } msg("Copied ✓ — paste it into your group chat."); return; }
      if (fmt() === "text") { await navigator.share({ title: cards[0].title, text }); msg("Shared ✓"); return; }
      msg("Creating image…"); const files = []; for (let i = 0; i < cards.length; i++) files.push(new File([await cardToPng(cards[i])], `${cards.length > 1 ? fileSafe(cards[i].title) : name}.png`, { type: "image/png" }));
      if (act === "share" && navigator.canShare && navigator.canShare({ files })) { await navigator.share({ files, title: cards[0].title }); msg("Shared ✓"); return; }
      files.forEach((f, i) => setTimeout(() => { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }, i * 350)); msg(act === "share" ? "Your device can't share images directly — downloaded instead." : "Downloaded ✓");
    } catch (err) { msg(err && err.name === "AbortError" ? "" : "Could not share: " + (err.message || err)); }
  });
}
function dateRowsOf(d) { return curRoles().map(r => [r.name, r.type === "text" ? (((d.text || {})[r.id]) || "") : ((d.assign || {})[r.id] || []).map(id => memberById(id)).filter(Boolean).map(x => x.name).join(", ")]).filter(([, v]) => v); }
function shareSchedule() {
  if (!cur) return; const ds = sortedDates(); if (!ds.length) { setStatus("Add a date first"); return; } const today = fmtISO(new Date());
  openShareDialog("Share schedule", ds.map(d => ({ id: d.id, label: longDate(d.date) + (d.label ? " — " + d.label : ""), on: d.date >= today })), ids => ds.filter(d => ids.includes(d.id)).map(d => ({ kicker: roster.church || CHURCH_FULL_NAME, title: longDate(d.date), sub: cur.title || cur.name || "", sections: [{ rows: dateRowsOf(d) }] })));
}
function shareMember(m, rows) {
  const today = fmtISO(new Date()); const keys = []; const by = {};
  rows.forEach(r => { const k = r.date + "|" + r.kind; if (!by[k]) { by[k] = { date: r.date, kind: r.kind, tasks: [] }; keys.push(k); } by[k].tasks.push(r.task); });
  if (!keys.length) { alert("This member has no assignments yet."); return; }
  const head = k => longDate(by[k].date) + " · " + (by[k].kind === "friday" ? "Friday service" : "Music");
  openShareDialog("Share " + m.name + "'s schedule", keys.map(k => ({ id: k, label: head(k) + " — " + by[k].tasks.join(", "), on: by[k].date >= today })), ids => [{ kicker: roster.church || CHURCH_FULL_NAME, title: m.name, sub: "My assignments", sections: keys.filter(k => ids.includes(k)).map(k => ({ heading: head(k), rows: by[k].tasks.map(t => [t, ""]) })) }]);
}

/* ---------- by member: where is each person involved ---------- */
function memberAssignments(id) {
  const rows = []; const rolesById = {}; allRoles().forEach(r => rolesById[r.id] = r.name);
  const all = savedList.slice(); if (cur && !all.some(x => x.id === cur.id)) all.push(cur);
  all.forEach(sc => (sc.id === (cur && cur.id) ? cur : sc).dates.forEach(d => Object.entries(d.assign || {}).forEach(([rid, ids]) => { if ((ids || []).includes(id)) rows.push({ date: d.date, label: d.label || "", sched: sc.name || "Schedule", kind: sc.kind || "music", task: rolesById[rid] || "Task" }); })));
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.task.localeCompare(b.task));
}
const longDate = iso => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }); };
function renderByMember() {
  const sel = $("#mnWho"); const keep = sel.value;
  sel.innerHTML = '<option value="">— choose a member —</option>' + roster.members.slice().sort((a, b) => a.name.localeCompare(b.name)).map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("");
  sel.value = keep; const out = $("#mnWhoOut");
  if (!sel.value) { out.innerHTML = '<div class="mn-empty">Choose a member to see only the dates and tasks where that person is involved — across all saved Music and Friday schedules.</div>'; return; }
  const m = memberById(sel.value); const rows = memberAssignments(sel.value); const today = fmtISO(new Date());
  const up = rows.filter(r => r.date >= today), past = rows.filter(r => r.date < today);
  const tbl = list => list.length ? `<table class="mn-who"><thead><tr><th>Date</th><th>Task</th></tr></thead><tbody>${list.map(r => `<tr><td>${esc(longDate(r.date))}${r.label ? ` <small>${esc(r.label)}</small>` : ""}</td><td><b>${esc(r.task)}</b></td></tr>`).join("")}</tbody></table>` : '<div class="mn-empty">Not scheduled.</div>';
  const col = (kind, title) => {
    const mine = rows.filter(r => r.kind === kind), u = mine.filter(r => r.date >= today), p = mine.filter(r => r.date < today);
    return `<section class="mn-whocol ${kind}"><h3><span class="k ${kind}">${title}</span> <small>${u.length} upcoming</small></h3>` +
      `<h4 class="mn-gh">Upcoming</h4>${tbl(u)}` + (p.length ? `<h4 class="mn-gh">Earlier</h4>${tbl(p)}` : "") + `</section>`;
  };
  out.innerHTML = `<div class="mn-whohead"><h3>${esc(m.name)}</h3><span>${(m.roles || []).length} task${(m.roles || []).length === 1 ? "" : "s"} ticked</span><button type="button" class="mn-btn" id="mnWhoShare">📤 Share</button><button type="button" class="mn-btn" id="mnWhoPrint">🖨 Print</button></div>` +
    `<div class="mn-whogrid">${col("music", "🎵 Music schedule")}${col("friday", "✝ Friday service")}</div>`;
  $("#mnWhoShare").onclick = () => shareMember(m, rows);
  $("#mnWhoPrint").onclick = () => {
    const sh = $("#mnPrintSheet"); sh.className = "who";
    const pc = (kind, title) => { const mine = rows.filter(r => r.kind === kind); const l = mine.filter(r => r.date >= today); return `<div class="pc"><h3>${title}</h3>${tbl(l.length ? l : mine)}</div>`; };
    sh.innerHTML = `<div class="banner"><h2>${esc(m.name)}</h2><div class="sub">${esc(roster.church || "Schedule")} — my assignments</div></div><div class="pcols">${pc("music", "Music schedule")}${pc("friday", "Friday service")}</div>`;
    setTimeout(() => window.print(), 80);
  };
}

/* ---------- boot ---------- */
function isAdminProfile(email, p) { return ADMIN_EMAILS.has(String(email || "").trim().toLowerCase()) || p?.role === "admin" || p?.isAdmin === true || p?.admin === true; }
function wireTabs() {
  $$(".mn-tabs button").forEach(b => b.addEventListener("click", () => { if (b.disabled) return; showTab(b.dataset.tab); }));
}
onAuthStateChanged(auth, async u => {
  const gate = $("#mnGate");
  if (!u) { gate.innerHTML = 'Please <a href="login.html">log in</a> to continue.'; return; }
  user = u;
  let profile = null;
  try { const s = await getDoc(doc(db, "users", u.uid)); profile = s.exists() ? s.data() : null; } catch (_) {}
  if (!isAdminProfile(u.email, profile)) { gate.innerHTML = "The Ministry Schedule is available to administrators only. <br><br><a href='index.html'>← Back to Dashboard</a>"; return; }
  await loadRoster();
  $("#mnChurch").value = roster.church;
  gate.hidden = true; $("#mnApp").hidden = false;
  $("#mnNewStart").value = monthKey; $("#mnAddMonth").value = monthKey;
  $("#mnPptx").addEventListener("click", openPptxDialog); $("#mnShare").addEventListener("click", shareSchedule); $("#mnWho").addEventListener("change", renderByMember); wireTabs(); wireMembers(); wireGrid(); wireSaved(); renderMembers();
  await loadSaved(); showTab("saved");
  window.addEventListener("beforeunload", () => { if (queueSave.dirty && queueSave.dirty.size) flush(); });
});
