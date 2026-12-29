/* CHORDIO Remote: shows what the laptop's Multi Screen is doing and sends taps to it. */
import { auth, db } from "../js/firebase.js";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, setDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = id => document.getElementById(id);
const phone = Math.random().toString(36).slice(2, 10);
let uid = null, unsub = null, state = null, heard = 0, firstBeat = null, helloFor = "", n = 0, cmds = [], error = "";

const connected = () => !!state?.open && Date.now() - heard < 25000 && navigator.onLine;

async function send(type, value = null) {
  if (!uid || !state?.session) return;
  cmds = [...cmds, { n: ++n, type, value }].slice(-10);   // keeps quick repeated taps from being lost
  try { await setDoc(doc(db, "users", uid, "remote", "command"), { session: state.session, from: phone, cmds }); }
  catch (e) { error = e.code || e.message; render(); }
}

function button(text, on, click) {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = text; b.className = on ? "on" : ""; b.onclick = click;
  return b;
}

let drawn = "";
function render() {
  const ok = connected();
  document.body.classList.toggle("ok", ok);
  $("status").textContent =
    !uid ? "Not signed in" :
    error === "permission-denied" ? "Blocked by database rules (see PHONE_REMOTE_SETUP.txt)" :
    error ? "Error: " + error :
    !navigator.onLine ? "Phone is offline" :
    ok ? "Connected to " + (state.service || "Multi Screen") :
    "Open Multi Screen on your laptop";
  document.querySelectorAll("#remote [data-cmd], #parts button, #songButton").forEach(b => b.disabled = !ok);
  if (!state?.open) return;
  const sig = JSON.stringify({ ...state, beat: 0 }) + ok;
  if (sig === drawn) return;
  drawn = sig;
  const songs = state.songs || [], parts = state.parts || [];
  $("songName").textContent = songs[state.songIndex] || "No song";
  $("songPos").textContent = songs.length ? `Song ${state.songIndex + 1} of ${songs.length}` : "Songs";
  $("parts").replaceChildren(...parts.map((p, i) => button(p, i === state.partIndex, () => send("part", i))));
  $("lines").textContent = (state.lines || []).join("\n");
  $("upNext").textContent = state.nextLines?.length ? "Next\n" + state.nextLines.join("\n") : "";
  $("lyrics").classList.toggle("dark", state.screen !== "live");
  document.querySelector('[data-cmd="black"]').classList.toggle("on", state.screen === "black");
  document.querySelector('[data-cmd="logo"]').classList.toggle("on", state.screen === "logo");
  $("songList").replaceChildren(...songs.map((s, i) => {
    const li = document.createElement("li");
    li.append(button(`${i + 1}. ${s}`, i === state.songIndex, () => { send("song", i); $("songSheet").hidden = true; }));
    return li;
  }));
  document.querySelectorAll("#parts button").forEach(b => b.disabled = !ok);
}

onAuthStateChanged(auth, user => {
  unsub?.(); unsub = null;
  uid = user?.uid || null; state = null; error = ""; heard = 0; firstBeat = null; helloFor = "";
  $("login").hidden = !!uid; $("remote").hidden = !uid;
  if (uid) unsub = onSnapshot(doc(db, "users", uid, "remote", "state"), snap => {
    state = snap.data() || null;
    if (state) {
      // The first copy may be left over from last week, so only a later beat proves the laptop is live.
      if (firstBeat === null) firstBeat = state.beat;
      else if (state.beat !== firstBeat) heard = Date.now();
      if (state.open && helloFor !== state.session) { helloFor = state.session; send("hello"); }
    }
    render();
  }, e => { error = e.code || e.message; render(); });
  render();
});

$("login").addEventListener("submit", async e => {
  e.preventDefault();
  $("loginError").textContent = "";
  try { await signInWithEmailAndPassword(auth, $("email").value.trim(), $("password").value); }
  catch (err) {
    $("loginError").textContent = err.code === "auth/network-request-failed"
      ? "No internet connection." : "Email or password is incorrect.";
  }
});
$("signOut").onclick = () => signOut(auth);   // note: also signs this phone out of CHORDIO
document.querySelectorAll("[data-cmd]").forEach(b => b.addEventListener("click", () => {
  navigator.vibrate?.(20); send(b.dataset.cmd);
}));
$("songButton").onclick = () => $("songSheet").hidden = false;
$("closeSongs").onclick = () => $("songSheet").hidden = true;

/* keep the phone awake while the remote is open */
const awake = () => { if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").catch(() => {}); };
document.addEventListener("visibilitychange", () => { awake(); if (!document.hidden && state?.open) send("hello"); });
document.addEventListener("click", awake, { once: true });
awake();
setInterval(render, 2000);
window.addEventListener("online", render); window.addEventListener("offline", render);

/* install to the home screen */
let prompt = null;
const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
if (installed) $("install").hidden = true;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); prompt = e; });
window.addEventListener("appinstalled", () => { $("install").hidden = true; });
$("install").onclick = async () => {
  if (prompt) { prompt.prompt(); await prompt.userChoice; prompt = null; return; }
  $("help").hidden = !$("help").hidden;
  $("help").textContent = /iphone|ipad|ipod/i.test(navigator.userAgent)
    ? "In Safari, tap the Share button, then “Add to Home Screen”."
    : "Open your browser menu (⋮), then tap “Install app” or “Add to Home screen”.";
};
if ("serviceWorker" in navigator) navigator.serviceWorker.register("../service-worker.js").catch(() => {});
