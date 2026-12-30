import { auth, db } from "./firebase.js";
import { openDeckDialog } from "./ministry-deck.js";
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
const DEFAULT_PRAYER = [["pm-opening", "Opening Prayer", ""], ["pm-exhortation", "Exhortation", ""], ["pm-worship", "Worship Leader", ""], ["pm-p1", "Pastor, Elder, Ministry Coordinator, Workers", "PRAYER 1"], ["pm-p2", "Friday Service, Congregation, New Souls", "PRAYER 2"], ["pm-p3", "Finance, Tithes and Offering", "PRAYER 3"], ["pm-p4", "BS Groups (Al Safa, Khumra, Ladies, Couples, AIC, Online, Music)", "PRAYER 4"], ["pm-p5", "Ministries (Music, Helps, Evangelism, Transport)", "PRAYER 5"], ["pm-p6", "PH, Saudi, World, Personal", "PRAYER 6"], ["pm-closing", "Closing Prayer", ""]];
const prayerRoles = () => DEFAULT_PRAYER.map(([id, name, tag]) => ({ id, name, tag, type: "person", merge: false, hl: false }));
const PM_TITLE = "Prayer Meeting Schedule - Sector 7", PM_NOTE = "*EVERY MONDAY @ 8:30PM - OPENING PRAYER - EXHORTATION - WORSHIP - MEETING - PRAYER - SUGGESTION & CONCERN - CLOSING PRAYER";
roster.proles = prayerRoles();
const KINDS = { music: { label: "Music ministry", dow: 0, icon: "🎵" }, friday: { label: "Friday service", dow: 5, icon: "✝" }, prayer: { label: "Prayer meeting", dow: 1, icon: "🙏" } };
const kindOf = o => (o && KINDS[o.kind] ? o.kind : "music");
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const customTypes = () => roster.types || [];
/* put the user's own schedule types next to the three built-in ones */
function registerTypes() {
  Object.keys(KINDS).forEach(k => { if (KINDS[k].custom) delete KINDS[k]; });
  customTypes().forEach(t => { KINDS[t.id] = { label: t.label, icon: t.icon || "📌", dow: Number(t.dow) || 0, custom: true }; });
}
let cur = null;              // the schedule being edited: {id,name,title,note,coord,plain,dates:[{id,date,label,assign,text}]}
let sched = { dates: [] };   // alias of cur (kept so grid code reads sched.dates)
let kindView = "music";
const rolesOfKind = k => k === "friday" ? roster.froles : k === "prayer" ? roster.proles : (customTypes().find(t => t.id === k) || roster).roles;
const roleLists = () => [roster.roles, roster.froles, roster.proles, ...customTypes().map(t => t.roles)];
const allRoles = () => [].concat(...roleLists());
const curRoles = () => rolesOfKind(cur && cur.kind);
const locate = id => { for (const arr of roleLists()) { const i = arr.findIndex(r => r.id === id); if (i >= 0) return { arr, i }; } return null; };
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
    if (kinds.includes("roster")) await setDoc(rosterRef(), { church: roster.church, logo: roster.logo || "", roles: roster.roles, froles: roster.froles, proles: roster.proles, types: customTypes(), members: roster.members, bsGroups: roster.bsGroups || "", updatedAtMs: Date.now() }, { merge: true });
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
      if (Array.isArray(d.proles) && d.proles.length) roster.proles = d.proles.map(r => ({ type: "person", merge: false, ...r }));
      if (Array.isArray(d.roles) && d.roles.length) roster.roles = d.roles.map(r => ({ type: "person", merge: false, ...r }));
      if (Array.isArray(d.members)) roster.members = d.members.map(m => ({ ...m, off: Array.isArray(m.off) ? m.off : [] }));
      if (Array.isArray(d.types)) roster.types = d.types.map(t => ({ ...t, roles: (Array.isArray(t.roles) ? t.roles : []).map(r => ({ type: "person", merge: false, ...r })) }));
      registerTypes();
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
const mkDates = (key, n, kind, prevMode) => { const [y, m] = key.split("-").map(Number); const out = []; for (let i = 0; i < n; i++) { const dt = new Date(y, m - 1 + i, 1); const k = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`; sundays(k, (KINDS[kind] || KINDS.music).dow).forEach(d => out.push({ id: uid8(), date: d, label: "", assign: {}, text: {} })); }
  if (kind === "prayer") { let face = prevMode ? prevMode !== "face" : true; out.forEach(d => { d.mode = face ? "face" : "online"; face = !face; }); } return out; };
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
  if (!KINDS[kindView]) kindView = "music";
  const shown = savedList.filter(x => kindOf(x) === kindView);
  renderTypes();
  $("#mnSchName").placeholder = { friday: "Friday Service Schedule 2027", prayer: "Prayer Meeting Schedule 2027", music: "Music Ministry Schedule 2026-2027" }[kindView] || KINDS[kindView].label + " Schedule";
  if (!shown.length) { host.innerHTML = '<div class="mn-empty">No saved schedules in this list yet. Create your first one above — it is saved automatically and will appear here.</div>'; return; }
  host.innerHTML = shown.map(x => { const assigned = (x.dates || []).reduce((n, d) => n + Object.values(d.assign || {}).reduce((a, v) => a + v.length, 0), 0);
    return `<article class="mn-saved" data-id="${esc(x.id)}"><div class="hd"><h3>${esc(x.name || "Untitled schedule")}</h3><span class="rg">${esc(rangeText(x.dates))}</span></div>
    <div class="meta">${(x.dates || []).length} date${(x.dates || []).length === 1 ? "" : "s"} · ${assigned} name${assigned === 1 ? "" : "s"} placed${x.updatedAtMs ? " · edited " + new Date(x.updatedAtMs).toLocaleDateString() : ""}</div>
    <div class="ac"><button type="button" class="mn-btn primary" data-open>✏️ Open / Edit</button><button type="button" class="mn-btn" data-dup>⧉ Duplicate</button><button type="button" class="mn-btn" data-print>🖨 Print</button><button type="button" class="mn-btn danger" data-del>Delete</button></div></article>`; }).join("");
}
function renderTypes() {
  $(".mn-kind").innerHTML = Object.entries(KINDS).map(([k, v]) => `<button type="button" data-kind="${esc(k)}"${k === kindView ? ' class="on"' : ""}>${esc(v.icon)} ${esc(v.label)} <i>${savedList.filter(x => kindOf(x) === k).length}</i></button>`).join("") +
    '<button type="button" class="add" data-addtype>＋ New schedule type</button>' +
    (KINDS[kindView].custom ? '<button type="button" class="add" data-edittype>✏️ Edit type</button><button type="button" class="add" data-deltype>🗑 Delete type</button>' : "");
}
function refreshRoleProg() {
  const sel = $("#mnNewRoleProg"), keep = sel.value;
  sel.innerHTML = Object.entries(KINDS).map(([k, v]) => `<option value="${esc(k)}">${esc(v.label)}</option>`).join("");
  sel.value = KINDS[keep] ? keep : "music";
}
/* add a schedule type, or edit the name / meeting day of one the user made */
function openTypeDialog(type) {
  const old = $("#mnDlg"); if (old) old.remove();
  const el = document.createElement("div"); el.id = "mnDlg"; el.className = "mn-dlg";
  el.innerHTML = `<div class="box" role="dialog" aria-label="Schedule type"><h3>${type ? "✏️ Edit schedule type" : "＋ New schedule type"}</h3>
    <form class="mn-typeform">
      <label class="mn-field">Name<input data-tname maxlength="40" required placeholder="e.g. Youth Fellowship" value="${esc(type ? type.label : "")}"></label>
      <label class="mn-field">Meets every<select data-tday>${DAYS.map((d, i) => `<option value="${i}"${i === (type ? Number(type.dow) : 6) ? " selected" : ""}>${d}</option>`).join("")}</select></label>
      ${type ? "" : `<label class="mn-field">Start with the tasks of<select data-tcopy>${Object.entries(KINDS).map(([k, v]) => `<option value="${esc(k)}">${esc(v.label)}</option>`).join("")}<option value="">No tasks (I will add my own)</option></select></label>`}
      <p class="msg" role="alert"></p>
      <div class="act"><button type="button" class="mn-btn" data-cancel>Cancel</button><button type="submit" class="mn-btn primary">${type ? "Save" : "Add type"}</button></div>
    </form></div>`;
  document.body.appendChild(el);
  $("[data-tname]", el).focus();
  el.addEventListener("click", e => { if (e.target === el || e.target.closest("[data-cancel]")) el.remove(); });
  $("form", el).addEventListener("submit", e => {
    e.preventDefault();
    const label = $("[data-tname]", el).value.trim(); if (!label) return;
    if (Object.entries(KINDS).some(([k, v]) => v.label.toLowerCase() === label.toLowerCase() && !(type && type.id === k))) { $(".msg", el).textContent = "A schedule type with that name already exists."; return; }
    const dow = Number($("[data-tday]", el).value);
    if (type) { type.label = label; type.dow = dow; }
    else {
      const id = "t-" + uid8(), from = $("[data-tcopy]", el).value;
      const roles = (from ? rolesOfKind(from) : []).map(r => {
        const copy = { ...r, id: id + "-" + slug(r.name) + "-" + uid8().slice(0, 3) }; if (r.seq) copy.seq = r.seq.slice();
        roster.members.forEach(m => { if ((m.roles || []).includes(r.id)) m.roles.push(copy.id); }); // same people can do the copied task
        return copy;
      });
      (roster.types = customTypes()).push({ id, label, icon: "📌", dow, roles });
      kindView = id;
    }
    el.remove(); registerTypes(); refreshRoleProg(); renderSaved(); queueSave("roster");
    if (cur && cur.kind === kindView) $("#mnAddMonthLabel").textContent = "Add the " + DAYS[dow] + "s of a month";
  });
}
function deleteType(id) {
  const t = customTypes().find(x => x.id === id); if (!t) return;
  const n = savedList.filter(x => x.kind === id).length;
  if (n) { alert(`"${t.label}" still has ${n} saved schedule${n === 1 ? "" : "s"}. Delete ${n === 1 ? "it" : "them"} first, then delete the type.`); return; }
  if (!confirm(`Delete the schedule type "${t.label}" and its tasks?`)) return;
  const gone = new Set(t.roles.map(r => r.id));
  roster.types = customTypes().filter(x => x.id !== id);
  roster.members.forEach(m => m.roles = (m.roles || []).filter(r => !gone.has(r)));
  kindView = "music"; registerTypes(); refreshRoleProg(); renderSaved(); queueSave("roster");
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
  cur.kind = kindOf(cur); cur.dates.forEach(d => { if (cur.kind === "prayer" && !d.mode) d.mode = "face"; });
  $("#mnEditTab").disabled = false; $("#mnPptx").hidden = cur.kind !== "friday"; $("#mnAddMonthLabel").textContent = "Add the " + DAYS[KINDS[cur.kind].dow] + "s of a month";
  showTab(tab || "sched");
}
async function createSchedule(name, startKey, months) {
  const o = { id: uid8(), kind: kindView, name: name || ({ friday: "Friday Service Schedule", prayer: "Prayer Meeting Schedule", music: "New schedule" }[kindView] || KINDS[kindView].label + " Schedule"), title: kindView === "prayer" ? PM_TITLE : KINDS[kindView].custom ? KINDS[kindView].label + " Schedule" : "", note: kindView === "prayer" ? PM_NOTE : "", coord: "", plain: false, dates: mkDates(startKey, months, kindView), createdAtMs: Date.now(), updatedAtMs: Date.now() };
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
  $(".mn-kind").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.hasAttribute("data-addtype")) openTypeDialog();
    else if (b.hasAttribute("data-edittype")) openTypeDialog(customTypes().find(t => t.id === kindView));
    else if (b.hasAttribute("data-deltype")) deleteType(kindView);
    else { kindView = b.dataset.kind; renderSaved(); }
  });
  $("#mnNewForm").addEventListener("submit", async e => { e.preventDefault(); const k = $("#mnNewStart").value || monthKey; await createSchedule($("#mnSchName").value.trim(), k, Number($("#mnNewMonths").value) || 1); $("#mnSchName").value = ""; });
  $("#mnSavedList").addEventListener("click", async e => {
    const c = e.target.closest(".mn-saved"); if (!c) return; const id = c.dataset.id; const x = savedList.find(v => v.id === id); if (!x) return;
    if (e.target.closest("[data-open]")) await openSchedule(x);
    else if (e.target.closest("[data-dup]")) await duplicateSchedule(id);
    else if (e.target.closest("[data-del]")) await deleteSchedule(id);
    else if (e.target.closest("[data-print]")) { await openSchedule(x, "sched"); openPrintDialog(); }
  });
  $("#mnEditTab").addEventListener("click", e => { if (!cur) e.stopImmediatePropagation(); });
  $("#mnSaveNow").addEventListener("click", async () => { if (!cur) return; queueSave("sched"); queueSave("roster"); clearTimeout(saveTimer); await flush(); const i = savedList.findIndex(v => v.id === cur.id); const snap = JSON.parse(JSON.stringify(cur)); if (i >= 0) savedList[i] = snap; else savedList.unshift(snap); });
  $("#mnSaveCopy").addEventListener("click", async () => { if (!cur) return; await persistNow(); const i = savedList.findIndex(v => v.id === cur.id); if (i >= 0) savedList[i] = JSON.parse(JSON.stringify(cur)); else savedList.unshift(JSON.parse(JSON.stringify(cur))); await duplicateSchedule(cur.id); });
  $("#mnBackList").addEventListener("click", async () => { await persistNow(); if (cur) { const i = savedList.findIndex(v => v.id === cur.id); const snap = JSON.parse(JSON.stringify(cur)); if (i >= 0) savedList[i] = snap; else savedList.unshift(snap); savedList.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0)); } showTab("saved"); });
}

/* ---------- members ---------- */
const memberById = id => roster.members.find(m => m.id === id);
/* vacation / unavailable dates: m.off = [{id, from, to, note}] (ISO dates, inclusive) */
const offRange = (m, iso) => m && (m.off || []).find(o => o.from && iso >= o.from && iso <= (o.to || o.from));
const isOff = (id, iso) => !!offRange(memberById(id), iso);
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
    const idx = seq.findIndex(m => m.id === prev); let next = null, step = 1; // next person in the order who is not on vacation that day
    for (; step <= seq.length; step++) { const c = seq[(idx + step + seq.length) % seq.length]; if (c && !isOff(c.id, d.date)) { next = c; break; } }
    if (!next) { d.assign[rid] = []; continue; }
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
  const grp = (title, arr, pm) => `<h4 class="mn-gh">${title}</h4>` + arr.map((r, i) => `<div class="mn-trow" data-r="${esc(r.id)}">${pm ? `<input class="tg" data-tag value="${esc(r.tag || "")}" placeholder="Label" aria-label="Label shown before the task (e.g. PRAYER 1)">` : ""}<span class="nm">${esc(r.name)}</span><span class="ty">${r.type === "text" ? "text" : "people"}</span><label class="mg"><input type="checkbox" data-merge ${r.merge ? "checked" : ""}> Merge</label><label class="mg"><input type="checkbox" data-hl ${r.hl ? "checked" : ""}> Highlight</label><button type="button" class="mn-btn" data-up ${i === 0 ? "disabled" : ""} aria-label="Move up">▲</button><button type="button" class="mn-btn" data-dn ${i === arr.length - 1 ? "disabled" : ""} aria-label="Move down">▼</button><button type="button" class="mn-btn" data-seq aria-label="Edit sequence">${r.type === "text" ? "" : ((r.seq || []).length ? "⇅ Edit sequence" : "⇅ Create sequence")}</button><button type="button" class="mn-btn danger" data-rmrole aria-label="Delete task">✕</button></div>${r.type !== "text" && (r.seq || []).length && seqOpen !== r.id ? `<div class="mn-seqsum">⇅ ${(r.seq || []).map(id => memberById(id)).filter(Boolean).map(m => esc(m.name)).join(" → ")} <small>(then repeats)</small></div>` : ""}${seqOpen === r.id && r.type !== "text" ? seqEditor(r) : ""}`).join("");
  host.innerHTML = grp("🎵 Music ministry tasks", roster.roles) + grp("✝ Friday service tasks", roster.froles) + grp("🙏 Prayer meeting tasks", roster.proles, true) + customTypes().map(t => grp("📌 " + esc(t.label) + " tasks", t.roles)).join("") + '<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="mn-btn" id="mnJfcm">↺ Use the Jesus First Friday format</button><button type="button" class="mn-btn" id="mnPmFmt">↺ Use the Prayer meeting format</button></div>';
}
let selMember = "";
const initial = n => (String(n || "?").trim()[0] || "?").toUpperCase();
const dShort = iso => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MON[m - 1]} ${y}`; };
const offText = o => (o.to && o.to !== o.from) ? `${dShort(o.from)} → ${dShort(o.to)}` : dShort(o.from);
function renderMembers() {
  renderTasks();
  const host = $("#mnMemberList"), det = $("#mnMemberDetail"); if (!host || !det) return;
  const q = ($("#mnMemberQ").value || "").trim().toLowerCase(), today = fmtISO(new Date());
  const all = roster.members.slice().sort((a, b) => a.name.localeCompare(b.name));
  if (!all.length) { host.innerHTML = '<div class="mn-empty">No members yet. Type a name above and press “Add member”.</div>'; det.innerHTML = ""; return; }
  if (!selMember || !memberById(selMember)) selMember = all[0].id;
  const list = all.filter(m => !q || m.name.toLowerCase().includes(q));
  host.innerHTML = list.map(m => { const away = offRange(m, today), soon = !away && (m.off || []).some(o => (o.to || o.from) >= today); const n = (m.roles || []).length;
    return `<button type="button" class="mn-mrow${m.id === selMember ? " on" : ""}" data-id="${esc(m.id)}"><span class="av">${esc(initial(m.name))}</span><span class="tx"><b>${esc(m.name)}</b><small>${n} task${n === 1 ? "" : "s"}${m.phone ? " · " + esc(m.phone) : ""}</small></span>${away ? '<span class="bd away">🌴 Away</span>' : soon ? '<span class="bd soon" title="Has vacation dates coming up">🌴</span>' : ""}</button>`; }).join("") || '<div class="mn-empty">No one matches.</div>';
  const m = memberById(selMember); const mine = memberAssignments(m.id);
  const groups = [["🎵 Music ministry", roster.roles], ["✝ Friday service", roster.froles], ["🙏 Prayer meeting", roster.proles], ...customTypes().map(t => ["📌 " + esc(t.label), t.roles])];
  det.innerHTML = `<div class="mn-md" data-id="${esc(m.id)}">
    <div class="hd"><span class="av big">${esc(initial(m.name))}</span><div><h3>${esc(m.name)}</h3><small>${(m.roles || []).length} task${(m.roles || []).length === 1 ? "" : "s"} · ${(m.off || []).length} vacation period${(m.off || []).length === 1 ? "" : "s"}</small></div></div>
    <section><h4><i>1</i> Details</h4><div class="two"><label>Name<input class="nm" value="${esc(m.name)}"></label><label>Phone <small>(optional)</small><input class="phone" value="${esc(m.phone || "")}" placeholder="+966…"></label></div></section>
    <section><h4><i>2</i> Tasks this person can do</h4><p class="mn-hint">Tap a task to switch it on or off. Only switched-on tasks appear in this person’s list on the schedule.</p>
      ${groups.map(([t, arr]) => `<div class="mn-tg">${t}</div><div class="mn-tasks">${arr.filter(r => r.type !== "text").map(r => `<button type="button" class="mn-task" data-role="${esc(r.id)}" aria-pressed="${(m.roles || []).includes(r.id)}">${esc(r.tag ? r.tag + " · " : "")}${esc(r.name)}</button>`).join("")}</div>`).join("")}</section>
    <section><h4><i>3</i> 🌴 Vacation / not available</h4><p class="mn-hint">Add the dates this person is away. On those dates they cannot be chosen, and Auto-fill and the rotation skip them.</p>
      ${(m.off || []).length ? `<div class="mn-offlist">${(m.off || []).map(o => { const hit = mine.filter(r => r.date >= o.from && r.date <= (o.to || o.from)).length; return `<div class="of" data-oid="${esc(o.id)}"><span class="rg">🌴 ${esc(offText(o))}</span>${o.note ? `<span class="nt">${esc(o.note)}</span>` : ""}${hit ? `<span class="wn" title="Already scheduled on these dates — change those boxes">⚠ scheduled on ${hit} of these dates</span>` : ""}<button type="button" class="mn-btn danger" data-offdel aria-label="Remove vacation">✕</button></div>`; }).join("")}</div>` : '<div class="mn-empty slim">No vacation dates.</div>'}
      <div class="mn-offadd"><label>From<input type="date" data-offfrom></label><label>To <small>(same day if empty)</small><input type="date" data-offto></label><label class="grow">Note <small>(optional)</small><input data-offnote placeholder="e.g. Annual leave"></label><button type="button" class="mn-btn primary" data-offadd>＋ Add vacation</button></div></section>
    <div class="danger"><button type="button" class="mn-btn danger" data-del>Remove this member</button></div></div>`;
}
function wireMembers() {
  $("#mnAddForm").addEventListener("submit", e => {
    e.preventDefault(); const name = $("#mnNewName").value.trim(); if (!name) return;
    const nm = { id: uid8(), name, phone: $("#mnNewPhone").value.trim(), roles: [], off: [] }; roster.members.push(nm); selMember = nm.id; $("#mnMemberQ").value = "";
    $("#mnNewName").value = ""; $("#mnNewPhone").value = ""; renderMembers(); queueSave("roster"); $("#mnNewName").focus();
  });
  $("#mnRoleForm").addEventListener("submit", e => {
    e.preventDefault(); const name = $("#mnNewRole").value.trim(); if (!name) return;
    const prog = $("#mnNewRoleProg").value; const arr = rolesOfKind(prog); const pre = prog === "friday" ? "fri-" : prog === "prayer" ? "pm-" : "";
    if (arr.some(r => r.name.toLowerCase() === name.toLowerCase())) { alert("That task already exists."); return; }
    let id = pre + slug(name); while (allRoles().some(r => r.id === id)) id += "-" + uid8().slice(0, 3);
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
    if (e.target.closest("#mnPmFmt")) { if (!confirm("Replace the Prayer meeting tasks with Opening Prayer, Exhortation, Worship Leader, Prayer 1 to 6 and Closing Prayer?")) return; roster.proles = prayerRoles(); const keep = new Set(roster.proles.map(r => r.id)); roster.members.forEach(m => m.roles = (m.roles || []).filter(x => !x.startsWith("pm-") || keep.has(x))); renderMembers(); renderGrid(); queueSave("roster"); return; }
    if (e.target.closest("#mnJfcm")) { if (!confirm("Replace the Friday service tasks with Service Coordinator, Opening Prayer, Bible Reader, Messenger, Lord Supper, Closing Prayer, Temple Keeping, Usher, Cooking and Dishwashing?")) return; const keep = new Set(); roster.froles = fridayRoles(); roster.froles.forEach(r => keep.add(r.id)); roster.members.forEach(m => m.roles = (m.roles || []).filter(x => !x.startsWith("fri-") || keep.has(x))); renderMembers(); renderGrid(); queueSave("roster"); return; }
    const row = e.target.closest(".mn-trow"); if (!row) return; const L = locate(row.dataset.r); if (!L) return; const { arr, i } = L;
    if (e.target.closest("[data-up]") && i > 0) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
    else if (e.target.closest("[data-dn]") && i < arr.length - 1) [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
    else if (e.target.closest("[data-rmrole]")) { if (!confirm(`Delete the task "${arr[i].name}"? Names already scheduled for it will no longer show.`)) return; const id = arr[i].id; arr.splice(i, 1); roster.members.forEach(m => m.roles = (m.roles || []).filter(x => x !== id)); }
    else return;
    renderMembers(); renderGrid(); queueSave("roster");
  });
  $("#mnTaskList").addEventListener("change", e => { const row = e.target.closest(".mn-trow"); const L = row && locate(row.dataset.r); const r = L && L.arr[L.i]; if (r && e.target.matches("[data-tag]")) { r.tag = e.target.value.trim(); queueSave("roster"); }
    else if (r && e.target.matches("[data-merge]")) { r.merge = e.target.checked; queueSave("roster"); } else if (r && e.target.matches("[data-hl]")) { r.hl = e.target.checked; queueSave("roster"); } });
  $("#mnMemberQ").addEventListener("input", renderMembers);
  $("#mnMemberList").addEventListener("click", e => { const r = e.target.closest(".mn-mrow"); if (!r) return; selMember = r.dataset.id; renderMembers(); });
  const det = $("#mnMemberDetail");
  det.addEventListener("click", e => {
    const card = e.target.closest(".mn-md"); if (!card) return; const m = memberById(card.dataset.id); if (!m) return;
    const t = e.target.closest(".mn-task");
    if (t) { const r = t.dataset.role; m.roles = m.roles || []; const i = m.roles.indexOf(r); if (i >= 0) m.roles.splice(i, 1); else m.roles.push(r); renderMembers(); renderGrid(); queueSave("roster"); return; }
    if (e.target.closest("[data-offadd]")) {
      let f = $("[data-offfrom]", card).value, to = $("[data-offto]", card).value || f; if (!f) { alert("Choose the first day of the vacation."); return; } if (to < f) [f, to] = [to, f];
      m.off = m.off || []; m.off.push({ id: uid8(), from: f, to, note: $("[data-offnote]", card).value.trim() }); m.off.sort((a, b) => a.from.localeCompare(b.from));
      renderMembers(); renderGrid(); queueSave("roster"); setStatus("Vacation added ✓"); return; }
    const od = e.target.closest("[data-offdel]"); if (od) { const id = od.closest(".of").dataset.oid; m.off = (m.off || []).filter(o => o.id !== id); renderMembers(); renderGrid(); queueSave("roster"); return; }
    if (e.target.closest("[data-del]")) {
      if (!confirm(`Remove ${m.name}? They will also be removed from the schedules you have already made.`)) return;
      roster.members = roster.members.filter(x => x.id !== m.id); selMember = ""; renderMembers(); queueSave("roster");
      removeEverywhere(m.id);
    }
  });
  det.addEventListener("change", e => {
    const card = e.target.closest(".mn-md"); const m = card && memberById(card.dataset.id); if (!m) return;
    if (e.target.classList.contains("nm")) { m.name = e.target.value.trim() || m.name; e.target.value = m.name; renderMembers(); renderGrid(); }
    else if (e.target.classList.contains("phone")) { m.phone = e.target.value.trim(); renderMembers(); }
    else return;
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
  const head = `<thead><tr><th>Task</th>${sched.dates.map(d => `<th data-d="${esc(d.id)}"><div class="mn-dh"><input type="date" value="${esc(d.date)}" aria-label="Date">${cur.kind === "prayer" ? `<select class="mode" aria-label="Face to face or online"><option value="face" ${d.mode !== "online" ? "selected" : ""}>Face to face</option><option value="online" ${d.mode === "online" ? "selected" : ""}>Online</option></select>` : ""}<input type="text" value="${esc(d.label || "")}" placeholder="${cur.kind === "prayer" ? "Note (optional)" : "Service (e.g. 9 AM)"}" aria-label="Label"><button type="button" class="x" data-rm>Remove date</button></div></th>`).join("")}</tr></thead>`;
  const body = curRoles().map(r => r.type === "text" ? `<tr data-r="${esc(r.id)}" class="txt"><th scope="row">${esc(r.name)}<button type="button" class="mn-same" data-same title="Copy the first filled box to every date">⇉ same for all dates</button></th>${sched.dates.map(d => `<td data-d="${esc(d.id)}"><input class="mn-txt" type="text" value="${esc(((d.text || {})[r.id]) || "")}" aria-label="${esc(r.name)}"></td>`).join("")}</tr>` : `<tr data-r="${esc(r.id)}"${r.hl ? ' class="hl"' : ""}><th scope="row">${esc(r.name)}${seqOf(r.id).length > 1 ? '<button type="button" class="mn-same" data-fillrow title="Continue the rotation along this row from the first filled date">↻ fill row in sequence</button>' : ""}</th>${sched.dates.map(d => {
    const ids = ((d.assign || {})[r.id] || []).filter(memberById);
    const seqAll = seqOf(r.id); const opts = seqAll.filter(m => !ids.includes(m.id) && !isOff(m.id, d.date)); const away = seqAll.filter(m => !ids.includes(m.id) && isOff(m.id, d.date));
    const counts = dayIndex.get(d.id) || {};
    return `<td data-d="${esc(d.id)}"><div class="mn-cell">${ids.map(id => `<span class="mn-chip${isOff(id, d.date) ? " off" : counts[id] > 1 ? " warn" : ""}" title="${isOff(id, d.date) ? "On vacation on this date" : counts[id] > 1 ? "Also scheduled for another task on this date" : ""}">${isOff(id, d.date) ? "🌴 " : ""}${esc(memberById(id).name)}<button type="button" data-x="${esc(id)}" aria-label="Remove ${esc(memberById(id).name)}">✕</button></span>`).join("")}${opts.length || away.length ? `<select aria-label="Add person to ${esc(r.name)}"><option value="">${ids.length ? "＋ add another" : "— choose —"}</option>${opts.map(m => `<option value="${esc(m.id)}">${seqAll.indexOf(m) + 1}. ${esc(m.name)}</option>`).join("")}${away.map(m => `<option value="${esc(m.id)}" disabled>🌴 ${esc(m.name)} (on vacation)</option>`).join("")}</select>` : (ids.length ? "" : '<span style="color:#94a3b8;font-size:12px">no one assigned this task</span>')}</div></td>`;
  }).join("")}</tr>`).join("");
  g.innerHTML = head + `<tbody>${body}</tbody>`;
}
function wireGrid() {
  const g = $("#mnGrid");
  g.addEventListener("change", e => {
    const th = e.target.closest("th[data-d]"), td = e.target.closest("td[data-d]");
    if (th) { const d = sched.dates.find(x => x.id === th.dataset.d); if (!d) return;
      if (e.target.type === "date") { if (!e.target.value) return; d.date = e.target.value; }
      else if (e.target.classList.contains("mode")) d.mode = e.target.value;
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
    const base = new Date(last + "T00:00:00"); base.setDate(base.getDate() + (cur.kind === "music" ? 1 : 7)); const lm = (sched.dates[sched.dates.length - 1] || {}).mode;
    sched.dates.push({ id: uid8(), date: fmtISO(base), label: "", assign: {}, ...(cur.kind === "prayer" ? { mode: lm === "face" ? "online" : "face" } : {}) }); renderGrid(); queueSave("sched");
  });
  $("#mnClear").addEventListener("click", () => { if (!confirm("Clear all names for this month? Dates stay.")) return; sched.dates.forEach(d => { d.assign = {}; d.text = {}; }); renderGrid(); queueSave("sched"); });
  $("#mnAuto").addEventListener("click", autoFill);
  $("#mnAddMonthBtn").addEventListener("click", () => { const k = $("#mnAddMonth").value; if (!/^\d{4}-\d{2}$/.test(k)) { alert("Choose a month first."); return; } sortDates(); const have = new Set(sched.dates.map(d => d.date)); const lastMode = (sched.dates[sched.dates.length - 1] || {}).mode; mkDates(k, 1, cur.kind, lastMode).forEach(d => { if (!have.has(d.date)) sched.dates.push(d); }); renderGrid(); queueSave("sched"); });
  $("#mnName").addEventListener("change", e => { cur.name = e.target.value.trim() || "Untitled schedule"; queueSave("sched"); });
  [["#mnTitle", "title"], ["#mnVerse", "verse"], ["#mnCoord", "coord"], ["#mnNote", "note"]].forEach(([sel, k]) => $(sel).addEventListener("change", e => { cur[k] = e.target.value.trim(); queueSave("sched"); }));
  $("#mnPlain").addEventListener("change", e => { cur.plain = e.target.checked; queueSave("sched"); });
  $("#mnAutoSeq").addEventListener("change", e => { cur.autoSeq = e.target.checked; queueSave("sched"); });
  $("#mnLogo").addEventListener("change", e => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return; const img = new Image(); const url = URL.createObjectURL(f);
    img.onload = () => { const k = Math.min(1, 260 / Math.max(img.width, img.height)); const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); roster.logo = c.toDataURL("image/png"); URL.revokeObjectURL(url); $("#mnLogoState").textContent = "Logo added"; queueSave("roster"); };
    img.onerror = () => { URL.revokeObjectURL(url); alert("That picture could not be read."); }; img.src = url; });
  $("#mnLogoClear").addEventListener("click", () => { roster.logo = ""; $("#mnLogoState").textContent = "No logo"; queueSave("roster"); });
  $("#mnChurch").addEventListener("change", e => { roster.church = e.target.value.trim(); queueSave("roster"); });
  $("#mnPrint").addEventListener("click", openPrintDialog);
}
function autoFill() {
  if (!roster.members.length) { alert("Add members and tick their tasks first (Members & tasks tab)."); return; }
  const load = {}; roster.members.forEach(m => load[m.id] = 0);
  sched.dates.forEach(d => Object.values(d.assign || {}).forEach(a => a.forEach(id => { if (id in load) load[id]++; })));
  let filled = 0; sortDates();
  const people = curRoles().filter(r => r.type !== "text");
  sched.dates.forEach((d, j) => {
    d.assign = d.assign || {};
    const busy = new Set(); Object.values(d.assign).forEach(a => a.forEach(id => busy.add(id)));
    people.forEach((r, k) => {
      if ((d.assign[r.id] || []).filter(memberById).length) return;
      const here = eligible(r.id).filter(m => !isOff(m.id, d.date)); // people on vacation are never picked
      let pick = null;
      if (cur.kind === "prayer") { // like the reference sheet: everyone takes turns in order, each prayer row one step ahead of the one above
        const seq = seqOf(r.id).filter(m => !isOff(m.id, d.date)); const n = seq.length;
        for (let t = 0; t < n && !pick; t++) { const c = seq[(j + k + t) % n]; if (!busy.has(c.id)) pick = c; }
        if (!pick && n) pick = seq[(j + k) % n];
      } else {
        let pool = here.filter(m => !busy.has(m.id)).sort((a, b) => load[a.id] - load[b.id] || a.name.localeCompare(b.name));
        if (!pool.length) pool = here.sort((a, b) => load[a.id] - load[b.id] || a.name.localeCompare(b.name)); // nobody free: allow double duty (shown in yellow)
        pick = pool[0];
      }
      if (!pick) return;
      d.assign[r.id] = [pick.id]; busy.add(pick.id); load[pick.id]++; filled++;
    });
  });
  renderGrid(); queueSave("sched");
  setStatus(filled ? `Filled ${filled} box${filled === 1 ? "" : "es"}` : "Nothing to fill");
}

/* ---------- print (one page) ---------- */
const shortDate = iso => { const [y, m, d] = iso.split("-").map(Number); return `${d}-${MON[m - 1]}`; };
async function printSheet(ids, asPdf) {
  sortDates();
  if (!cur) return; const dates = sched.dates.filter(d => !ids || ids.includes(d.id)); if (!dates.length) return;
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
  const pm = cur.kind === "prayer", fri = cur.kind === "friday" || pm;
  sheet.className = (cur.plain ? "plain " : "") + (pm ? "fri pm" : fri ? "fri" : "");
  const logoSrc = roster.logo || "images/jfcm-logo.png";
  const logoImg = `<img class="logo" src="${logoSrc}" alt="">`;
  const banner = fri
    ? `<div class="banner fb">${logoImg}<div class="fbt"><h2>${esc(roster.church || "Jesus First Christian Ministries")}</h2><div class="sub">${esc(cur.title || (pm ? PM_TITLE : "Service Schedule"))}</div>${cur.verse ? `<div class="verse">${esc(cur.verse)}</div>` : ""}</div></div>`
    : `<div class="banner mb">${logoImg}<div class="fbt"><h2>${esc(roster.church || "Ministry Schedule")}</h2>${cur.title ? `<div class="sub">${esc(cur.title)}</div>` : ""}</div></div>`;
  sheet.innerHTML = `${banner}
   <table style="--pf:${pf.toFixed(2)}pt"><colgroup>${pm ? '<col style="width:17mm"><col style="width:50mm">' : `<col style="width:${fri ? 40 : 36}mm">`}${dates.map(() => "<col>").join("")}</colgroup>
   ${pm ? pmHead(dates) : `<thead><tr><th class="rng">${fri ? "Part of the service" : esc(range)}</th>${dates.map(d => `<th>${esc(shortDate(d.date))}${d.label ? `<small>${esc(d.label)}</small>` : ""}</th>`).join("")}</tr></thead>`}
   <tbody>${pm ? pmBody(dates, textOf) : bodyRows}</tbody></table>
   ${cur.note || cur.coord ? `<div class="foot">${cur.note ? `<div class="note">${esc(cur.note)}</div>` : ""}${cur.coord ? `<div class="coord">${esc(cur.coord)}</div>` : ""}</div>` : ""}`;
  sheet.setAttribute("aria-hidden", "false");
  await Promise.all($$("img", sheet).map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  await Promise.all($$("img", sheet).map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  const oldTitle = document.title; if (asPdf) document.title = fileSafe(cur.name || "Schedule"); window.addEventListener("afterprint", () => { document.title = oldTitle; }, { once: true });
  setTimeout(() => window.print(), 80);
}
const pmDate = iso => { const [y, m, d] = iso.split("-").map(Number); return `${MON[m - 1].toUpperCase()} ${d}`; };
function pmHead(dates) {
  const c = d => d.mode === "online" ? "m-online" : "m-face";
  return `<thead><tr><th class="pt" colspan="2" rowspan="2">Part of the service</th>${dates.map(d => `<th class="${c(d)}">${esc(pmDate(d.date))}${d.label ? `<small>${esc(d.label)}</small>` : ""}</th>`).join("")}</tr><tr>${dates.map(d => `<th class="${c(d)} mm">${d.mode === "online" ? "Online" : "Face to face"}</th>`).join("")}</tr></thead>`;
}
function pmBody(dates, textOf) { return curRoles().map(r => `<tr class="${r.hl ? "hl" : ""}">${r.tag ? `<th class="tg">${esc(r.tag)}</th><th class="tp">${esc(r.name)}</th>` : `<th class="tp" colspan="2">${esc(r.name)}</th>`}${dates.map(d => `<td>${textOf(d, r).map(esc).join("<br>")}</td>`).join("")}</tr>`).join(""); }
/* choose which dates to print / export */
function openPrintDialog() {
  if (!cur) return; sortDates(); if (!sched.dates.length) { setStatus("Add a date first"); return; }
  const old = $("#mnDlg"); if (old) old.remove(); const today = fmtISO(new Date());
  const el = document.createElement("div"); el.id = "mnDlg"; el.className = "mn-dlg";
  const months = [...new Set(sched.dates.map(d => d.date.slice(0, 7)))];
  const mlab = k => { const [y, m] = k.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short", year: "numeric" }); };
  el.innerHTML = `<div class="box" role="dialog" aria-label="Print or export"><h3>🖨 Print or export</h3><p>Choose the dates to include. The sheet is sized to fit on one page.</p>
    <div class="ops"><button type="button" class="mn-btn" data-all>All</button><button type="button" class="mn-btn" data-none>None</button><button type="button" class="mn-btn" data-up>Upcoming</button>${months.length > 1 ? months.map(k => `<button type="button" class="mn-btn" data-mon="${k}">${esc(mlab(k))}</button>`).join("") : ""}</div>
    <div class="lst">${sched.dates.map(d => `<label><input type="checkbox" value="${esc(d.id)}" data-date="${esc(d.date)}" checked> ${esc(longDate(d.date))}${cur.kind === "prayer" ? ` <small>${d.mode === "online" ? "Online" : "Face to face"}</small>` : ""}${d.label ? ` <small>${esc(d.label)}</small>` : ""}</label>`).join("")}</div>
    <p class="msg" style="min-height:1em;font-size:12px;color:#64748b"></p>
    <div class="act"><button type="button" class="mn-btn" data-cancel>Cancel</button><button type="button" class="mn-btn" data-pdf title="Opens the print window — choose “Save as PDF” as the printer">📄 Export PDF</button><button type="button" class="mn-btn primary" data-print>🖨 Print</button></div></div>`;
  document.body.appendChild(el);
  const boxes = () => $$(".lst input", el), count = () => { $(".msg", el).textContent = `${boxes().filter(i => i.checked).length} of ${boxes().length} dates selected`; }; count();
  el.addEventListener("change", count);
  el.addEventListener("click", e => {
    if (e.target === el || e.target.closest("[data-cancel]")) return el.remove();
    if (e.target.closest("[data-all]")) { boxes().forEach(i => i.checked = true); return count(); }
    if (e.target.closest("[data-none]")) { boxes().forEach(i => i.checked = false); return count(); }
    if (e.target.closest("[data-up]")) { boxes().forEach(i => i.checked = i.dataset.date >= today); return count(); }
    const mo = e.target.closest("[data-mon]"); if (mo) { boxes().forEach(i => i.checked = i.dataset.date.startsWith(mo.dataset.mon)); return count(); }
    const go = e.target.closest("[data-print],[data-pdf]"); if (!go) return;
    const ids = boxes().filter(i => i.checked).map(i => i.value); if (!ids.length) { $(".msg", el).textContent = "Choose at least one date."; return; }
    const pdf = go.hasAttribute("data-pdf"); el.remove(); printSheet(ids, pdf);
  });
}


/* ---------- Friday service: PowerPoint (slide model, editable preview and export live in ministry-deck.js) ---------- */
function imgData(src) { return new Promise(res => { const i = new Image(); i.onload = () => { const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext("2d").drawImage(i, 0, 0); res({ data: c.toDataURL("image/png"), w: i.naturalWidth, h: i.naturalHeight }); }; i.onerror = () => res(null); i.src = src; }); }
const sortedDates = () => (cur.dates || []).slice().sort((a, b) => a.date.localeCompare(b.date));
function openPptxDialog() { openDeckDialog({ getCur: () => cur, getRoster: () => roster, curRoles, memberById, sortedDates, longDate, esc, $, $$, setStatus, queueSave, imgData }); }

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
  const items = []; let y = 262;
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
  openShareDialog("Share schedule", ds.map(d => ({ id: d.id, label: longDate(d.date) + (d.label ? " — " + d.label : ""), on: d.date >= today })), ids => ds.filter(d => ids.includes(d.id)).map(d => ({ kicker: roster.church || CHURCH_FULL_NAME, title: longDate(d.date), sub: [cur.title || cur.name || "", cur.kind === "prayer" ? (d.mode === "online" ? "Online" : "Face to face") : ""].filter(Boolean).join(" · "), sections: [{ rows: dateRowsOf(d) }] })));
}
function shareMember(m, rows) {
  const today = fmtISO(new Date()); const keys = []; const by = {};
  rows.forEach(r => { const k = r.date + "|" + r.kind; if (!by[k]) { by[k] = { date: r.date, kind: r.kind, tasks: [] }; keys.push(k); } by[k].tasks.push(r.task); });
  if (!keys.length) { alert("This member has no assignments yet."); return; }
  const head = k => longDate(by[k].date) + " · " + (KINDS[by[k].kind] || KINDS.music).label;
  openShareDialog("Share " + m.name + "'s schedule", keys.map(k => ({ id: k, label: head(k) + " — " + by[k].tasks.join(", "), on: by[k].date >= today })), ids => [{ kicker: roster.church || CHURCH_FULL_NAME, title: m.name, sub: "My assignments", sections: keys.filter(k => ids.includes(k)).map(k => ({ heading: head(k), rows: by[k].tasks.map(t => [t, ""]) })) }]);
}

/* ---------- Remind members: one personal image per member ---------- */
function remindData(ids) {
  const by = {}; const roles = curRoles();
  sortedDates().filter(d => ids.includes(d.id)).forEach(d => roles.forEach(r => {
    if (r.type === "text") return;
    ((d.assign || {})[r.id] || []).forEach(mid => { const m = memberById(mid); if (!m) return; (by[mid] = by[mid] || { m, dates: {} }); (by[mid].dates[d.date] = by[mid].dates[d.date] || { label: d.label || "", mode: d.mode || "", tasks: [] }).tasks.push(r.name); });
  }));
  return Object.values(by).sort((a, b) => a.m.name.localeCompare(b.m.name));
}
/* one image per member, drawn exactly like the Share image */
function remindCard(item, title) {
  const sections = Object.keys(item.dates).sort().map(iso => { const x = item.dates[iso];
    return { heading: longDate(iso) + (x.mode ? " (" + (x.mode === "online" ? "Online" : "Face to face") + ")" : "") + (x.label ? " — " + x.label : ""), rows: x.tasks.map(t => [t, ""]) }; });
  return { kicker: roster.church || CHURCH_FULL_NAME, title: item.m.name, sub: title, sections };
}
function waNumber(raw, cc) {
  let d = String(raw || "").replace(/[^\d+]/g, ""); if (!d) return "";
  if (d.startsWith("+")) return d.slice(1).replace(/\D/g, "");
  d = d.replace(/\D/g, ""); if (d.startsWith("00")) return d.slice(2);
  if (d.startsWith("0")) return cc ? cc.replace(/\D/g, "") + d.slice(1) : "";
  return cc && d.length <= 9 ? cc.replace(/\D/g, "") + d : d;
}
function remindMembers() {
  if (!cur) return; const ds = sortedDates(); if (!ds.length) { setStatus("Add a date first"); return; }
  const today = fmtISO(new Date()); const title = cur.title || cur.name || "Schedule";
  const old = $("#mnDlg"); if (old) old.remove();
  const el = document.createElement("div"); el.id = "mnDlg"; el.className = "mn-dlg";
  el.innerHTML = `<div class="box" role="dialog" aria-label="Remind members"><h3>🔔 Remind members</h3><p>1. Choose the dates. 2. Tap <b>Send image</b> next to each member.</p>
    <div class="ops"><button type="button" class="mn-btn" data-all>Select all</button><button type="button" class="mn-btn" data-up>Upcoming</button><button type="button" class="mn-btn" data-none>None</button></div>
    <div class="lst">${ds.map(d => `<label><input type="checkbox" value="${esc(d.id)}" ${d.date >= today ? "checked" : ""}> ${esc(longDate(d.date) + (d.label ? " — " + d.label : ""))}</label>`).join("")}</div>
    <label class="mn-cc">Country code for numbers that start with 0 <input id="mnCC" inputmode="numeric" placeholder="e.g. 966 or 63" value="${esc(localStorage.getItem("mn-cc") || "")}"></label>
    <div class="mn-rm" id="mnRmList"></div>
    <div class="act"><button type="button" class="mn-btn" data-cancel>Close</button><button type="button" class="mn-btn" data-dlall>⬇ Download all images</button></div><p class="msg" style="min-height:1em"></p></div>`;
  document.body.appendChild(el);
  const msg = t => { $(".msg", el).textContent = t; };
  const ids = () => $$(".lst input:checked", el).map(i => i.value);
  const cc = () => $("#mnCC", el).value.trim();
  function paint() {
    const data = remindData(ids()); const box = $("#mnRmList", el);
    if (!data.length) { box.innerHTML = '<div class="mn-empty">No members are assigned on the chosen dates.</div>'; return; }
    box.innerHTML = data.map((it, i) => { const n = waNumber(it.m.phone, cc()); const cnt = Object.keys(it.dates).length;
      return `<div class="row"><div><b>${esc(it.m.name)}</b><small>${cnt} date${cnt > 1 ? "s" : ""}${it.m.phone ? " · " + esc(it.m.phone) : " · no number saved"}</small></div>
      <button type="button" class="mn-btn primary" data-send="${i}">📤 Send image</button>
      <button type="button" class="mn-btn" data-dl="${i}" title="Download image" aria-label="Download image">⬇</button>
      ${n ? `<a class="mn-btn wa" target="_blank" rel="noopener" href="https://wa.me/${n}">💬 Chat</a>` : `<span class="mn-btn off" title="${it.m.phone ? "Add a country code above" : "Add a phone number in Members"}">No number</span>`}</div>`; }).join("");
  }
  paint();
  el.addEventListener("input", e => { if (e.target.id === "mnCC") { localStorage.setItem("mn-cc", e.target.value.trim()); } paint(); });
  el.addEventListener("click", async e => {
    if (e.target === el || e.target.closest("[data-cancel]")) return el.remove();
    if (e.target.closest("[data-all]")) { $$(".lst input", el).forEach(i => i.checked = true); return paint(); }
    if (e.target.closest("[data-none]")) { $$(".lst input", el).forEach(i => i.checked = false); return paint(); }
    if (e.target.closest("[data-up]")) { $$(".lst input", el).forEach(i => { const d = ds.find(x => x.id === i.value); i.checked = d && d.date >= today; }); return paint(); }
    const send = e.target.closest("[data-send]"), dl = e.target.closest("[data-dl]"), all = e.target.closest("[data-dlall]");
    if (!send && !dl && !all) return;
    const data = remindData(ids()); if (!data.length) return msg("Choose at least one date.");
    const fileName = it => fileSafe(it.m.name + " - " + title) + ".png";
    const save = (blob, name) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); };
    try {
      msg("Creating image…");
      if (all) { for (const it of data) { save(await cardToPng(remindCard(it, title)), fileName(it)); await new Promise(r => setTimeout(r, 350)); } return msg("Downloaded ✓"); }
      const it = data[+(send ? send.dataset.send : dl.dataset.dl)];
      const png = cardToPng(remindCard(it, title));
      if (dl) { save(await png, fileName(it)); return msg("Downloaded ✓"); }
      // phones (and some computers): the share sheet, where WhatsApp / Messenger take the picture
      if (navigator.canShare && navigator.canShare({ files: [new File([""], "a.png", { type: "image/png" })] })) {
        await navigator.share({ files: [new File([await png], fileName(it), { type: "image/png" })] }); return msg("Shared ✓");
      }
      try { await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]); msg("Image copied ✓ — tap Chat, then paste (Ctrl+V)."); }
      catch (_) { save(await png, fileName(it)); msg("Image downloaded ✓ — tap Chat, then attach it."); }
    } catch (err) { msg(err && err.name === "AbortError" ? "" : "Could not send: " + (err.message || err)); }
  });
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
  if (!sel.value) { out.innerHTML = '<div class="mn-empty">Choose a member to see only the dates and tasks where that person is involved — across all your saved schedules.</div>'; return; }
  const m = memberById(sel.value); const rows = memberAssignments(sel.value); const today = fmtISO(new Date());
  const up = rows.filter(r => r.date >= today), past = rows.filter(r => r.date < today);
  const tbl = list => list.length ? `<table class="mn-who"><thead><tr><th>Date</th><th>Task</th></tr></thead><tbody>${list.map(r => `<tr><td>${esc(longDate(r.date))}${r.label ? ` <small>${esc(r.label)}</small>` : ""}</td><td><b>${esc(r.task)}</b></td></tr>`).join("")}</tbody></table>` : '<div class="mn-empty">Not scheduled.</div>';
  const col = (kind, title) => {
    const mine = rows.filter(r => r.kind === kind), u = mine.filter(r => r.date >= today), p = mine.filter(r => r.date < today);
    return `<section class="mn-whocol ${kind}"><h3><span class="k ${kind}">${title}</span> <small>${u.length} upcoming</small></h3>` +
      `<h4 class="mn-gh">Upcoming</h4>${tbl(u)}` + (p.length ? `<h4 class="mn-gh">Earlier</h4>${tbl(p)}` : "") + `</section>`;
  };
  out.innerHTML = `<div class="mn-whohead"><h3>${esc(m.name)}</h3><span>${(m.roles || []).length} task${(m.roles || []).length === 1 ? "" : "s"} ticked${(m.off || []).length ? " · 🌴 away: " + (m.off || []).map(offText).join("; ") : ""}</span><button type="button" class="mn-btn" id="mnWhoShare">📤 Share</button><button type="button" class="mn-btn" id="mnWhoPrint">🖨 Print</button></div>` +
    `<div class="mn-whogrid">${col("music", "🎵 Music schedule")}${col("friday", "✝ Friday service")}${col("prayer", "🙏 Prayer meeting")}${customTypes().map(t => col(t.id, "📌 " + esc(t.label))).join("")}</div>`;
  $("#mnWhoShare").onclick = () => shareMember(m, rows);
  $("#mnWhoPrint").onclick = () => {
    const sh = $("#mnPrintSheet"); sh.className = "who";
    const pc = (kind, title) => { const mine = rows.filter(r => r.kind === kind); const l = mine.filter(r => r.date >= today); return `<div class="pc"><h3>${title}</h3>${tbl(l.length ? l : mine)}</div>`; };
    sh.innerHTML = `<div class="banner"><h2>${esc(m.name)}</h2><div class="sub">${esc(roster.church || "Schedule")} — my assignments</div></div><div class="pcols">${pc("music", "Music schedule")}${pc("friday", "Friday service")}${pc("prayer", "Prayer meeting")}${customTypes().filter(t => rows.some(r => r.kind === t.id)).map(t => pc(t.id, esc(t.label))).join("")}</div>`;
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
  refreshRoleProg();
  $("#mnChurch").value = roster.church;
  gate.hidden = true; $("#mnApp").hidden = false;
  $("#mnNewStart").value = monthKey; $("#mnAddMonth").value = monthKey;
  $("#mnPptx").addEventListener("click", openPptxDialog); $("#mnShare").addEventListener("click", shareSchedule); $("#mnRemind").addEventListener("click", remindMembers); $("#mnWho").addEventListener("change", renderByMember); wireTabs(); wireMembers(); wireGrid(); wireSaved(); renderMembers();
  await loadSaved(); showTab("saved");
  window.addEventListener("beforeunload", () => { if (queueSave.dirty && queueSave.dirty.size) flush(); });
});
