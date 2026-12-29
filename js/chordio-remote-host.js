/* Phone remote - laptop side.
   While the Multi Screen is open, shares what is on screen with the signed-in user's phone
   (users/{uid}/remote/state) and carries out the taps sent back (users/{uid}/remote/command). */
import { auth, db } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, setDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const session = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const isOpen = () => !!$("#multiScreenControl.show");
const done = {};                       // last command number carried out, per phone
let uid = null, unsub = null, lastSig = "", lastSent = 0, lastSeen = 0, error = "", wasOpen = false;

const parts = () => $$("#multiSectionButtons button");
const rows = () => $$("#multiServiceSongList .multi-service-song");
const activeIndex = list => list.findIndex(e => e.classList.contains("active"));

function snapshot() {
  const api = window.chordioMsApi, p = parts(), pi = activeIndex(p);
  const queue = api?.getQueue() || [], si = api?.queueIndex() ?? 0;
  return {
    session, open: isOpen(),
    service: api?.getService()?.name || "",
    songs: queue.map(x => x.title || "Slide"), songIndex: si,
    parts: p.map(b => b.textContent.trim()), partIndex: pi,
    lines: (api?.partLines(pi) || []).slice(0, 16),
    nextLines: (api?.partLines(pi + 1) || []).slice(0, 3),
    screen: api?.screenState() || "live"
  };
}

async function publish(force) {
  if (!uid || (!isOpen() && !wasOpen)) return;
  wasOpen = isOpen();
  const data = snapshot(), sig = JSON.stringify(data);
  if (!force && sig === lastSig && Date.now() - lastSent < 10000) return;
  lastSig = sig; lastSent = Date.now();
  try { await setDoc(doc(db, "users", uid, "remote", "state"), { ...data, beat: lastSent }); error = ""; }
  catch (e) { error = e.code || e.message; lastSig = ""; }
  paint();
}

function goSong(i) {
  const row = rows()[i];
  if (!row || activeIndex(rows()) === i) return;
  row.click();
  let n = 0;
  const t = setInterval(() => {        // a newly chosen song starts on its first part
    if (++n > 30) return clearInterval(t);
    if (activeIndex(rows()) === i && parts().length) { clearInterval(t); parts()[0].click(); }
  }, 80);
}

const actions = {
  hello() {},
  next: () => $("#msNext")?.click(),
  prev: () => $("#msPrev")?.click(),
  part: i => parts()[i]?.click(),
  song: i => goSong(i),
  black: () => $("#multiBlackAll")?.click(),
  logo: () => $("#multiLogoAll")?.click(),
  show: () => $('[data-ms-black="off"]')?.click()
};

function receive(snap) {
  const data = snap.data();
  // Commands are tied to this page session, so old taps are never replayed after a reload.
  if (!data || data.session !== session || !isOpen()) return;
  const last = done[data.from] || 0;
  const fresh = (data.cmds || []).filter(c => c.n > last);
  if (!fresh.length) return;
  done[data.from] = fresh[fresh.length - 1].n;
  lastSeen = Date.now();
  fresh.forEach(c => actions[c.type]?.(c.value));
  setTimeout(() => publish(true), 120);
  paint();
}

onAuthStateChanged(auth, user => {
  unsub?.(); unsub = null; uid = user?.uid || null;
  if (uid) unsub = onSnapshot(doc(db, "users", uid, "remote", "command"), receive,
    e => { error = e.code || e.message; paint(); });
});

/* ---------- "Phone remote" button and help panel ---------- */
function status() {
  if (!uid) return "Sign in on this computer to use the phone remote.";
  if (error === "permission-denied") return "Blocked by the database rules. Add the rule in PHONE_REMOTE_SETUP.txt.";
  if (error) return "Cannot reach the server: " + error;
  return Date.now() - lastSeen < 60000 ? "Phone connected." : "Waiting for your phone.";
}
function paint() {
  const s = $("#rmStatus"); if (s) s.textContent = status();
  $("#rmBtn")?.classList.toggle("on", !!lastSeen && Date.now() - lastSeen < 60000);
}
function dialog() {
  $("#rmDialog")?.remove();
  const url = new URL("remote/index.html", location.href).href;
  const d = document.createElement("div");
  d.id = "rmDialog";
  d.innerHTML = '<section role="dialog" aria-modal="true" aria-label="Phone remote"><h3>Control from your phone</h3>' +
    '<ol><li>On your phone, open this address:<code></code><button type="button" data-copy>Copy address</button></li>' +
    '<li>Sign in with the same account as this computer.</li><li>Tap “Install app” to keep it on your home screen.</li></ol>' +
    '<p id="rmStatus" role="status"></p><button type="button" data-close>Close</button></section>';
  d.querySelector("code").textContent = url;
  d.addEventListener("click", e => {
    if (e.target === d || e.target.closest("[data-close]")) d.remove();
    if (e.target.closest("[data-copy]")) navigator.clipboard?.writeText(url).then(() => e.target.textContent = "Copied");
  });
  $("#multiScreenControl").appendChild(d);
  paint();
}
function addButton() {
  const head = $("#multiScreenControl .multi-screen-head");
  if (!head || $("#rmBtn")) return;
  const b = document.createElement("button");
  b.type = "button"; b.id = "rmBtn"; b.textContent = "📱 Phone remote";
  b.addEventListener("click", dialog);
  head.insertBefore(b, $("#multiScreenClose"));
}

setInterval(() => { addButton(); publish(false); paint(); }, 600);
window.addEventListener("pagehide", () => {
  if (uid && wasOpen) setDoc(doc(db, "users", uid, "remote", "state"), { session, open: false, beat: Date.now() }).catch(() => {});
});
