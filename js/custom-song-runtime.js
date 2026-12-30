"use strict";

import { auth, db } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, setDoc as _setDoc, serverTimestamp, collection, getDocs } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
const __track=p=>window.chordioSaveStatus?window.chordioSaveStatus.track(p):p;
const setDoc=(...a)=>__track(_setDoc(...a));

import { songs as worshipHubSongs } from "./initial-songs.js";

const SHARP = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
const FLATS = { Db:"C#", Eb:"D#", Gb:"F#", Ab:"G#", Bb:"A#" };
let song = null, transposeSteps = 0, fontSize = 3, service = null, index = 0, authResolved = false, loading = false;
let transposeSaveTimer = null;

const esc = value => String(value ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;");
const noteToIndex = note => SHARP.indexOf(FLATS[note] || note);
const transposeNote = (note, steps) => { const i = noteToIndex(note); return i < 0 ? note : SHARP[((i + steps) % 12 + 12) % 12]; };
const serviceKeyTransposeSteps = (originalKey, serviceKey) => {
    const normalize = v => String(v || "").trim().replace(/\s*(major|minor|maj|m)\s*$/i, "");
    const from = noteToIndex(normalize(originalKey).match(/^[A-G](?:#|b)?/i)?.[0] || "C");
    const to = noteToIndex(normalize(serviceKey).match(/^[A-G](?:#|b)?/i)?.[0] || "C");
    if (from < 0 || to < 0) return 0;
    return ((to - from + 6) % 12) - 6;
};

const applyServiceKeyToSong = (candidate, master = null) => {
    // The Service Planner occurrence owns the selected key; the master song
    // owns the original key and latest lyrics/chords. Keep those two roles
    // separate so a background master refresh cannot reset the selected key.
    const occurrence = candidate || {};
    const masterSong = master || {};
    const merged = { ...masterSong, ...occurrence };
    const originalKey = String(
        masterSong.originalKey || occurrence.originalKey || masterSong.key || occurrence.key || "C"
    ).trim();
    const savedStepsValue = Number(occurrence.transpose);
    const hasSavedSteps = occurrence.transpose !== undefined && occurrence.transpose !== null && Number.isFinite(savedStepsValue);
    const explicitServiceKey = String(occurrence.serviceKey || "").trim();
    const occurrenceKey = String(occurrence.key || "").trim();
    const normalizedKey = value => String(value || "").trim().replace(/\s*(major|minor|maj|m)\s*$/i, "").toUpperCase();
    // Priority is intentional: the saved per-planner serviceKey wins; for older
    // records, a key different from the library key wins even if transpose is 0.
    // Only use the stored semitone offset when no selected key was saved.
    let serviceKey = explicitServiceKey;
    const occurrenceKeyDiffersFromOriginal = occurrenceKey && normalizedKey(occurrenceKey) !== normalizedKey(originalKey);
    // Some older planner snapshots accidentally kept serviceKey=originalKey
    // while storing the user's real selection in key. In that specific stale
    // case, prefer the differing occurrence key rather than resetting it.
    if (occurrenceKeyDiffersFromOriginal && (!serviceKey || normalizedKey(serviceKey) === normalizedKey(originalKey))) {
        serviceKey = occurrenceKey;
    }
    if (!serviceKey && hasSavedSteps && savedStepsValue !== 0) {
        serviceKey = transposeChord(originalKey, savedStepsValue);
    }
    if (!serviceKey) serviceKey = occurrenceKey || originalKey;

    // Always derive the actual offset from the authoritative selected key.
    // A stale `transpose: 0` must never override a saved key such as C when
    // the library's original key is G.
    const steps = serviceKeyTransposeSteps(originalKey, serviceKey || originalKey);
    return { ...merged, originalKey, serviceKey: serviceKey || originalKey, key: serviceKey || originalKey, transpose: steps };
};

function transposeChord(chord, steps = transposeSteps) {
    const value = String(chord ?? "");
    if (!value.trim()) return "";

    // Transpose every chord token in a chord span, including sharp/flat
    // chords such as Bm, C#m and F#m, while preserving all whitespace.
    const transposeToken = token => {
        // Chords written in brackets, e.g. "(Gsus)" or "(G/B)": keep the bracket, transpose the chord.
        const wrap = token.match(/^([(\[{]+)(.+)$/);
        if (wrap) return wrap[1] + (/^[A-G][#b♯♭]?(?:maj|min|m|M|dim|aug|sus|add|[0-9#b♯♭+°ø\-])*(?:\/[A-G][#b♯♭]?)?[)\]}]*[,.;:]*$/.test(wrap[2]) ? transposeToken(wrap[2]) : wrap[2]);
        const rootMatch = token.match(/^([A-Ga-g])([#b]?)/);
        if (!rootMatch) return token;

        const root = rootMatch[1].toUpperCase() + rootMatch[2];
        let result = transposeNote(root, Number(steps) || 0) + token.slice(rootMatch[0].length);
        return result.replace(/\/([A-Ga-g])([#b]?)(?=$|[^A-Za-z])/g,
            (_, letter, accidental) =>
                "/" + transposeNote(letter.toUpperCase() + accidental, Number(steps) || 0)
        );
    };

    return value.replace(/\S+/g, transposeToken);
}

function normalizeChord(chord, index = 0) {
    if (typeof chord === "string") return { id:`chord-${index}`, chord:chord.trim(), originalChord:chord.trim(), position:0 };
    const value = String(chord?.originalChord || chord?.chord || chord?.value || "").trim();
    return { ...chord, id: chord?.id || `chord-${index}`, chord:value, originalChord:value, position:Math.max(0, Number(chord?.position) || 0) };
}

function chordRowFromPositionsNoTranspose(line) {
    const chords = Array.isArray(line?.chords) ? line.chords : [];
    if (typeof line?.chordText === "string") return line.chordText;
    if (!chords.length) return "";
    const chars=[];
    chords.slice().sort((a,b)=>(Number(a.position)||0)-(Number(b.position)||0)).forEach(c=>{
        const p=Math.max(0,Number(c?.position)||0);
        const t=String(c?.originalChord||c?.chord||"").trim();
        while(chars.length<p) chars.push(" ");
        Array.from(t).forEach((ch,i)=>{chars[p+i]=ch;});
    });
    return chars.join("");
}

function normalizeSections(raw) {
    const isChordOnly = value => {
        const t=String(value||"").trim(); if(!t)return false;
        const tokens=t.split(/\s+/).filter(Boolean); if(!tokens.length||tokens.length>28)return false;
        const re=/^(?:[A-G](?:#|b)?(?:m|maj|min|sus|add|dim|aug|7|9|11|13|6|4|5|2|\+|-)*(?:\/[A-G](?:#|b)?)?|N\.?C\.?|[–—-]|\((?:break|repeat|\d+x)\))$/i;
        return tokens.every(x=>re.test(x));
    };
    const isPlaceholder = value => /^\(?no\s+(?:lyrics|chords)\)?$/i.test(String(value||"").trim());
    return (Array.isArray(raw) ? raw : []).map(section => {
        const source=(Array.isArray(section?.lines) ? section.lines : []).map(line => ({
            ...line, lyrics:String(line?.lyrics || ""), chordText:typeof line?.chordText === "string" ? line.chordText : chordRowFromPositionsNoTranspose(line), chords:(Array.isArray(line?.chords) ? line.chords : []).map(normalizeChord)
        }));
        const repaired=[];
        for(let i=0;i<source.length;i++){
            const line=source[i];
            if(isPlaceholder(line.lyrics)&&!String(line.chordText||"").trim())continue;
            if(isChordOnly(line.lyrics)&&!String(line.chordText||"").trim()){line.chordText=line.lyrics;line.lyrics="";line.chords=line.chords?.length?line.chords:[];}
            if(String(line.chordText||"").trim() && (isPlaceholder(line.lyrics)||!String(line.lyrics||"").trim())){
                let j=i+1; while(j<source.length&&isPlaceholder(source[j].lyrics)&&!String(source[j].chordText||"").trim())j++;
                if(j<source.length && String(source[j].lyrics||"").trim() && !String(source[j].chordText||"").trim()){line.lyrics=source[j].lyrics;i=j;}
            }
            if(!isPlaceholder(line.lyrics)||String(line.chordText||"").trim())repaired.push(line);
        }
        return {...section,lines:repaired};
    });
}


function getAvailableColumnWidth(element) {
    if (!element) return Math.max(180, window.innerWidth - 40);
    const styles = window.getComputedStyle(element);
    const columns = Math.max(1, parseInt(styles.columnCount || "1", 10) || 1);
    const gap = parseFloat(styles.columnGap || "0") || 0;
    if (columns > 1) return Math.max(180, (element.clientWidth - gap * (columns - 1)) / columns);
    return Math.max(180, element.clientWidth);
}

function sizeSongColumnsToContent(stage) {
    if (!stage || !song) return;

    // SONG PAGE: there is intentionally NO two-column/content-column
    // restriction.  Size the single song canvas from ONLY the currently
    // selected song's longest lyric/chord row.  This makes the white
    // background follow the actual song instead of the whole library.
    const currentSections = normalizeSections(song.sections || []);
    const currentLines = currentSections.flatMap(section => section.lines || []);
    if (!currentLines.length) {
        stage.style.removeProperty("--wh-song-stage-width");
        stage.style.removeProperty("--wh-song-content-width");
        stage.style.removeProperty("width");
        stage.dataset.measuredSong = String(song.id || song.title || "");
        return;
    }

    const measuredFontSize = 20 + fontSize;
    const canvas = sizeSongColumnsToContent.canvas || (sizeSongColumnsToContent.canvas = document.createElement("canvas"));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.font = `${measuredFontSize}px Consolas, Monaco, "Courier New", monospace`;

    let longest = 0;
    currentLines.forEach(line => {
        const lyrics = String(line?.lyrics || "");
        const chords = String(line?.chordText || chordRowFromPositionsNoTranspose(line) || "");
        longest = Math.max(longest, ctx.measureText(lyrics).width, ctx.measureText(chords).width);
    });

    // The background follows the longest visible row.  Do not cap it to two
    // columns or to a fixed desktop width.  On a small screen the page can
    // horizontally scroll rather than shrinking/reflowing the chord grid.
    const horizontalPadding = 56;
    const contentWidth = Math.max(260, Math.ceil(longest));
    const stageWidth = Math.max(320, Math.ceil(contentWidth + horizontalPadding));

    stage.style.setProperty("--wh-song-content-width", `${contentWidth}px`);
    stage.style.setProperty("--wh-song-stage-width", `${stageWidth}px`);
    stage.style.width = `${stageWidth}px`;
    stage.style.maxWidth = "none";

    // MOBILE SONG PAGE: keep the complete A4-style song canvas intact, but
    // proportionally scale the whole page so its full width fits the phone.
    // This is deliberately a scale/zoom rather than wrapping the chord grid,
    // so title, artist, key, passing chords, lyrics and chord alignment remain
    // visible together on a small screen.
    if (window.matchMedia && window.matchMedia("(max-width: 700px)").matches) {
        const available = Math.max(240, window.innerWidth - 20);
        const scale = Math.min(1, available / stageWidth);
        stage.style.setProperty("--chordio-mobile-song-scale", String(scale));
        stage.style.setProperty("zoom", String(scale));
        stage.style.transform = "none";
        stage.style.transformOrigin = "top left";
        stage.style.marginRight = "0";
        stage.style.marginBottom = "0";
    } else {
        stage.style.removeProperty("--chordio-mobile-song-scale");
        stage.style.removeProperty("zoom");
        stage.style.removeProperty("transform");
        stage.style.removeProperty("transform-origin");
        stage.style.removeProperty("margin-right");
        stage.style.removeProperty("margin-bottom");
    }
    stage.dataset.measuredSong = String(song.id || song.title || "");
}

function measureWrapLimit(element, fontSizePx) {
    const width = getAvailableColumnWidth(element);
    const canvas = measureWrapLimit.canvas || (measureWrapLimit.canvas = document.createElement("canvas"));
    const ctx = canvas.getContext("2d");
    if (!ctx) return Math.max(18, Math.floor(width / (Number(fontSizePx) * 0.6)));
    ctx.font = `${Number(fontSizePx) || 23}px Consolas, "Courier New", monospace`;
    const sample = Math.max(1, ctx.measureText("M").width);
    return Math.max(18, Math.floor((width - 8) / sample));
}

function wrapSongLine(line, maxChars) {
    const lyrics = String(line?.lyrics || "");
    const chordText = String(line?.chordText || chordRowFromPositionsNoTranspose(line) || "");
    const sourceLength = Math.max(lyrics.length, chordText.length);
    if (sourceLength <= maxChars) return [{...line, lyrics, chordText}];

    const rows = [];
    let start = 0;
    while (start < sourceLength) {
        let end = Math.min(sourceLength, start + maxChars);
        if (end < sourceLength) {
            const lyricPart = lyrics.slice(start, end);
            const at = Math.max(lyricPart.lastIndexOf(" "), lyricPart.lastIndexOf("\\t"));
            if (at >= Math.floor(maxChars * 0.55)) end = start + at + 1;
        }
        if (end <= start) end = Math.min(sourceLength, start + maxChars);

        rows.push({
            ...line,
            id: `${line?.id || "line"}-${start}`,
            lyrics: lyrics.slice(start, end),
            // Keep the chord row on the exact same character grid as the lyric slice.
            chordText: chordText.slice(start, end),
            chords: []
        });
        start = end;
    }
    return rows;
}

function wrappedSectionsForDisplay(sections, element, fontSizePx) {
    const limit = measureWrapLimit(element, fontSizePx);
    return (sections || []).map(section => ({
        ...section,
        lines: (section.lines || []).flatMap(line => wrapSongLine(line, limit))
    }));
}

function currentKey(){ return song?.originalKey || song?.key || song?.serviceKey || ""; }

function render() {
    if (!song) return;
    const saveKeyButton = document.getElementById("saveServiceKeyBtn");
    if (saveKeyButton) saveKeyButton.disabled = !service?.songs?.[index] || !auth.currentUser;
    document.getElementById("songTitle")?.replaceChildren(document.createTextNode(song.title || "Untitled Song"));
    document.getElementById("songArtist")?.replaceChildren(document.createTextNode(song.artist || ""));
    const key = document.getElementById("songKey");
    if (key) key.textContent = transposeChord(currentKey(), transposeSteps) || "—";
    const passingBox=document.getElementById("songPassingChords");
    if(passingBox){
        const items=customPassingChords();
        passingBox.innerHTML=items.map(([label,value],i)=>
            `${i?'<span class="custom-presentation-passing-separator">|</span>':''}<span class="custom-presentation-passing-item"><span class="custom-presentation-passing-label">${esc(label)}:</span><span class="custom-presentation-passing-value">${esc(value)}</span></span>`
        ).join("");
    }
    const meta=document.getElementById("songMeta");
    if(meta){
        const fmtDate=v=>{
            if(!v) return "—";
            try{
                const d=v?.toDate? v.toDate() : new Date(v);
                if(Number.isNaN(d.getTime())) return String(v);
                return d.toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"});
            }catch(_){return String(v);}
        };
        meta.textContent=`Song ID: ${song.songNumber ?? song.id ?? "—"}  |  Date Added: ${fmtDate(song.createdAt||song.dateAdded||song.createdDate)}  |  Last Update: ${fmtDate(song.updatedAt||song.lastUpdated||song.modifiedAt)}`;
    }
    const stage = document.getElementById("stage");
    if (!stage) return;
    sizeSongColumnsToContent(stage);
    const sections = normalizeSections(song.sections);
    if (!sections.length) { stage.innerHTML = '<div class="empty">Song unavailable.</div>'; updateCounter(); return; }

    stage.innerHTML = sections.map((section, si) => `
        <section class="section" data-section-index="${si}">
            <div class="section-title">${esc(section.type)} ${esc(section.number || "")}</div>
            ${section.lines.map((line, li) => `
                <div class="line song-line" data-section-index="${si}" data-line-index="${li}">
                    <span class="chord" style="font-size:${20 + fontSize}px !important;line-height:${20 + fontSize}px !important" data-chord-text="true" data-original-chord="${esc(line.chordText || chordRowFromPositionsNoTranspose(line))}">${esc(transposeChord(line.chordText || chordRowFromPositionsNoTranspose(line), transposeSteps))}</span><br>
                    <span class="lyrics" style="font-size:${20 + fontSize}px !important">${esc(line.lyrics)}</span>
                </div>`).join("")}
        </section>`).join("");

    // Guarantee that every Add Song chord is a real .chord span and is transposed from its original value.
    stage.querySelectorAll(".chord").forEach(span => {
        const original = span.dataset.originalChord || span.textContent || "";
        span.textContent = transposeChord(original, transposeSteps);
    });
    sizeSongColumnsToContent(stage);
    updateCounter();
}

function updateCounter(){
    const counter = document.getElementById("counter");
    if(counter) counter.textContent = service?.songs?.length ? `Song ${index + 1} / ${service.songs.length}` : "Custom Song";
    const prev = document.getElementById("prev"), next = document.getElementById("next");
    if(prev) prev.disabled = !(service && index > 0);
    if(next) next.disabled = !(service && index < service.songs.length - 1);
    const presentationPrev = document.getElementById("customPresentationPrev");
    const presentationNext = document.getElementById("customPresentationNext");
    const presentationPrevBottom = document.getElementById("customPresentationPrevBottom");
    const presentationNextBottom = document.getElementById("customPresentationNextBottom");
    if(presentationPrev) presentationPrev.disabled = !(service && index > 0);
    if(presentationNext) presentationNext.disabled = !(service && index < service.songs.length - 1);
    if(presentationPrevBottom) presentationPrevBottom.disabled = !(service && index > 0);
    if(presentationNextBottom) presentationNextBottom.disabled = !(service && index < service.songs.length - 1);
}

function normalizedServiceSongKey(){
    return transposeChord(currentKey(), transposeSteps) || currentKey() || "C";
}

function showTransposeSavedNotification(serviceName, serviceKey){
    const existing = document.getElementById("transposeSavedNotification");
    if (existing) existing.remove();

    const toast = document.createElement("div");
    toast.id = "transposeSavedNotification";
    toast.className = "transpose-saved-notification";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    const name = String(serviceName || "Selected Service Planner");
    const key = String(serviceKey || "");
    toast.innerHTML = `<span class="transpose-saved-icon">✓</span><span><strong>Transpose Saved</strong><small>Saved to ${esc(name)}${key ? ` • Service Key: ${esc(key)}` : ""}</small></span>`;
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add("show"));
    window.setTimeout(() => {
        toast.classList.remove("show");
        window.setTimeout(() => toast.remove(), 250);
    }, 2600);
}

function setServiceKeySaveStatus(message, state = "") {
    const el = document.getElementById("serviceKeySaveStatus");
    if (!el) return;
    el.textContent = message || "";
    el.className = `service-key-save-status ${state}`.trim();
}

async function saveTransposeToSelectedService(options = {}){
    const serviceId = localStorage.getItem("currentServiceId");
    if(!serviceId || !auth.currentUser || !service?.songs?.[index] || !song) return false;

    const serviceSong = service.songs[index];
    const transposedKey = normalizedServiceSongKey();

    // Keep the original song key untouched. The selected Service Planner
    // receives the current transposed key in serviceKey and the semitone
    // offset in transpose so the same setting can be restored later.
    const updatedServiceSong = {
        ...serviceSong,
        serviceKey: transposedKey,
        transpose: Number(transposeSteps) || 0
    };

    const updatedSongs = service.songs.map((item, i) => i === index ? updatedServiceSong : item);
    const updatedService = { ...service, songs: updatedSongs };

    try {
        await setDoc(
            doc(db, "users", auth.currentUser.uid, "services", String(serviceId)),
            { songs: updatedSongs, updatedAt: serverTimestamp() },
            { merge: true }
        );
        service = updatedService;
        localStorage.setItem("currentSongIndex", String(index));
        // Keep the active snapshot in sync with Firebase so returning to the
        // planner (or reopening this song) cannot restore an older/original key.
        try { localStorage.setItem("currentServiceSnapshot", JSON.stringify(updatedService)); } catch(_) {}
        // Store a small client-side marker as well for the index planner.
        localStorage.setItem("worshipHubServiceKeyUpdate", JSON.stringify({
            serviceId: String(serviceId),
            songId: String(updatedServiceSong.id || ""),
            serviceKey: transposedKey,
            transpose: Number(transposeSteps) || 0,
            updatedAt: Date.now()
        }));
        window.dispatchEvent(new CustomEvent("worshiphub:service-updated", {
            detail: { id: serviceId, service: updatedService }
        }));

        setServiceKeySaveStatus("✓ Saved", "saved");
        // Confirm to the user that the transposed chords/key were persisted
        // to the exact Service Planner currently being used.  Manual Save Key
        // uses the same persistence path; automatic debounce saves do not
        // create an intrusive popup.
        if (!options.silent) {
            showTransposeSavedNotification(
                updatedService.name || service.name || "Selected Service Planner",
                transposedKey
            );
        }
        return true;
    } catch(error){
        console.error("Unable to save Service Planner transpose:", error);
        setServiceKeySaveStatus("⚠ Save failed", "error");
        // The visual transpose still works locally, but make the failure clear
        // without blocking the operator with a browser alert.
        if (!options.silent) showTransposeSavedNotification("Unable to save the Service Planner key. Check your connection or Firebase permissions.", "error");
        return false;
    }
}

function scheduleTransposeSave(){
    if (!service?.songs?.[index] || !auth.currentUser) return;
    setServiceKeySaveStatus("• Unsaved", "pending");
    if (transposeSaveTimer) clearTimeout(transposeSaveTimer);
    transposeSaveTimer = setTimeout(() => {
        transposeSaveTimer = null;
        void saveTransposeToSelectedService({silent:true});
    }, 800);
}

async function flushTransposeSave(){
    if (transposeSaveTimer) {
        clearTimeout(transposeSaveTimer);
        transposeSaveTimer = null;
        return saveTransposeToSelectedService({silent:true});
    }
    return true;
}

function setTranspose(delta){
    transposeSteps += Number(delta) || 0;
    if(transposeSteps > 11) transposeSteps -= 12;
    if(transposeSteps < -11) transposeSteps += 12;
    render();
    scheduleTransposeSave();
}

function bindServiceKeySaveButton(){
    const button = document.getElementById("saveServiceKeyBtn");
    if (!button || button.dataset.bound === "1") return;
    button.dataset.bound = "1";
    button.addEventListener("click", async () => {
        if (transposeSaveTimer) { clearTimeout(transposeSaveTimer); transposeSaveTimer = null; }
        button.disabled = true;
        setServiceKeySaveStatus("Saving…", "pending");
        try {
            const ok = await saveTransposeToSelectedService({silent:true});
            if (ok) showTransposeSavedNotification(service?.name || "Selected Service Planner", normalizedServiceSongKey());
        } finally {
            button.disabled = false;
        }
    });
}

async function redirectSong(nextSong, targetIndex=index){
    if(!nextSong)return;
    await flushTransposeSave();
    localStorage.setItem("currentSongIndex",String(targetIndex));
    localStorage.setItem("resumePresentation","true");
    if(localStorage.getItem("currentServiceId")) localStorage.setItem("presentationMode","service");

    // Presentation navigation stays on the current page. This avoids a full
    // HTML/Firebase reload every time Next/Previous is pressed.
    const presentation=document.getElementById("customPresentationScreen");
    if(presentation?.classList.contains("show") && service?.songs?.[targetIndex]){
        index=targetIndex;
        customPresentationSectionIndex=0;
        const candidate=service.songs[index];
        // Render the Service Planner snapshot immediately. Never wait for the
        // master /songs document before showing the next song. The master copy
        // is refreshed in the background and only replaces the content after
        // the new song is already visible.
        song=applyServiceKeyToSong({...candidate,sections:normalizeSections(candidate.sections)});
        transposeSteps=Number(song.transpose||0);
        render();
        renderCustomPresentation();
        updateCounter();
        renderCustomNextPreview();

        if(candidate?.id){
            void refreshMasterSong(candidate.id).then(master=>{
                if(!master || String(song?.id||"")!==String(candidate.id||"")) return;
                song=applyServiceKeyToSong({...candidate, sections:normalizeSections(master.sections)}, master);
                transposeSteps=Number(song.transpose||0);
                render();
                if(document.getElementById("customPresentationScreen")?.classList.contains("show")) renderCustomPresentation();
            });
        }
        return;
    }

    if(nextSong.customSong===true || String(nextSong.file||"").startsWith("custom-song.html")){
        window.location.assign(`custom-song.html?id=${encodeURIComponent(nextSong.id||"")}`); return;
    }
    alert("The selected song is not available in the structured song library.");
}

function createServiceSongInstanceId(position){
    const base=String(service?.id||localStorage.getItem("currentServiceId")||"service").replace(/[^a-zA-Z0-9_-]/g,"_");
    try{if(window.crypto?.randomUUID)return `${base}__song_${window.crypto.randomUUID()}`;}catch(_){}
    return `${base}__song_${Date.now().toString(36)}_${Number(position)||0}_${Math.random().toString(36).slice(2,10)}`;
}
function ensureServiceSongInstanceIds(){
    if(!service || !Array.isArray(service.songs)) return false;
    const used=new Set(), songs=service.songs.map((item,i)=>{
        const existing=String(item?._chordioInstanceId||"").trim();
        if(existing && !used.has(existing)){used.add(existing);return item;}
        const id=createServiceSongInstanceId(i);used.add(id);return {...item,_chordioInstanceId:id};
    });
    const changed=songs.some((item,i)=>item!==service.songs[i]);
    if(!changed)return false;
    service={...service,songs};
    try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
    // Always write to the planner these songs belong to (never to whichever id happens to be in localStorage).
    const serviceId=service?.id||localStorage.getItem("currentServiceId");
    if(serviceId&&auth.currentUser){
        void setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{songs,updatedAt:serverTimestamp()},{merge:true})
            .catch(error=>console.warn("Unable to persist Service Planner song instance ids:",error));
    }
    return true;
}

async function loadFromService(){
    const params = new URLSearchParams(location.search);
    // URL context wins over old browser state. This prevents a previous
    // Service Planner from being restored when another planner is selected.
    const serviceId = String(params.get("serviceId") || localStorage.getItem("currentServiceId") || "");
    if(!serviceId) return false;
    try {
        localStorage.setItem("currentServiceId", serviceId);
        // Always read the selected planner by its exact Firestore document ID
        // when authenticated. The dashboard cache can be stale or incomplete;
        // using it here was the source of partial song lists in Multi-Screen.
        let loadedFromCloud = false;
        if(auth.currentUser) {
            const snap = await getDoc(doc(db,"users",auth.currentUser.uid,"services",serviceId));
            if(!snap.exists()) throw new Error(`Service Planner ${serviceId} was not found in Firestore.`);
            service = {id:snap.id,...snap.data()};
            loadedFromCloud = true;
        }
        if(!loadedFromCloud) {
            let cached = null;
            try { cached = JSON.parse(localStorage.getItem("currentServiceSnapshot") || "null"); } catch(e) {}
            if(cached && String(cached.id) === serviceId && Array.isArray(cached.songs)) service = cached;
            else return false;
        }
        if(String(service?.id||"") !== serviceId || !Array.isArray(service?.songs)) {
            throw new Error("The selected Service Planner data is incomplete or does not match the requested planner.");
        }
        // Keep the exact cloud copy as the current snapshot so all Multi-Screen
        // renderers and queue builders use the same complete song array.
        try {
            localStorage.setItem("currentServiceSnapshot", JSON.stringify(service));
            localStorage.setItem("currentServiceName", String(service.name || "Service Planner"));
            localStorage.setItem("currentSongIndex", "0");
        } catch(_) {}
        // Give every occurrence in the Service Planner its own stable identity.
        // This is critical when the same master song is intentionally added
        // twice: Multi-Screen structure, hidden sections, and formatting are
        // saved against the occurrence, not the shared song-library id.
        ensureServiceSongInstanceIds();

        // Restore backgrounds from THIS Service Planner only.
        loadServiceScopedMultiBackground();
        if(!Array.isArray(service.songs) || !service.songs.length) return false;

        const params=new URLSearchParams(location.search);
        const requestedId=params.get("id");
        // A service may intentionally contain the SAME song more than once.
        // Preserve the service position from currentSongIndex instead of
        // findIndex(), which would always jump back to the first copy.
        if(index < 0 || index >= service.songs.length){
            index=0;
        }
        if(requestedId && String(service.songs[index]?.id||"") !== String(requestedId)){
            const requestedMatches=[];
            service.songs.forEach((s,i)=>{
                if(String(s?.id||"")===String(requestedId)) requestedMatches.push(i);
            });
            if(requestedMatches.length && !requestedMatches.includes(index)) index=requestedMatches[0];
        }

        const candidate=service.songs[index];
        if(!candidate) return false;

        // Service Planner stores a snapshot of the song. For Add Song entries,
        // the master document in /songs is the source of truth after an edit.
        // Load that master copy and only keep service-specific values such as
        // Service Key and transpose. This makes edits immediately visible in
        // both the normal song page and Presentation mode even if an older
        // service snapshot still exists.
        // Render the service snapshot immediately. It already contains the song
        // content, so presentation startup does not wait for another Firestore
        // document read. Refresh from the master copy in the background only.
        song=applyServiceKeyToSong({...candidate,sections:normalizeSections(candidate.sections)});
        transposeSteps=Number(song.transpose||0);
        if(candidate.customSong===true || String(candidate.file||"").startsWith("custom-song.html")){
            void refreshMasterSong(candidate.id).then(master=>{
                if(!master) return;
                if(String(song?.id||"")!==String(candidate.id||"")) return;
                song=applyServiceKeyToSong({
                    ...candidate,
                    serviceKey:candidate.serviceKey || (candidate.key && candidate.originalKey && candidate.key !== candidate.originalKey ? candidate.key : undefined),
                    sections:normalizeSections(master.sections)
                }, master);
                transposeSteps=Number(song.transpose||0);
                render();
                if(document.getElementById("customPresentationScreen")?.classList.contains("show")) renderCustomPresentation();
                multiScreenResync();
            }).catch(()=>{});
        }
        localStorage.setItem("currentSongIndex",String(index));
        return true;
    } catch(error){ console.error("Unable to load Service Planner:",error); return false; }
}
async function refreshMasterSong(id){
    if(!id) return null;
    const cacheKey=`worshipHubSongCache:${String(id)}`;
    try{
        const snap=await getDoc(doc(db,"songs",String(id)));
        if(!snap.exists()) return null;
        const master={id:snap.id,...snap.data(),sections:normalizeSections(snap.data()?.sections)};
        try{localStorage.setItem(cacheKey,JSON.stringify({savedAt:Date.now(),song:master}));}catch(_){}
        return master;
    }catch(error){
        console.warn("Unable to refresh Firebase song:",error);
        return null;
    }
}

function loadCachedFirebaseSong(id){
    if(!id) return false;
    try{
        const raw=localStorage.getItem(`worshipHubSongCache:${String(id)}`);
        if(!raw) return false;
        const cached=JSON.parse(raw);
        const data=cached?.song;
        if(!data || !Array.isArray(data.sections)) return false;
        song={...data,sections:normalizeSections(data.sections)};
        return true;
    }catch(_){ return false; }
}

async function loadFromFirebaseSong(id){
    if(!id) return false;
    // Use a previously loaded master song immediately, then refresh it in the
    // background. This removes the Firestore round-trip from the visible load
    // path when the user has already opened the song before.
    if(loadCachedFirebaseSong(id)){
        void refreshMasterSong(id).then(master=>{
            if(!master || String(song?.id||"")!==String(id)) return;
            song={...master,sections:normalizeSections(master.sections)};
            transposeSteps=Number(song.transpose||0);
            render();
        });
        return true;
    }
    const master=await refreshMasterSong(id);
    if(master){
        song=master;
        return true;
    }
    return false;
}

function loadFromLocalCustomSong(id){
    if(!id) return false;
    try { const list=JSON.parse(localStorage.getItem("worshipHubCustomSongs")||"[]"); const found=list.find(s=>String(s.id)===String(id)); if(found){song={...found,sections:normalizeSections(found.sections)}; return true;} }
    catch(error){ console.warn("Unable to load custom song:",error); }
    return false;
}

let bootPromise=null;
let customPresentationSectionIndex=0;
// The planner ID in the URL (?serviceId=...) is the authoritative launch context.
// Adopt it BEFORE anything reads localStorage, one key at a time, so a failed
// write (e.g. full browser storage) can never make the page ignore the planner
// and open a single song instead of the whole Service Planner.
function adoptUrlServiceContext(){
    const urlServiceId=String(new URLSearchParams(location.search).get("serviceId")||"").trim();
    if(!urlServiceId) return false;
    const set=(k,v)=>{try{localStorage.setItem(k,v);}catch(_){}};
    let previous="";try{previous=String(localStorage.getItem("currentServiceId")||"");}catch(_){}
    if(previous!==urlServiceId){try{localStorage.removeItem("currentServiceSnapshot");}catch(_){} set("currentSongIndex","0");}
    set("currentServiceId",urlServiceId);
    set("resumePresentation","true");
    set("presentationMode","service");
    return true;
}
function serviceLaunchRequested(){
    adoptUrlServiceContext();
    let id="",resume="";
    try{id=localStorage.getItem("currentServiceId")||"";resume=localStorage.getItem("resumePresentation")||"";}catch(_){}
    if(new URLSearchParams(location.search).get("serviceId")) return true;
    return !!id && resume==="true";
}
async function load(){
    if(bootPromise) return bootPromise;
    bootPromise=(async()=>{
        if(loading || song) return !!song;
        loading=true;
        const params=new URLSearchParams(location.search);
        const id=params.get("id");
        index=Number(localStorage.getItem("currentSongIndex")||0);
        const hasService=serviceLaunchRequested();
        const resumePresentation=hasService;

        // A service requires the authenticated UID. Do not start a competing
        // direct-song read before Auth resolves; that used to cause duplicate
        // Firestore reads and a race between the service and song loaders.
        let found=false;
        if(hasService && resumePresentation){
            // Wait for Firebase Auth to finish restoring the session. Once it has
            // resolved (even with no user) loadFromService() falls back to the local
            // planner snapshot instead of leaving a blank "Song could not be loaded".
            if(!auth.currentUser && !authResolved){ loading=false; return false; }
            found=await loadFromService();
        }else{
            // Prefer local sources for direct Song Page opens. A locally saved
            // Add Song must never wait for Firebase before it can be displayed.
            found=loadFromLocalCustomSong(id);
            if(!found) found=loadCachedFirebaseSong(id);

            if(found){
                // Refresh Firebase only after the song is already visible.
                if(id){
                    void refreshMasterSong(id).then(master=>{
                        if(!master || String(song?.id||"")!==String(id||"")) return;
                        song={...song,...master,sections:normalizeSections(master.sections)};
                        transposeSteps=Number(song.transpose||0);
                        render();
                        if(multiScreenIsOutput){multiScreenLastOutputState=multiScreenMessage();renderMultiScreenOutput(multiScreenLastOutputState);}
                        multiScreenResync();
                    }).catch(()=>{});
                }
            }else{
                found=await loadFromFirebaseSong(id);
            }
            if(!found) service=null;
        }

        if(!found){
            document.getElementById("stage")?.replaceChildren(Object.assign(document.createElement("div"),{className:"empty",textContent:"Song could not be loaded."}));
            updateCounter(); loading=false;
            // Started from the app start page: still open the Multi Screen so the
            // user can pick songs / a service from the library.
            if(params.get("multiScreenStart")==="1"){
                try{localStorage.setItem("presentationMode","service");}catch(_){}
                setTimeout(()=>{try{multiScreenOpenControl();renderMultiScreenControl();}catch(e){console.warn("Unable to auto-open Multi-Screen:",e);}},150);
            }
            return false;
        }
        transposeSteps=Number(song.transpose||0);
        render();
        bindServiceKeySaveButton();
        if(multiScreenIsOutput){
            multiScreenLastOutputState=multiScreenMessage();
            renderMultiScreenOutput(multiScreenLastOutputState);
        }
        loading=false;

        const paramsAfterLoad = new URLSearchParams(location.search);
        const startMultiScreenOnLoad = paramsAfterLoad.get("multiScreenStart") === "1" || localStorage.getItem("startMultiScreenOnLoad") === "true";
        let keepMultiScreenOpen=false;
        try{keepMultiScreenOpen=localStorage.getItem("chordioMultiScreenControlOpen")==="true";}catch(_){}
        if(startMultiScreenOnLoad || keepMultiScreenOpen){
            try{localStorage.setItem("chordioMultiScreenControlOpen","true");}catch(_){}
            try{localStorage.removeItem("startMultiScreenOnLoad");}catch(_){}
            localStorage.setItem("presentationMode","service");
            setTimeout(() => {
                try {
                    multiScreenOpenControl();
                    renderMultiScreenControl();
                    multiScreenBroadcast({sectionIndex:multiScreenCurrentSection});
                } catch(error) {
                    console.warn("Unable to auto-open Multi-Screen:", error);
                }
            }, 120);
        }
        return true;
    })();
    try{return await bootPromise;}finally{bootPromise=null;}
}

function chordRowFromPositions(line) {
    // chordText is the exact monospace row entered in Add Song. Keep every
    // space and every character position; only transpose the chord tokens.
    const stored = typeof line?.chordText === "string" ? line.chordText : "";
    if (stored.length || !Array.isArray(line?.chords) || !line.chords.length) {
        if (!stored.length) return "";
        return stored.replace(/\S+/g, token => transposeChord(token, transposeSteps));
    }

    const chords = line.chords;
    const maxEnd = chords.reduce((max,c)=>{
        const p=Math.max(0,Number(c?.position)||0);
        const t=String(c?.originalChord||c?.chord||"").trim();
        return Math.max(max,p+t.length);
    }, 1);
    const chars=Array.from({length:maxEnd},()=>" ");
    chords.slice().sort((a,b)=>(Number(a.position)||0)-(Number(b.position)||0)).forEach(c=>{
        const p=Math.max(0,Number(c?.position)||0);
        const t=transposeChord(String(c?.originalChord||c?.chord||""),transposeSteps);
        Array.from(t).forEach((ch,i)=>{const at=p+i;if(at>=chars.length)chars.push(ch);else chars[at]=(chars[at]===" "?ch:chars[at]+ch);});
    });
    return chars.join("");
}
function normalizePassingKey(value){
    const v=String(value||"C").trim().replace(/\s*(major|minor|maj|m)\s*$/i,"").replace(/[♯]/g,"#").replace(/[♭]/g,"b");
    return v || "C";
}
function passingKeyIndex(key){
    const sharp=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
    const flat={Db:"C#",Eb:"D#",Gb:"F#",Ab:"G#",Bb:"A#"};
    const root=normalizePassingKey(key).match(/^[A-G](?:#|b)?/i)?.[0]||"C";
    return sharp.indexOf(flat[root]||root);
}
function passingTransposeKey(key, steps){
    const sharp=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
    const flat=["C","Db","D","Eb","E","F","Gb","G","Ab","A","Bb","B"];
    const source=normalizePassingKey(key), root=source.match(/^[A-G](?:#|b)?/i)?.[0]||"C";
    const idx=(passingKeyIndex(root)+Number(steps||0)+120)%12;
    return /b/.test(root) ? flat[idx] : sharp[idx];
}
function customServiceKey(){
    // The Song Page is the live source of truth while the user transposes.
    // Do not wait for the debounced Firebase save before recalculating the
    // passing chords; use the current on-screen transpose immediately.
    const serviceSong=service?.songs?.[index];
    const baseKey = normalizePassingKey(
        song?.originalKey ||
        song?.baseKey ||
        serviceSong?.originalKey ||
        serviceSong?.baseKey ||
        song?.key ||
        serviceSong?.key ||
        "C"
    );
    return passingTransposeKey(baseKey, Number(transposeSteps) || 0);
}
function customPassingChords(){
    // Always calculate from the CURRENT Song Page key so + / - transpose
    // updates Return to Verse 1, Last 3, Outro and Spirit immediately.
    const key=customServiceKey();
    const result=[
        ["RETURN TO VERSE 1",passingTransposeKey(key,7)],
        ["LAST 3",passingTransposeKey(key,9)+"m"]
    ];
    if(String(song?.category||song?.genre||"").trim().toLowerCase()==="worship"){
        const plus5=passingTransposeKey(key,5);
        result.push(["OUTRO",`${plus5} → ${plus5}m → ${key}`]);
        result.push(["SINGING IN THE SPIRIT",`${key} → ${plus5}`]);
    }
    return result;
}
function renderCustomPassingChords(){
    const box=document.getElementById("customPresentationPassing");
    if(!box)return;
    const items=customPassingChords();
    box.className="custom-presentation-passing";
    box.innerHTML=items.map(([label,value],i)=>
        `${i?'<span class="custom-presentation-passing-separator">|</span>':''}<span class="custom-presentation-passing-item"><span class="custom-presentation-passing-label">${esc(label)}:</span><span class="custom-presentation-passing-value">${esc(value)}</span></span>`
    ).join("");
}


const PRESENTATION_LAYOUT_PREFIX = "chordioPresentationLayout:";

// A Service Planner may contain the same song more than once.  The song
// library id identifies the master song, not the occurrence inside the
// service.  Multi-Screen structure/layout must therefore be keyed by a
// stable service-song instance id so changing occurrence #1 never changes
// occurrence #2.
function currentServiceSongInstanceId(){
    const item=service?.songs?.[index];
    return String(item?._chordioInstanceId||"").trim();
}
function presentationLayoutIdentity(){
    const serviceId=localStorage.getItem("currentServiceId") || "standalone";
    const instanceId=currentServiceSongInstanceId();
    if(serviceId!=="standalone" && instanceId) return `instance:${instanceId}`;
    return String(song?.id || new URLSearchParams(location.search).get("id") || song?.title || "song");
}
function presentationLayoutStorageKey(){
    const serviceId=localStorage.getItem("currentServiceId") || "standalone";
    return PRESENTATION_LAYOUT_PREFIX + String(serviceId) + ":" + presentationLayoutIdentity();
}
function legacyPresentationLayoutForCurrentOccurrence(serviceLayouts){
    const legacyKey=String(song?.id||"");
    if(!legacyKey || !serviceLayouts?.[legacyKey]) return null;
    const matches=(service?.songs||[]).reduce((n,item)=>n+(String(item?.id||"")===legacyKey?1:0),0);
    if(matches<=1) return serviceLayouts[legacyKey];
    // Existing versions stored layouts by master song id.  For a duplicated
    // song, keep that old layout only for the first occurrence; later copies
    // start independently with the default structure.  Once edited/saved,
    // every occurrence uses its own stable instance key.
    const first=(service?.songs||[]).findIndex(item=>String(item?.id||"")===legacyKey);
    return Number(index)===first ? serviceLayouts[legacyKey] : null;
}
function defaultPresentationLayout(){
    return normalizeSections(song?.sections || []).map((section,index)=>({id:index,type:String(section?.type||""),number:String(section?.number||""),visible:true}));
}
function getPresentationLayout(){
    const defaults=defaultPresentationLayout();
    const serviceLayouts=service?.presentationLayouts || {};
    const serviceId=localStorage.getItem("currentServiceId");
    const instanceId=currentServiceSongInstanceId();
    const serviceSaved=serviceId && song?.id && instanceId ? serviceLayouts[String(instanceId)] : null;
    const legacySaved=serviceId && song?.id ? legacyPresentationLayoutForCurrentOccurrence(serviceLayouts) : null;
    try{
        const raw=serviceSaved || legacySaved || JSON.parse(localStorage.getItem(presentationLayoutStorageKey())||"null");
        if(!Array.isArray(raw)||!raw.length)return defaults;
        const byId=new Map(defaults.map(item=>[Number(item.id),item])), result=[];
        raw.forEach(item=>{const id=Number(item?.id);if(!byId.has(id))return;result.push({...byId.get(id),visible:item.visible!==false});byId.delete(id);});
        byId.forEach(item=>result.push(item));
        return result;
    }catch(_){return defaults;}
}
async function savePresentationLayout(layout){
    try{localStorage.setItem(presentationLayoutStorageKey(),JSON.stringify(layout));}catch(_){}
    const serviceId=localStorage.getItem("currentServiceId");
    if(!serviceId || !song?.id || !service) return true;
    const instanceId=currentServiceSongInstanceId();
    const storageKey=instanceId || String(song.id);
    const presentationLayouts={...(service.presentationLayouts||{}),[storageKey]:layout};
    service={...service,presentationLayouts};
    try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
    if(auth.currentUser){
        try{
            await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{presentationLayouts,updatedAt:serverTimestamp()},{merge:true});
            return true;
        }catch(error){console.warn("Unable to save service-specific presentation structure:",error);return false;}
    }
    return true;
}
function applyPresentationLayout(sections){
    const source=normalizeSections(sections||[]), ordered=[];
    getPresentationLayout().forEach(item=>{const section=source[Number(item.id)];if(section&&item.visible!==false)ordered.push(section);});
    return ordered;
}
function presentationSectionLabel(section,index){
    return `${section?.type||""} ${section?.number||""}`.trim() || `Section ${index+1}`;
}
function renderPresentationLayoutPanel(){
    const panel=document.getElementById("customPresentationLayoutPanel"), list=document.getElementById("customPresentationLayoutList");
    if(!panel||!list||!song)return;
    const layout=getPresentationLayout(); list.innerHTML="";
    layout.forEach((item,pos)=>{
        const row=document.createElement("div");row.className="custom-layout-row"+(item.visible===false?" is-hidden":"");
        const num=document.createElement("span");num.className="custom-layout-number";num.textContent=String(pos+1);
        const name=document.createElement("span");name.className="custom-layout-name";name.textContent=presentationSectionLabel(song.sections?.[item.id],item.id);
        const up=document.createElement("button");up.type="button";up.className="custom-layout-move";up.textContent="↑";up.title="Move section up";up.disabled=pos===0;
        up.onclick=()=>{const next=getPresentationLayout();[next[pos-1],next[pos]]=[next[pos],next[pos-1]];void savePresentationLayout(next).then(()=>{customPresentationSectionIndex=0;renderPresentationLayoutPanel();renderCustomPresentation();});};
        const down=document.createElement("button");down.type="button";down.className="custom-layout-move";down.textContent="↓";down.title="Move section down";down.disabled=pos===layout.length-1;
        down.onclick=()=>{const next=getPresentationLayout();[next[pos],next[pos+1]]=[next[pos+1],next[pos]];void savePresentationLayout(next).then(()=>{customPresentationSectionIndex=0;renderPresentationLayoutPanel();renderCustomPresentation();});};
        const visible=document.createElement("label");visible.className="custom-layout-visible";
        const check=document.createElement("input");check.type="checkbox";check.checked=item.visible!==false;
        check.onchange=()=>{const next=getPresentationLayout();next[pos].visible=check.checked;void savePresentationLayout(next).then(()=>{customPresentationSectionIndex=0;renderPresentationLayoutPanel();renderCustomPresentation();});};
        visible.append(check,document.createTextNode("Show"));row.append(num,name,up,down,visible);list.appendChild(row);
    });
}
function bindPresentationLayoutControls(){
    const btn=document.getElementById("customPresentationLayout"),panel=document.getElementById("customPresentationLayoutPanel");
    const close=document.getElementById("customPresentationLayoutClose"),reset=document.getElementById("customPresentationLayoutReset");
    if(btn&&!btn.dataset.bound){btn.dataset.bound="1";btn.onclick=()=>{if(!panel)return;renderPresentationLayoutPanel();panel.hidden=!panel.hidden;};}
    if(close&&!close.dataset.bound){close.dataset.bound="1";close.onclick=()=>{if(panel)panel.hidden=true;};}
    if(reset&&!reset.dataset.bound){reset.dataset.bound="1";reset.onclick=()=>{void savePresentationLayout(defaultPresentationLayout()).then(()=>{customPresentationSectionIndex=0;renderPresentationLayoutPanel();renderCustomPresentation();});};}
}

function renderCustomPresentation(){
    const output=document.getElementById("customPresentationLyrics");
    if(!output||!song)return;
    output.innerHTML="";

    const grid=document.createElement("div");
    grid.className="custom-presentation-grid";
    output.appendChild(grid);

    // ONE COLUMN ONLY: every section remains in normal reading order.
    const column=document.createElement("div");
    column.className="custom-presentation-column";
    grid.appendChild(column);

    const sections=wrappedSectionsForDisplay(applyPresentationLayout(song.sections), output, 32);
    customPresentationSectionIndex=Math.max(0, Math.min(customPresentationSectionIndex, sections.length-1));

    sections.forEach((section,sectionIndex)=>{
        const sec=document.createElement("section");
        sec.className="custom-presentation-section";
        sec.dataset.sectionIndex=String(sectionIndex);
        sec.id=`customPresentationSection-${sectionIndex}`;
        const title=document.createElement("div");
        title.className="custom-presentation-section-title";
        title.textContent=`${section.type||""} ${section.number||""}`.trim();
        sec.appendChild(title);

        (section.lines||[]).forEach(line=>{
            const pair=document.createElement("div");
            pair.className="custom-presentation-line";
            const chordText=chordRowFromPositions(line);
            if(chordText){
                const ch=document.createElement("div");
                ch.className="custom-presentation-chord";
                ch.textContent=chordText;
                pair.appendChild(ch);
            }
            const ly=document.createElement("div");
            ly.className="custom-presentation-lyric";
            ly.textContent=String(line.lyrics||"");
            pair.appendChild(ly);
            sec.appendChild(pair);
        });
        column.appendChild(sec);
    });

    const t=document.getElementById("customPresentationTitle");
    if(t)t.textContent=song.title||"Untitled Song";
    const k=document.getElementById("customPresentationKey");
    const pageKey = String(document.getElementById("songKey")?.textContent || "").trim();
    const authoritativeKey = pageKey || customServiceKey();
    if(k)k.textContent=`Key: ${authoritativeKey || "—"}`;
    renderCustomPassingChords();
    renderCustomNextPreview();
    renderCustomPresentationNote();
    renderServiceSongTools();
    updateCounter();
    updateCustomPresentationSectionButtons();
    // Always show the selected section after re-rendering.
    requestAnimationFrame(()=>selectCustomPresentationSection(customPresentationSectionIndex,false));
    if(!multiScreenIsOutput) { multiScreenCurrentSection=customPresentationSectionIndex; multiScreenBroadcast({}); renderMultiScreenSectionButtons(); }
}
function selectCustomPresentationSection(index,smooth=true){
    const output=document.getElementById("customPresentationLyrics");
    if(!output)return;
    const section=output.querySelector(`#customPresentationSection-${Number(index)}`);
    if(section) section.scrollIntoView({behavior:smooth?"smooth":"auto",block:"start"});
}
function updateCustomPresentationSectionButtons(){
    const sections=document.querySelectorAll("#customPresentationLyrics .custom-presentation-section");
    const atStart=customPresentationSectionIndex<=0;
    const atEnd=customPresentationSectionIndex>=sections.length-1;
    ["customPresentationSectionPrev","customPresentationSectionPrevBottom"].forEach(id=>{
        const el=document.getElementById(id); if(el) el.disabled=atStart;
    });
    ["customPresentationSectionNext","customPresentationSectionNextBottom"].forEach(id=>{
        const el=document.getElementById(id); if(el) el.disabled=atEnd;
    });
}
function goCustomPresentationSection(delta){
    const sections=document.querySelectorAll("#customPresentationLyrics .custom-presentation-section");
    if(!sections.length)return;
    const next=Math.max(0,Math.min(customPresentationSectionIndex+delta,sections.length-1));
    if(next===customPresentationSectionIndex)return;
    customPresentationSectionIndex=next;
    selectCustomPresentationSection(next,true);
    updateCustomPresentationSectionButtons();
    multiScreenCurrentSection=next;
    if(!multiScreenIsOutput) { multiScreenBroadcast({sectionIndex:next}); renderMultiScreenSectionButtons(); renderMultiLivePreview(); }
}
function currentPresentationNote(){
    return String(service?.songs?.[index]?.presentationNote || "");
}

function renderCustomPresentationNote(){
    const panel=document.getElementById("customPresentationNotePanel");
    const input=document.getElementById("customPresentationNote");
    const status=document.getElementById("customPresentationNoteStatus");
    const save=document.getElementById("customPresentationNoteSave");
    if(!panel||!input) return;
    const hasService=!!localStorage.getItem("currentServiceId") && !!service?.songs?.[index];
    panel.style.display=hasService?"block":"none";
    input.value=hasService?currentPresentationNote():"";
    input.disabled=!hasService;
    if(save) save.disabled=!hasService;
    if(status) status.textContent="";
}

async function saveCustomPresentationNote(){
    const serviceId=localStorage.getItem("currentServiceId");
    const input=document.getElementById("customPresentationNote");
    const status=document.getElementById("customPresentationNoteStatus");
    const save=document.getElementById("customPresentationNoteSave");
    if(!serviceId || !service?.songs?.[index] || !input) return;
    const note=String(input.value||"").trim();
    const updatedSongs=service.songs.map((item,i)=>i===index?{...item,presentationNote:note}:item);
    const updatedService={...service,songs:updatedSongs};
    if(save) save.disabled=true;
    if(status) status.textContent="Saving...";
    try{
        if(auth.currentUser){
            await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{songs:updatedSongs,updatedAt:serverTimestamp()},{merge:true});
        }
        // Always keep the current snapshot in sync. In Guest mode this is a
        // local-only edit; a signed-in user also gets the Firebase save above.
        service=updatedService;
        try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
        localStorage.setItem("worshipHubServiceNoteUpdate",JSON.stringify({serviceId:String(serviceId),songIndex:index,note,updatedAt:Date.now()}));
        window.dispatchEvent(new CustomEvent("worshiphub:service-note-updated",{detail:{id:String(serviceId),songIndex:index,note,service:updatedService}}));
        renderServiceSongTools();
        renderMultiServiceSongs();
        multiScreenBroadcast({});
        if(status) status.textContent="Saved";
        setTimeout(()=>{if(status) status.textContent="";},1600);
    }catch(error){
        console.error("Unable to save presentation note:",error);
        if(status) status.textContent="Save failed";
        alert("Unable to save the song note to this Service Planner. Please check your Firebase permissions.");
    }finally{
        if(save) save.disabled=false;
    }
}

function renderServiceSongTools(){
    const note=document.getElementById("serviceSongNote");
    const status=document.getElementById("serviceSongNoteStatus");
    const prev=document.getElementById("serviceSongPrevious");
    const next=document.getElementById("serviceSongNext");
    const pos=document.getElementById("serviceSongPosition");
    const hasService=!!localStorage.getItem("currentServiceId") && !!service && Array.isArray(service.songs) && !!service.songs[index];
    if(note){note.value=hasService?String(service.songs[index]?.presentationNote||""):"";note.disabled=!hasService;}
    const atStart=!hasService||index<=0;
    const atEnd=!hasService||index>=service.songs.length-1;
    if(prev)prev.disabled=atStart;
    if(next)next.disabled=atEnd;
    if(pos)pos.textContent=hasService?`SONG ${index+1} OF ${service.songs.length}`:"STANDALONE SONG";
    if(status)status.textContent="";
    const saved=document.getElementById("savedServiceNote");
    if(saved){
        const value=hasService?String(service.songs[index]?.presentationNote||"").trim():"";
        saved.textContent=value;
        saved.hidden=!value;
    }
}

async function saveServiceSongNote(){
    const serviceId=localStorage.getItem("currentServiceId");
    const noteInput=document.getElementById("serviceSongNote");
    const status=document.getElementById("serviceSongNoteStatus");
    const save=document.getElementById("serviceSongNoteSave");
    if(!serviceId||!service?.songs?.[index]||!noteInput)return;
    const note=String(noteInput.value||"").trim();
    const updatedSongs=service.songs.map((item,i)=>i===index?{...item,presentationNote:note}:item);
    const updatedService={...service,songs:updatedSongs};
    if(save)save.disabled=true;
    if(status)status.textContent="Saving...";
    try{
        if(auth.currentUser){
            await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{songs:updatedSongs,updatedAt:serverTimestamp()},{merge:true});
        }
        service=updatedService;
        try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
        localStorage.setItem("worshipHubServiceNoteUpdate",JSON.stringify({serviceId:String(serviceId),songIndex:index,note,updatedAt:Date.now()}));
        window.dispatchEvent(new CustomEvent("worshiphub:service-note-updated",{detail:{id:String(serviceId),songIndex:index,note,service:updatedService}}));
        renderCustomPresentationNote();
        renderServiceSongTools();
        renderMultiServiceSongs();
        multiScreenBroadcast({});
        if(status)status.textContent="Saved — available in Multi-Screen";
        setTimeout(()=>{if(status)status.textContent="";},1800);
    }catch(error){
        console.error("Unable to save Service Note:",error);
        if(status)status.textContent="Save failed";
        alert("Unable to save the Service Note. Please check your Firebase permissions.");
    }finally{if(save)save.disabled=false;}
}

async function goServiceSong(delta){
    if(!service||!Array.isArray(service.songs))return;
    const target=index+Number(delta||0);
    if(target<0||target>=service.songs.length)return;
    await loadServiceIndex(target);
    renderServiceSongTools();
}

function renderCustomNextPreview(){
    const p=document.getElementById("customNextSongPreview"); if(!p)return;
    const next=service?.songs?.[index+1]; p.innerHTML="";
    const label=document.createElement("span");label.className="custom-next-label";label.textContent="NEXT SONG";p.appendChild(label);
    const title=document.createElement("strong");title.className="custom-next-title";title.textContent=next?.title||"END OF SERVICE";p.appendChild(title);
    if(next){
        const key=document.createElement("span");key.className="custom-next-key";key.textContent=`Service Key: ${next.serviceKey||next.key||next.originalKey||"—"}`;p.appendChild(key);
        p.onclick=()=>redirectSong(next,index+1);
        p.onkeydown=(e)=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();redirectSong(next,index+1);}};
    }else{p.onclick=null;p.onkeydown=null;}
    p.style.display="flex";
}
async function enterCustomFullscreen(){const s=document.getElementById("customPresentationScreen");if(!s||document.fullscreenElement)return;try{await s.requestFullscreen();}catch(_){try{await document.documentElement.requestFullscreen();}catch(__){}}}
async function exitCustomFullscreen(){if(document.fullscreenElement){try{await document.exitFullscreen();}catch(_){}}}
async function startCustomPresentation(){
    if(!song)return;
    const s=document.getElementById("customPresentationScreen");
    if(!s)return;
    document.body.classList.add("custom-presentation-active");
    s.classList.add("show");
    s.style.display="flex";
    renderCustomPresentation();
    // User gesture is not guaranteed when launched by Service Planner, so
    // fullscreen may be rejected. The presentation remains visible and
    // scrollable even when browser fullscreen permission is unavailable.
    try{ await enterCustomFullscreen(); }catch(_){ }
}
async function exitCustomPresentation(){const s=document.getElementById("customPresentationScreen");if(s){s.classList.remove("show");s.style.display="none";}document.body.classList.remove("custom-presentation-active");await exitCustomFullscreen();}

async function loadServiceIndex(targetIndex){
    if(!service || !Array.isArray(service.songs)) return false;
    const target=Number(targetIndex);
    if(!Number.isInteger(target) || target<0 || target>=service.songs.length) return false;
    const candidate=service.songs[target];
    if(!candidate) return false;
    index=target;
    multiActivePageSlide=null;
    multiSelectedPageSlideIndex=-1;
    customPresentationSectionIndex=0;
    localStorage.setItem("currentSongIndex",String(index));
    song=applyServiceKeyToSong({...candidate,sections:normalizeSections(candidate.sections)});
    transposeSteps=Number(song.transpose||0);
    render();
    renderServiceSongTools();
    if(document.getElementById("customPresentationScreen")?.classList.contains("show")) renderCustomPresentation();
    if(candidate.id){
        void refreshMasterSong(candidate.id).then(master=>{
            if(!master || String(song?.id||"")!==String(candidate.id||"")) return;
            song=applyServiceKeyToSong({...candidate, sections:normalizeSections(master.sections)}, master);
            transposeSteps=Number(song.transpose||0);
            render();
            if(document.getElementById("customPresentationScreen")?.classList.contains("show")) renderCustomPresentation();
            multiScreenResync();
        });
    }
    return true;
}
async function selectMultiScreenQueueEntry(qIndex){
    const queue=multiScreenQueue();
    const q=queue[Number(qIndex)];
    if(!q)return false;
    multiScreenQueueIndex=Number(qIndex);
    multiActivePageSlide=null;
    multiSelectedPageSlideIndex=-1;
    if(q.type==="presentation"){
        const source=service?.songs?.find(x=>String(x?.id||"")===String(q.item?.presentationForSongId||""));
        if(source){
            index=service.songs.indexOf(source);
            song=applyServiceKeyToSong({...source,sections:normalizeSections(source.sections)});
            transposeSteps=Number(song.transpose||0);
        }else{
            song=applyServiceKeyToSong({...q.item,sections:normalizeSections(q.item?.sections||[])});
            index=0;
            transposeSteps=Number(song.transpose||0);
        }
        multiActivePageSlide=q.item?.presentationSlide?{...q.item.presentationSlide,index:q.item.presentationSlideIndex??0}:null;
    }else{
        const songIndex=Number.isInteger(Number(q.sourceIndex))&&Number(q.sourceIndex)>=0?Number(q.sourceIndex):service.songs.findIndex(x=>String(x?.id||"")===String(q.id||""));
        if(songIndex<0||songIndex>=service.songs.length)return false;
        await loadServiceIndex(songIndex);
    }
    renderMultiScreenControl();
    multiScreenBroadcast({sectionIndex:multiScreenCurrentSection,activePageSlide:multiActivePageSlide});
    return true;
}
async function stopCustomService(){
    localStorage.removeItem("currentServiceId");
    localStorage.removeItem("currentSongIndex");
    localStorage.removeItem("resumePresentation");
    localStorage.removeItem("presentationMode");
    await exitCustomPresentation();
    alert("Service stopped.");
}


function printCustomSong(){
    if(!song) return;

    if(window.chordioPrint&&typeof window.chordioPrint.open==="function"){
        const secs=normalizeSections(song.sections);
        const typeCount={};
        secs.forEach(s=>{const t=String(s.type||"").trim().toLowerCase();typeCount[t]=(typeCount[t]||0)+1;});
        window.chordioPrint.open({
            title:song.title||"Untitled Song",
            artist:song.artist||"",
            key:customServiceKey()||song.originalKey||song.key||"",
            sections:secs.map(section=>{
                const t=String(section.type||"").trim().toLowerCase();
                const label=typeCount[t]>1?`${section.type||""} ${section.number||""}`.trim():String(section.type||"").trim();
                return {
                    label:label||"Section",
                    lines:(section.lines||[]).map(line=>({
                        chords:transposeChord(line.chordText||chordRowFromPositions(line),transposeSteps),
                        lyrics:line.lyrics||""
                    }))
                };
            })
        });
        return;
    }

    // Build a clean print-only document. There is intentionally no preview/modal:
    // the browser's normal print dialog opens immediately.
    const root=document.createElement("div");
    root.id="worshipHubPrintRoot";
    root.className="chordio-direct-print-root";

    const passingItems=customPassingChords();
    const passingText=passingItems.map(([label,value])=>`${label}: ${value}`).join("  |  ");
    const serviceKey=customServiceKey();
    const serviceNote=String(service?.songs?.[index]?.presentationNote || service?.songs?.[index]?.serviceNote || service?.songs?.[index]?.note || "").trim();

    root.innerHTML=`
      <div class="print-song-header">
        <div class="print-song-title">${esc(song.title||"Untitled Song")}</div>
        <div class="print-song-artist">${esc(song.artist||"")}</div>
        <div class="print-song-key"><span class="print-song-key-label">SONG KEY:</span> <span class="print-song-key-value">${esc(serviceKey||song.originalKey||song.key||"—")}</span></div>
        <div class="print-song-passing"><span class="print-song-passing-label">PASSING CHORDS:</span> ${passingItems.map(([label,value],i)=>`<span class="print-passing-item"><span class="print-passing-label">${esc(label)}:</span> <span class="print-passing-value">${esc(value)}</span></span>${i<passingItems.length-1?' <span class="print-passing-separator">|</span> ':''}`).join("")}</div>
        <div class="print-song-rule"></div>
      </div>
      ${serviceNote ? `<div class="print-service-note"><span class="print-service-note-label">SERVICE NOTE</span><span class="print-service-note-text">${esc(serviceNote)}</span></div>` : ""}
      <div class="print-song-content">
        <div class="wh-print-source-content song"></div>
      </div>`;

    const source=root.querySelector(".wh-print-source-content.song");

    normalizeSections(song.sections).forEach(section=>{
        const sec=document.createElement("section");
        sec.className="song-section";
        const title=document.createElement("div");
        title.className="section-title";
        title.textContent=`${section.type||""} ${section.number||""}`.trim();
        sec.appendChild(title);

        (section.lines||[]).forEach(line=>{
            const row=document.createElement("div");
            row.className="song-line";

            const chord=document.createElement("span");
            chord.className="chord";
            chord.textContent=transposeChord(
                line.chordText||chordRowFromPositions(line),
                transposeSteps
            );

            const lyric=document.createElement("span");
            lyric.className="print-lyric-text";
            lyric.textContent=line.lyrics||"";

            row.appendChild(chord);
            row.appendChild(document.createElement("br"));
            row.appendChild(lyric);
            sec.appendChild(row);
        });

        source.appendChild(sec);
    });

    document.getElementById("worshipHubPrintRoot")?.remove();
    document.body.appendChild(root);
    document.body.classList.add("chordio-direct-printing");

    const cleanup=()=>{
        document.body.classList.remove("chordio-direct-printing");
        root.remove();
        window.removeEventListener("afterprint",cleanup);
    };
    window.addEventListener("afterprint",cleanup);

    // Give the browser one paint so the print stylesheet can measure the
    // two-column A4 layout before the native print dialog opens.
    requestAnimationFrame(()=>window.print());
}


// CHORDIO MULTI-SCREEN OUTPUT CONTROL
let multiScreenChannel = null;
let multiScreenWindows = {};
let multiScreenModes = (()=>{ try { const saved=JSON.parse(localStorage.getItem("chordioMultiScreenModes")||"null"); return {1:saved?.[1]||"lyrics",2:saved?.[2]||"lyrics",3:saved?.[3]||"lyrics",4:saved?.[4]||"chords"}; } catch(_) { return {1:"lyrics",2:"lyrics",3:"lyrics",4:"chords"}; } })();
let multiScreenBackgroundModes = (()=>{ try { const saved=JSON.parse(localStorage.getItem("chordioMultiScreenBackgroundModes")||"null"); return {1:saved?.[1]||"common",2:saved?.[2]||"common",3:saved?.[3]||"common",4:saved?.[4]||"common"}; } catch(_) { return {1:"common",2:"common",3:"common",4:"common"}; } })();
let multiScreenEnabled = (()=>{ try { const saved=JSON.parse(localStorage.getItem("chordioMultiScreenEnabled")||"null"); return {1:saved?.[1]!==false,2:saved?.[2]!==false,3:saved?.[3]!==false,4:saved?.[4]!==false}; } catch(_) { return {1:true,2:true,3:true,4:true}; } })();
let multiScreenIsOutput = false;
let multiScreenDisplayId = "";
let multiScreenLastOutputState = null;
let multiScreenCurrentSection = 0;
let multiActivePageSlide = null;
let multiSelectedPageSlideIndex = -1;
let multiScreenQueueIndex = 0;
let multiScreenPreviewCount = (()=>{ try { const n=Number(localStorage.getItem("chordioMultiScreenPreviewCount")||4); return Math.max(1,Math.min(4,n)); } catch(_) { return 4; } })();
let multiScreenPreviewSlots = (()=>{ try { const a=JSON.parse(localStorage.getItem("chordioMultiScreenPreviewSlots")||"null"); if(Array.isArray(a)&&a.length) return a.map(Number).filter(n=>n>=1&&n<=4).slice(0,4); } catch(_){} return [1,2,3,4]; })();
let multiScreenPreviewExpanded = 0;
let multiScreenBackground = (()=>{ try{return JSON.parse(localStorage.getItem("chordioMultiScreenBackground")||"null")||{type:"none",url:""};}catch(_){return {type:"none",url:""};} })();
let multiScreenSongBackgrounds = (()=>{ try{return JSON.parse(localStorage.getItem("chordioMultiScreenSongBackgrounds")||"null")||{};}catch(_){return {};} })();
function multiScreenSongBackgroundKey(data=song){
    const serviceId=String(localStorage.getItem("currentServiceId")||service?.id||"service");
    const songId=String(data?.id||data?.title||"song");
    return `${serviceId}::${songId}`;
}
function getMultiScreenSongBackground(data=song){const key=multiScreenSongBackgroundKey(data);return multiScreenSongBackgrounds[key]||((service?.multiScreenSongBackgrounds||{})[key]||null)||null;}
function getMultiScreenActiveBackground(data=song){return getMultiScreenSongBackground(data)||multiScreenBackground||{type:"none",url:""};}

/* The COMMON background is scoped to the selected Service Planner.
   localStorage is only a short-lived fallback for older planners/guest mode. */
function loadServiceScopedMultiBackground(){
    const saved=service?.multiScreenBackground;
    if(saved && typeof saved==="object"){
        multiScreenBackground={type:saved.type||"none",url:saved.url||""};
    }else{
        multiScreenBackground={type:"none",url:""};
    }
    multiScreenSongBackgrounds={...(service?.multiScreenSongBackgrounds||{})};
    try{
        localStorage.setItem("chordioMultiScreenBackground",JSON.stringify(multiScreenBackground));
        localStorage.setItem("chordioMultiScreenSongBackgrounds",JSON.stringify(multiScreenSongBackgrounds));
    }catch(_){}
}

const CHORDIO_CMG_BACKGROUNDS=["CMG - Neon Box Elevate.jpg","CMG - Foil Vibes Flash 17.jpg","CMG - Nature Tone Field.jpg","CMG - Line Blast Cross.jpg","CMG - Northern Pine Shadows.jpg","CMG - Water Wonder Descending.jpg","CMG - Hot Paint Fire Cross.jpg","CMG - Cross Tone 12.jpg","CMG - Dot Spin Vortex.jpg","CMG - Glitter Bliss Lava.jpg","CMG - Geometric Gold Alt 21.jpg","CMG - Northern Pine Dark Wood.jpg","CMG - Glitter Bliss 08.jpg","CMG - Sonic Bricks 18.jpg","CMG - CMG Remix 01-08.jpg","CMG - Nature King 17.jpg","CMG - Cross Tone 03.jpg","CMG - Glitter Bliss Galaxy.jpg","CMG - Summer Splash 10.jpg","CMG - Glitter Bliss 05.jpg","CMG - Vivid Haze Double.jpg","CMG - Nature Tone Clean 19.jpg","CMG - Candle Light Cluster.jpg","CMG - Night Stars 08.jpg","CMG - Foil Vibes Flash 03.jpg","CMG - Stained Glass Ocean.jpg","CMG - CMG Remix 02-08.jpg","CMG - Liquid Lines 15.jpg","CMG - Foil Vibes Flash 16.jpg","CMG - Simple Nature Snow 01.jpg","CMG - Summer Splash Blank.jpg","CMG - Stained Glass Sun Flare.jpg","CMG - Northern Pine Blank.jpg","CMG - Hope Starts Here Blank.jpg","CMG - Foil Vibes 08.jpg","CMG - Glitter Bliss 15.jpg","CMG - Nature King 21.jpg","CMG - Noise Play Ocean.jpg","CMG - Trend Lines Rainbow.jpg","CMG - Nature Tone Clean 12.jpg","CMG - Forest Shine 04.jpg","CMG - Fun Grunge Fire.jpg","CMG - Noise Play Upside.jpg","CMG - Feather Flow Blank.jpg","CMG - Glitter Bliss Ocean.jpg","CMG - Summer Ocean 14.jpg","CMG - Geometric Gold Holiday.jpg","CMG - LED Go 16.jpg","CMG - Crystal Gold Neue.jpg","CMG - LED Blitz Cross.jpg","CMG - Glitter Bliss Special.jpg","CMG - Praise His Name Shine.jpg","CMG - Ocean Vibes Clean 05.jpg","CMG - Water Wonder Darkness.jpg","CMG - The Best Is Yet To Come Blank.jpg","CMG - Northern Pine White Marble.jpg","CMG - Glitter Bliss Blast.jpg","CMG - Digital Mountains 07.jpg","CMG - Kaleidoscope Lines 14.jpg","CMG - Forest Shine 10.jpg","CMG - Bright Mountains 01.jpg","CMG - Noise Play Flash 03.jpg","CMG - CMG Remix 02-12.jpg","CMG - Bright Mountains 09.jpg","CMG - CMG Remix 02-06.jpg","CMG - Scenic Splash 06.jpg","CMG - Stained Glass Shine 02.jpg","CMG - Steel Bokeh Eden.jpg","CMG - Glitter Bliss Eve.jpg","CMG - Smooth Candy 09.jpg","CMG - Ink Tones Space Galaxy.jpg","CMG - Spring Watercolor Blue.jpg","CMG - Glitter Bliss Bright Star.jpg","CMG - Iridescent Flow 11.jpg","CMG - Simple Nature Snow 03.jpg","CMG - Forest Shine 11.jpg","CMG - Water Wonder Perfect.jpg","CMG - Dot Spin Warp.jpg","CMG - Doutone Mist 01.jpg","CMG - Night Stars 04.jpg","CMG - Rail Glitch Tech 05.jpg","CMG - Waters Edge Waterfall.jpg","CMG - Jesus Lives Blank.jpg","CMG - Split Smoke Clean 13.jpg","CMG - Bright Future Blaze.jpg","CMG - Waters Edge Majestic.jpg","CMG - Foil Shapes 08.jpg","CMG - Jewel Edge 12.jpg","CMG - Split Smoke Ocean.jpg","CMG - Iridescent Flow 12.jpg","CMG - CMG Remix 01-02.jpg","CMG - Stained Glass Shine 11.jpg","CMG - Stained Glass Ice.jpg","CMG - Nature Tone Waterfall.jpg","CMG - Glitter Gold Trees.jpg","CMG - Split Smoke Clean 16.jpg","CMG - Northern Pine Boxwood.jpg","CMG - Foil Vibes Flash 12.jpg","CMG - CMG Remix 02-02.jpg"];
const CHORDIO_UPLOADED_BG_DB="chordioUploadedBackgroundsDB";
const CHORDIO_UPLOADED_BG_STORE="backgrounds";
function chordioOpenUploadedBackgroundDB(){
    return new Promise((resolve,reject)=>{
        try{
            const req=indexedDB.open(CHORDIO_UPLOADED_BG_DB,1);
            req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains(CHORDIO_UPLOADED_BG_STORE))db.createObjectStore(CHORDIO_UPLOADED_BG_STORE,{keyPath:"id"});};
            req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error||new Error("Unable to open background library"));
        }catch(e){reject(e);}
    });
}
function chordioGetUploadedBackgroundMeta(){try{return JSON.parse(localStorage.getItem("chordioUploadedBackgroundMeta")||"[]");}catch(_){return []}}
function chordioSetUploadedBackgroundMeta(list){try{localStorage.setItem("chordioUploadedBackgroundMeta",JSON.stringify(list));}catch(_){} }
async function chordioSaveUploadedBackground(file){
    const id="upload-"+Date.now()+"-"+Math.random().toString(36).slice(2,9);
    const item={id,name:String(file.name||"Uploaded Background"),type:String(file.type||"image/jpeg"),size:Number(file.size||0),createdAt:Date.now(),blob:file};
    const db=await chordioOpenUploadedBackgroundDB();
    await new Promise((resolve,reject)=>{const tx=db.transaction(CHORDIO_UPLOADED_BG_STORE,"readwrite");tx.objectStore(CHORDIO_UPLOADED_BG_STORE).put(item);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error("Unable to save background"));});
    db.close();
    const meta=chordioGetUploadedBackgroundMeta().filter(x=>x?.id!==id);meta.push({id,name:item.name,type:item.type,size:item.size,createdAt:item.createdAt});chordioSetUploadedBackgroundMeta(meta);
    return item;
}
async function chordioGetUploadedBackground(id){
    const db=await chordioOpenUploadedBackgroundDB();
    const item=await new Promise((resolve,reject)=>{const req=db.transaction(CHORDIO_UPLOADED_BG_STORE,"readonly").objectStore(CHORDIO_UPLOADED_BG_STORE).get(id);req.onsuccess=()=>resolve(req.result||null);req.onerror=()=>reject(req.error);});
    db.close();return item;
}
async function chordioResolveBackgroundUrl(url){
    const raw=String(url||"");
    if(!raw.startsWith("idb://"))return raw;
    const item=await chordioGetUploadedBackground(raw.slice(6));
    if(!item?.blob)return "";
    return URL.createObjectURL(item.blob);
}
function chordioIsVideoType(type){return String(type||"").toLowerCase().startsWith("video/");}
async function chordioResolveBackgroundForDisplay(bg){
    if(!bg||!bg.url)return {type:bg?.type||"none",url:""};
    const url=await chordioResolveBackgroundUrl(bg.url);
    return {...bg,url};
}
function chordioCmgBackgroundUrl(name){return "backgrounds/cmg/"+encodeURIComponent(String(name||"")).replace(/%2F/g,"/");}
function chordioUploadedBackgroundUrl(id){return "idb://"+String(id||"");}
async function initCmgBackgroundLibrary(){
    const select=document.getElementById("multiCmgBackground");
    if(!select)return;
    const metas=chordioGetUploadedBackgroundMeta();
    const signature=metas.map(x=>`${x.id}:${x.name}:${x.type}`).join("|");
    if(select.dataset.ready==="1"&&select.dataset.signature===signature)return;
    const previous=String(select.value||"");
    const builtIn=CHORDIO_CMG_BACKGROUNDS.map(name=>`<option value="${esc(name)}">${esc(name.replace(/^CMG\s*-\s*/i,""))}</option>`).join("");
    const uploaded=metas.map(item=>`<option value="${esc(chordioUploadedBackgroundUrl(item.id))}">MY UPLOAD — ${esc(item.name)}</option>`).join("");
    select.innerHTML='<option value="">— Select an image/video background —</option>'+builtIn+(uploaded?'<option disabled>──────── MY SAVED BACKGROUNDS ────────</option>'+uploaded:'');
    if(previous&&select.querySelector(`option[value="${CSS.escape(previous)}"]`))select.value=previous;
    select.dataset.ready="1";select.dataset.signature=signature;
    await updateCmgBackgroundPreview();
}
async function updateCmgBackgroundPreview(){
    const select=document.getElementById("multiCmgBackground"),preview=document.getElementById("multiCmgPreview");
    if(!select||!preview)return;
    const value=String(select.value||"").trim();
    if(!value){preview.innerHTML='<div class="multi-cmg-preview-empty">Select an image/video background to preview it.</div>';return;}
    preview.innerHTML="";
    if(value.startsWith("idb://")){
        const item=await chordioGetUploadedBackground(value.slice(6));
        if(!item){preview.innerHTML='<div class="multi-cmg-preview-empty">Saved background is unavailable.</div>';return;}
        const url=URL.createObjectURL(item.blob);
        if(chordioIsVideoType(item.type)){
            const v=document.createElement("video");v.src=url;v.autoplay=true;v.muted=true;v.loop=true;v.playsInline=true;v.controls=false;v.style.cssText="width:100%;height:100%;object-fit:cover;display:block";preview.appendChild(v);void v.play().catch(()=>{});
        } else {const img=document.createElement("img");img.alt=item.name;img.src=url;img.style.cssText="width:100%;height:100%;object-fit:cover;display:block";preview.appendChild(img);}
        return;
    }
    const img=document.createElement("img");img.alt=value;img.src=chordioCmgBackgroundUrl(value);img.style.cssText="width:100%;height:100%;object-fit:cover;display:block";img.onerror=()=>{preview.innerHTML='<div class="multi-cmg-preview-empty">Unable to load this background.</div>';};preview.appendChild(img);
}
function chordioBackgroundDisplayName(name){return String(name||"").replace(/^CMG\s*-\s*/i,"").replace(/\.[^.]+$/i,"");}
async function openChordioBackgroundLibrary(){
    const modal=document.getElementById("chordioBackgroundLibraryModal");
    const gridImg=document.getElementById("chordioBackgroundImageGrid"),gridVid=document.getElementById("chordioBackgroundVideoGrid");
    if(!modal||!gridImg||!gridVid)return;
    gridImg.innerHTML="";gridVid.innerHTML="";
    const metas=chordioGetUploadedBackgroundMeta();
    const addCard=async(item,isUpload)=>{
        const card=document.createElement("button");card.type="button";card.className="chordio-bg-card";
        const mediaWrap=document.createElement("span");mediaWrap.className="chordio-bg-card-media";
        const label=document.createElement("span");label.className="chordio-bg-card-name";label.textContent=isUpload?item.name:chordioBackgroundDisplayName(item.name);
        if(isUpload){
            const dbItem=await chordioGetUploadedBackground(item.id);if(!dbItem)return;
            const url=URL.createObjectURL(dbItem.blob);
            if(chordioIsVideoType(dbItem.type)){const v=document.createElement("video");v.src=url;v.muted=true;v.loop=true;v.playsInline=true;v.autoplay=true;mediaWrap.appendChild(v);void v.play().catch(()=>{});}else{const img=document.createElement("img");img.src=url;img.alt=item.name;mediaWrap.appendChild(img);}
            card.dataset.value=chordioUploadedBackgroundUrl(item.id);
        }else{
            const img=document.createElement("img");img.src=chordioCmgBackgroundUrl(item.name);img.alt=item.name;mediaWrap.appendChild(img);card.dataset.value=item.name;
        }
        card.append(mediaWrap,label);card.onclick=async()=>{const value=String(card.dataset.value||"");const select=document.getElementById("multiCmgBackground");if(select)select.value=value;let type="image";if(value.startsWith("idb://")){const item=await chordioGetUploadedBackground(value.slice(6));if(item)type=chordioIsVideoType(item.type)?"video":"image";}else if(/\.(mp4|webm|ogg|mov|m4v)$/i.test(value))type="video";const typeEl=document.getElementById("multiBackgroundType");if(typeEl)typeEl.value=type;const input=document.getElementById("multiBackgroundUrl");if(input)input.value=value.startsWith("idb://")?value:chordioCmgBackgroundUrl(value);modal.classList.remove("show");modal.setAttribute("aria-hidden","true");};
        return card;
    };
    for(const name of CHORDIO_CMG_BACKGROUNDS){const card=await addCard({name},false);if(card)gridImg.appendChild(card);}
    for(const item of metas){const card=await addCard(item,true);if(card)(chordioIsVideoType(item.type)?gridVid:gridImg).appendChild(card);}
    modal.classList.add("show");modal.setAttribute("aria-hidden","false");
}

/* ---------- Backgrounds gallery tab: browse all backgrounds, drag onto a service song ---------- */
const chordioBgThumbCache=new Map();
function chordioBgResolve(value){
    const v=String(value||"");
    if(v.startsWith("idb://")){const m=chordioGetUploadedBackgroundMeta().find(x=>chordioUploadedBackgroundUrl(x.id)===v);return {type:m&&chordioIsVideoType(m.type)?"video":"image",url:v};}
    return {type:/\.(mp4|webm|ogg|mov|m4v)$/i.test(v)?"video":"image",url:chordioCmgBackgroundUrl(v)};
}
function chordioBgItems(){
    const items=CHORDIO_CMG_BACKGROUNDS.map(n=>({value:n,name:chordioBackgroundDisplayName(n),kind:/\.(mp4|webm|ogg|mov|m4v)$/i.test(n)?"video":"image",upload:false}));
    chordioGetUploadedBackgroundMeta().forEach(m=>items.push({value:chordioUploadedBackgroundUrl(m.id),name:String(m.name||"Upload").replace(/\.[^.]+$/,""),kind:chordioIsVideoType(m.type)?"video":"image",upload:true}));
    return items;
}
async function chordioBgThumbUrl(item){
    if(!item.upload)return chordioCmgBackgroundUrl(item.value);
    if(chordioBgThumbCache.has(item.value))return chordioBgThumbCache.get(item.value);
    const rec=await chordioGetUploadedBackground(item.value.slice(6));
    const url=rec?.blob?URL.createObjectURL(rec.blob):"";
    chordioBgThumbCache.set(item.value,url);return url;
}
function renderChordioBgSongStrip(){
    const strip=document.getElementById("chordioBgSongStrip");if(!strip)return;
    strip.innerHTML="";
    const label=document.createElement("span");label.className="ms-drop-label";label.textContent="Drop on a song:";strip.appendChild(label);
    const queue=multiScreenQueue();let shown=0;
    queue.forEach((entry,i)=>{
        if(entry.type!=="song"||!entry.item)return;shown++;
        const chip=document.createElement("div");chip.className="ms-drop-chip"+(getMultiScreenSongBackground(entry.item)?" has-bg":"")+(i===multiScreenQueueIndex?" active":"");
        chip.dataset.queueIndex=String(i);chip.textContent=`${String(i+1).padStart(2,"0")}  ${entry.item.title||"Untitled"}`;
        strip.appendChild(chip);
    });
    if(!shown){const em=document.createElement("span");em.className="ms-hint";em.textContent="Open a Service Planner to give its songs their own backgrounds.";strip.appendChild(em);}
}
async function renderChordioBgGallery(){
    renderChordioBgSongStrip();
    const grid=document.getElementById("chordioBgGalleryGrid");if(!grid)return;
    const filter=grid.dataset.filter||"all";
    document.querySelectorAll("[data-bg-filter]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.bgFilter===filter)));
    grid.innerHTML="";
    const none=document.createElement("div");none.className="bg-tile bg-tile-common";none.draggable=true;none.dataset.value="__common__";
    none.innerHTML='<span class="bg-thumb"><i>Use common</i></span><span class="bg-name">Common background</span>';
    none.addEventListener("dragstart",e=>{e.dataTransfer.effectAllowed="copy";e.dataTransfer.setData("application/x-chordio-bg","__common__");});
    none.title="Drag onto a song to remove its own background";grid.appendChild(none);
    const items=chordioBgItems().filter(x=>filter==="all"||x.kind===(filter==="videos"?"video":"image"));
    for(const item of items){
        const tile=document.createElement("div");tile.className="bg-tile";tile.draggable=true;tile.dataset.value=item.value;tile.tabIndex=0;
        const thumb=document.createElement("span");thumb.className="bg-thumb";
        const url=await chordioBgThumbUrl(item);
        if(url){
            if(item.kind==="video"){const v=document.createElement("video");v.src=url;v.muted=true;v.loop=true;v.playsInline=true;v.preload="metadata";v.draggable=false;tile.addEventListener("mouseenter",()=>void v.play().catch(()=>{}));tile.addEventListener("mouseleave",()=>v.pause());thumb.appendChild(v);}
            else{const img=document.createElement("img");img.alt="";img.loading="lazy";img.draggable=false;img.src=url;img.onerror=()=>{img.remove();thumb.classList.add("bg-missing");thumb.textContent=item.name;};thumb.appendChild(img);}
        }
        if(item.kind==="video"){const tag=document.createElement("b");tag.className="bg-kind";tag.textContent="Video";thumb.appendChild(tag);}
        const name=document.createElement("span");name.className="bg-name";name.textContent=item.name;
        tile.append(thumb,name);tile.title="Click to use on all screens, or drag onto a song in the service list";
        tile.addEventListener("dragstart",e=>{e.dataTransfer.effectAllowed="copy";e.dataTransfer.setData("application/x-chordio-bg",item.value);document.body.classList.add("chordio-bg-dragging");});
        tile.addEventListener("dragend",()=>document.body.classList.remove("chordio-bg-dragging"));
        const use=async()=>{const r=chordioBgResolve(item.value);await setMultiScreenBackground(r.type,r.url,false);setMultiSlideStatus("Background applied to all screens");grid.querySelectorAll(".bg-tile.active").forEach(t=>t.classList.remove("active"));tile.classList.add("active");};
        tile.addEventListener("click",use);tile.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();use();}});
        grid.appendChild(tile);
    }
    if(!items.length){const em=document.createElement("div");em.className="multi-preview-empty";em.textContent=filter==="videos"?"No videos yet. Use Upload to add one.":"No backgrounds yet.";grid.appendChild(em);}
}
async function chordioAssignBackground(value,queueIndex){
    const entry=multiScreenQueue()[queueIndex];
    if(!entry||entry.type!=="song"||!entry.item){setMultiSlideStatus("Drop a background on a song, not a presentation");return false;}
    const item=entry.item,key=multiScreenSongBackgroundKey(item),clear=value==="__common__";
    let bg=null;
    if(clear){delete multiScreenSongBackgrounds[key];}
    else{const r=chordioBgResolve(value);bg={type:r.type,url:r.url};multiScreenSongBackgrounds[key]=bg;}
    try{localStorage.setItem("chordioMultiScreenSongBackgrounds",JSON.stringify(multiScreenSongBackgrounds));}catch(_){}
    const serviceId=localStorage.getItem("currentServiceId");
    if(serviceId&&service){
        const all={...(service.multiScreenSongBackgrounds||{}),[key]:bg};
        service={...service,multiScreenSongBackgrounds:all};
        try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
        if(auth.currentUser){try{await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{multiScreenSongBackgrounds:all,updatedAt:serverTimestamp()},{merge:true});}catch(error){console.warn("Unable to save song background:",error);setMultiSlideStatus("Couldn't save the background");return false;}}
    }
    renderMultiBackgroundControls();renderMultiScreenPreviews();renderMultiServiceSongs();renderChordioBgSongStrip();
    multiScreenBroadcast({background:{...multiScreenBackground},songBackground:getMultiScreenSongBackground(song)});
    setMultiSlideStatus(clear?`Background removed from "${item.title||"song"}"`:`Background set for "${item.title||"song"}"`);
    return true;
}
function initChordioBgGallery(){
    // Drop targets: the real service list AND the song strip inside the Backgrounds tab
    // (the strip stays visible next to the thumbnails, so no scrolling is needed while dragging).
    [["multiServiceSongList",".multi-service-song"],["chordioBgSongStrip",".ms-drop-chip"]].forEach(([id,sel])=>{
        const list=document.getElementById(id);
        if(!list||list.dataset.bgDrop==="1")return;
        list.dataset.bgDrop="1";
        const isBg=e=>Array.from(e.dataTransfer?.types||[]).includes("application/x-chordio-bg");
        list.addEventListener("dragover",e=>{if(!isBg(e))return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect="copy";list.querySelectorAll(".bg-drop").forEach(r=>r.classList.remove("bg-drop"));e.target.closest?.(sel)?.classList.add("bg-drop");},true);
        list.addEventListener("dragleave",e=>{if(!isBg(e))return;e.target.closest?.(sel)?.classList.remove("bg-drop");},true);
        list.addEventListener("drop",async e=>{if(!isBg(e))return;e.preventDefault();e.stopPropagation();const row=e.target.closest?.(sel);list.querySelectorAll(".bg-drop").forEach(r=>r.classList.remove("bg-drop"));document.body.classList.remove("chordio-bg-dragging");if(!row)return;await chordioAssignBackground(e.dataTransfer.getData("application/x-chordio-bg"),Number(row.dataset.queueIndex));},true);
    });
    const tab=document.querySelector('[data-feature-tab="gallery"]');
    if(tab&&tab.dataset.galleryBound!=="1"){
        tab.dataset.galleryBound="1";
        tab.addEventListener("click",()=>void renderChordioBgGallery());
        document.querySelectorAll("[data-bg-filter]").forEach(b=>b.addEventListener("click",()=>{const g=document.getElementById("chordioBgGalleryGrid");if(g){g.dataset.filter=b.dataset.bgFilter;void renderChordioBgGallery();}}));
        document.getElementById("chordioBgGalleryUpload")?.addEventListener("change",async e=>{
            const files=Array.from(e.target.files||[]);let n=0;
            for(const f of files){if(!/^(image|video)\//.test(f.type))continue;try{await chordioSaveUploadedBackground(f);n++;}catch(err){console.warn("Background upload failed",err);}}
            e.target.value="";await initCmgBackgroundLibrary();await renderChordioBgGallery();
            window.chordioSaveStatus?.flash(n?`${n} background${n===1?"":"s"} added`:"No supported files",n?"saved":"error");
        });
        document.getElementById("chordioBgAdvanced")?.addEventListener("click",()=>document.getElementById("multiBackgroundSettingsToggle")?.click());
    }
}
function closeChordioBackgroundLibrary(){const modal=document.getElementById("chordioBackgroundLibraryModal");if(modal){modal.classList.remove("show");modal.setAttribute("aria-hidden","true");}}
async function useSelectedCmgBackground(){
    const value=String(document.getElementById("multiCmgBackground")?.value||"").trim();
    if(!value)return;
    const scope=document.getElementById("multiBackgroundScopeSelect")?.value||"all";
    let url=value,type="image";
    if(value.startsWith("idb://")){const item=await chordioGetUploadedBackground(value.slice(6));if(!item)return;type=chordioIsVideoType(item.type)?"video":"image";}
    else {url=chordioCmgBackgroundUrl(value); type=/\.(mp4|webm|ogg|mov|m4v)$/i.test(value)?"video":"image";}
    const typeEl=document.getElementById("multiBackgroundType");if(typeEl)typeEl.value=type;
    const input=document.getElementById("multiBackgroundUrl");if(input)input.value=url;
    await setMultiScreenBackground(type,url,scope==="song");
}

let multiServiceSlidesBackground=(()=>{try{return JSON.parse(localStorage.getItem("chordioServiceSlidesBackground")||"null")||{type:"none",url:""};}catch(_){return {type:"none",url:""};}})();
function getMultiServiceSlidesBackground(){try{const saved=JSON.parse(localStorage.getItem("chordioServiceSlidesBackground")||"null");return saved||multiServiceSlidesBackground||{type:"none",url:""};}catch(_){return multiServiceSlidesBackground||{type:"none",url:""};}}
const MULTI_LYRICS_DEFAULTS={spacing:1.15,vertical:50,fontPx:100,align:"center",fontFamily:"Arial",bold:false,italic:false,underline:false,color:"#FFFFFF",letterSpacing:0};
let multiLyricsSettings = (()=>{ try { return {...MULTI_LYRICS_DEFAULTS,...(JSON.parse(localStorage.getItem("chordioMultiLyricsSettings")||"null")||{})}; } catch(_) { return {...MULTI_LYRICS_DEFAULTS}; } })();
function multiLyricsSongIdentity(){
    const serviceId=localStorage.getItem("currentServiceId")||"standalone";
    const instanceId=currentServiceSongInstanceId();
    if(serviceId!=="standalone"&&instanceId)return `instance:${instanceId}`;
    return String(song?.id||new URLSearchParams(location.search).get("id")||song?.title||"song");
}
function multiLyricsSettingsStorageKey(){const serviceId=localStorage.getItem("currentServiceId")||"standalone";return "chordioMultiLyricsSettings:"+String(serviceId)+":"+multiLyricsSongIdentity();}
function legacyMultiLyricsSettingsForCurrentOccurrence(){
    const serviceId=localStorage.getItem("currentServiceId"),id=String(song?.id||"");
    const legacy=serviceId&&id?(service?.multiLyricsSettings||{})[id]:null;if(!legacy)return null;
    const matches=(service?.songs||[]).reduce((n,item)=>n+(String(item?.id||"")===id?1:0),0);if(matches<=1)return legacy;
    const first=(service?.songs||[]).findIndex(item=>String(item?.id||"")===id);return Number(index)===first?legacy:null;
}
function getMultiLyricsSettings(){
    const serviceId=localStorage.getItem("currentServiceId"),instanceId=currentServiceSongInstanceId();
    try{
        if(serviceId&&instanceId){const saved=(service?.multiLyricsSettings||{})[instanceId]||legacyMultiLyricsSettingsForCurrentOccurrence()||JSON.parse(localStorage.getItem(multiLyricsSettingsStorageKey())||"null");return {...MULTI_LYRICS_DEFAULTS,...(saved||{})};}
        return {...MULTI_LYRICS_DEFAULTS,...(JSON.parse(localStorage.getItem(multiLyricsSettingsStorageKey())||"null")||{}),...(multiLyricsSettings||{})};
    }catch(_){return {...MULTI_LYRICS_DEFAULTS};}
}
async function saveMultiLyricsSettings(settings){
    multiLyricsSettings={...getMultiLyricsSettings(),...(settings||{})};
    try{localStorage.setItem(multiLyricsSettingsStorageKey(),JSON.stringify(multiLyricsSettings));localStorage.setItem("chordioMultiLyricsSettings",JSON.stringify(multiLyricsSettings));}catch(_){}
    const serviceId=localStorage.getItem("currentServiceId");if(!serviceId||!song?.id||!service)return true;
    const storageKey=currentServiceSongInstanceId()||String(song.id);const all={...(service.multiLyricsSettings||{}),[storageKey]:multiLyricsSettings};
    service={...service,multiLyricsSettings:all};try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
    if(auth.currentUser){try{await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{multiLyricsSettings:all,updatedAt:serverTimestamp()},{merge:true});return true;}catch(error){console.warn("Unable to save multi-screen lyrics settings:",error);return false;}}return true;
}

function multiLyricsOverridesStorageKey(){const serviceId=localStorage.getItem("currentServiceId")||"standalone";return "chordioMultiLyricsOverrides:"+String(serviceId)+":"+multiLyricsSongIdentity();}
function legacyMultiLyricsOverridesForCurrentOccurrence(){
    const serviceId=localStorage.getItem("currentServiceId"),id=String(song?.id||"");const legacy=serviceId&&id?(service?.multiLyricsOverrides||{})[id]:null;if(!legacy)return null;
    const matches=(service?.songs||[]).reduce((n,item)=>n+(String(item?.id||"")===id?1:0),0);if(matches<=1)return legacy;
    const first=(service?.songs||[]).findIndex(item=>String(item?.id||"")===id);return Number(index)===first?legacy:null;
}
function getMultiLyricsOverrides(){
    const serviceId=localStorage.getItem("currentServiceId"),instanceId=currentServiceSongInstanceId();
    try{if(serviceId&&instanceId){const saved=(service?.multiLyricsOverrides||{})[instanceId]||legacyMultiLyricsOverridesForCurrentOccurrence()||JSON.parse(localStorage.getItem(multiLyricsOverridesStorageKey())||"null");return {...(saved||{})};}return {...(JSON.parse(localStorage.getItem(multiLyricsOverridesStorageKey())||"null")||{})};}catch(_){return {};}
}

function getMultiLyricsForSection(section,sectionId){const overrides=getMultiLyricsOverrides();const key=String(sectionId);if(Array.isArray(overrides[key]))return overrides[key];return (section?.lines||[]).map(line=>String(line?.lyrics||""));}
function syncMultiLyricsEditor(){const visible=multiScreenVisibleSections(),entry=visible[multiScreenCurrentSection],ta=document.getElementById("multiLyricsEditor");if(!ta)return;if(!entry){ta.value="";return;}ta.value=getMultiLyricsForSection(entry.section,entry.item.id).join("\n");}
async function saveMultiLyricsFormatting(){const visible=multiScreenVisibleSections(),entry=visible[multiScreenCurrentSection];if(!entry||!song)return true;const lines=String(document.getElementById("multiLyricsEditor")?.value||"").replace(/\r/g,"").split("\n");const all={...getMultiLyricsOverrides(),[String(entry.item.id)]:lines};try{localStorage.setItem(multiLyricsOverridesStorageKey(),JSON.stringify(all));}catch(_){}const serviceId=localStorage.getItem("currentServiceId");if(serviceId&&song?.id&&service){const storageKey=currentServiceSongInstanceId()||String(song.id);const stored={...(service.multiLyricsOverrides||{}),[storageKey]:all};service={...service,multiLyricsOverrides:stored};try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}if(auth.currentUser){try{await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{multiLyricsOverrides:stored,updatedAt:serverTimestamp()},{merge:true});}catch(error){console.warn("Unable to save multi-screen lyrics formatting:",error);return false;}}}multiScreenBroadcast({lyricsOverrides:all});renderMultiPartLyricsPreview();renderMultiScreenPreviews();return true;}

function multiScreenModeLabel(mode){return mode==="chords"?"Lyrics + Chords":mode==="blank"?"Blank":"Lyrics Only";}
function multiScreenVisibleSections(){
    const source=normalizeSections(song?.sections||[]),layout=getPresentationLayout();
    return layout.map(item=>({item,section:source[Number(item.id)]})).filter(x=>x.section&&x.item.visible!==false);
}
function multiScreenMessage(){
    const queue=multiScreenQueue();
    const qIndex=Math.max(0,Math.min(Number(multiScreenQueueIndex)||0,Math.max(0,queue.length-1)));
    const occurrence=queue[qIndex]?.item||null;
    // The service occurrence is the single source of truth for the key sent to
    // Multi-Screen. Never allow a library/master song refresh to replace a
    // saved Service Key (for example D) with the original library key (A).
    const occurrenceServiceKey=String(occurrence?.serviceKey||occurrence?.key||song?.serviceKey||song?.key||song?.originalKey||"C").trim();
    const occurrenceOriginalKey=String(song?.originalKey||occurrence?.originalKey||occurrence?.key||occurrenceServiceKey||"C").trim();
    const screenSong=song?{...song,originalKey:occurrenceOriginalKey,serviceKey:occurrenceServiceKey,key:occurrenceServiceKey,transpose:serviceKeyTransposeSteps(occurrenceOriginalKey,occurrenceServiceKey),sections:normalizeSections(song.sections)}:null;
    return {type:"chordio-multiscreen-state",heartbeatAt:Date.now(),song:screenSong,serviceName:service?.name||"",serviceIndex:qIndex,serviceSongs:queue.map(x=>({...x.item,presentation:x.type==="presentation",presentationSlide:x.type==="presentation"?x.item.presentationSlide:null})),sectionIndex:multiScreenCurrentSection,modes:{...multiScreenModes},enabled:{...multiScreenEnabled},backgroundModes:{...multiScreenBackgroundModes},background:{...multiScreenBackground},songBackground:getMultiScreenSongBackground(screenSong),serviceSlidesBackground:getMultiServiceSlidesBackground(),layout:getPresentationLayout(),lyricsSettings:getMultiLyricsSettings(),lyricsOverrides:getMultiLyricsOverrides(),activePageSlide:multiActivePageSlide};
}
// Black / Logo must survive automatic re-syncs (screen wake, cloud refresh); any deliberate action clears it.
let multiScreenHold={black:false,logo:false};
function multiScreenBroadcast(extra={}){
    if("black" in extra||"logo" in extra)multiScreenHold={black:!!extra.black,logo:!!extra.logo};
    else if(!extra.resync)multiScreenHold={black:false,logo:false};
    const message={...multiScreenMessage(),...multiScreenHold,...extra};
    try{multiScreenChannel?.postMessage(message);}catch(_){}
    try{localStorage.setItem("chordioMultiScreenState",JSON.stringify(message));Object.keys(multiScreenWindows||{}).forEach(k=>{try{localStorage.setItem(`chordioMultiScreenOutputState:${k}`,JSON.stringify({...message,display:String(k)}));}catch(_){}});}catch(_){}
    Object.values(multiScreenWindows).forEach(w=>{try{if(w&&!w.closed)w.postMessage(message,"*");}catch(_){} });
}
let multiScreenKeyboardBound = false;
function initMultiPartKeyboard(){
    if(multiScreenKeyboardBound) return;
    multiScreenKeyboardBound = true;
    document.addEventListener("keydown", async (event)=>{
        const panel=document.getElementById("multiScreenControl");
        if(!panel?.classList.contains("show")) return;
        if(["INPUT","TEXTAREA","SELECT"].includes(event.target?.tagName)) return;
        if(event.altKey||event.ctrlKey||event.metaKey) return;
        if(event.key==="ArrowDown"){
            event.preventDefault();
            multiScreenSelectSection(Math.min(multiScreenCurrentSection+1, Math.max(0,multiScreenVisibleSections().length-1)));
        }else if(event.key==="ArrowUp"){
            event.preventDefault();
            multiScreenSelectSection(Math.max(0,multiScreenCurrentSection-1));
        }else if(event.key==="PageDown"||event.key===">"){
            event.preventDefault();
            await selectMultiScreenQueueEntry(Math.min(multiScreenQueueIndex+1, Math.max(0,multiScreenQueue().length-1)));
        }else if(event.key==="PageUp"||event.key==="<"){
            event.preventDefault();
            await selectMultiScreenQueueEntry(Math.max(0,multiScreenQueueIndex-1));
        }else if(event.key.toLowerCase()==="b"){
            event.preventDefault();
            multiScreenBroadcast({black:true,logo:false});
        }else if(event.key.toLowerCase()==="r"){
            event.preventDefault();
            multiScreenBroadcast({black:false,logo:false});
        }else if(event.key.toLowerCase()==="l"){
            event.preventDefault();
            multiScreenBroadcast({logo:true,black:false});
        }else if(event.key==="Escape"){
            multiScreenCloseControl();
        }
    });
}

function multiScreenOpenControl(){
    const panel=document.getElementById("multiScreenControl");if(!panel)return;
    try{localStorage.setItem("chordioMultiScreenControlOpen","true");}catch(_){}
    const existingSongQueueIndex=multiScreenQueueIndexForSong(song?.id,index);if(existingSongQueueIndex>=0)multiScreenQueueIndex=existingSongQueueIndex;
    initMultiScreenPartKeyboard();
    panel.classList.add("show");panel.setAttribute("aria-hidden","false");
    const serviceTitle=document.getElementById("multiServiceSongTitle");if(serviceTitle)serviceTitle.textContent=service?.name?`SERVICE SONG - ${service.name}`:"SERVICE SONG";
    updateMultiServiceSongCount();
    [1,2,3,4].forEach(n=>{const el=document.getElementById(`multiMode${n}`);if(el)el.value=multiScreenModes[n]||"lyrics";const cb=document.getElementById(`multiEnabled${n}`);if(cb)cb.checked=multiScreenEnabled[n]!==false;const bgm=document.getElementById(`multiBackgroundMode${n}`);if(bgm)bgm.value=multiScreenBackgroundModes[n]||"common";});
    initMultiFeatureAccordions();renderMultiServiceSongs();renderMultiScreenSectionButtons();renderMultiPartLyricsPreview();renderMultiStructureList();renderMultiBackgroundControls();syncMultiLyricsSettingsControls();syncMultiLyricsEditor();renderMultiSlides();renderMultiScreenPreviews();multiScreenBroadcast({});
}
function multiScreenCloseControl(){
    try{localStorage.removeItem("chordioMultiScreenControlOpen");}catch(_){}
    // Closing Multi-Screen exits the Song Page session and returns directly
    // to the main Index page. It must not leave the user on the Song Page.
    try{
        clearMultiScreenServiceSession();
        sessionStorage.setItem("worshiphubSongOpenedFromIndex","true");
        sessionStorage.setItem("chordio-home","1");
    }catch(_){}
    if(typeof window.chordioGoHome === "function"){
        window.chordioGoHome();
        return;
    }
    window.location.href = new URL("index.html", window.location.href).href;
}
function multiScreenQueue(){
    if(!service)return [];
    const songs=Array.isArray(service.songs)?service.songs:[];
    const presentations=Array.isArray(service.multiScreenPresentations)?service.multiScreenPresentations:[];
    // Deduplicate presentation records by their slide identity. Older builds
    // could persist the same presentation more than once, which then appeared
    // as duplicate PRESENTATION rows in Multi-Screen.
    const uniquePresentations=[];
    const seenPresentations=new Set();
    presentations.forEach(x=>{
        const slideId=String(x?.presentationSlide?.id||"");
        const key=slideId?`slide:${slideId}`:`presentation:${String(x?.id||"")}`;
        if(!key||seenPresentations.has(key))return;
        seenPresentations.add(key);
        uniquePresentations.push(x);
    });
    const byPresentation=new Map(uniquePresentations.map(x=>[String(x?.id||""),x]));
    const raw=Array.isArray(service.multiScreenQueue)?service.multiScreenQueue:[];
    // A persisted sequence from an older planner revision may contain stale
    // song indexes. Keep explicit valid ordering entries, then append every
    // planner occurrence not represented; never drop songs from service.songs.
    const queue=[];
    const seenQueue=new Set();
    raw.forEach(ref=>{
        const type=String(ref?.type||"song");
        if(type==="presentation"){
            const id=String(ref?.id||"");const item=byPresentation.get(id);if(!item)return;
            const slideId=String(item?.presentationSlide?.id||"");
            const key=slideId?`presentation-slide:${slideId}`:`presentation:${id}`;
            if(seenQueue.has(key))return;
            seenQueue.add(key);queue.push({type,id,item,sourceIndex:-1});
        }else{
            // Resolve the saved reference to a CURRENT planner occurrence.
            // 1) exact occurrence id, 2) saved index only if it still holds the
            // same song, 3) first not-yet-used copy of that song id. A bare
            // saved index is no longer trusted, because after the planner is
            // reordered or edited on the Home page it points at another song.
            const used=i=>seenQueue.has(`song-index:${i}`);
            const wantedInstance=String(ref?.instanceId||"");
            const wantedId=String(ref?.id||"");
            const savedIndex=Number.isInteger(Number(ref?.songIndex))?Number(ref.songIndex):-1;
            let sourceIndex=-1;
            if(wantedInstance)sourceIndex=songs.findIndex((x,i)=>!used(i)&&String(x?._chordioInstanceId||"")===wantedInstance);
            if(sourceIndex<0&&savedIndex>=0&&savedIndex<songs.length&&songs[savedIndex]&&!used(savedIndex)&&(!wantedId||String(songs[savedIndex]?.id||"")===wantedId))sourceIndex=savedIndex;
            if(sourceIndex<0&&wantedId)sourceIndex=songs.findIndex((x,i)=>!used(i)&&String(x?.id||"")===wantedId);
            if(sourceIndex<0)return;
            seenQueue.add(`song-index:${sourceIndex}`);
            queue.push({type:"song",id:String(songs[sourceIndex]?.id||""),item:songs[sourceIndex],sourceIndex});
        }
    });
    // Keep every Service Planner song occurrence, including intentionally
    // repeated copies, then append presentation entries that are not already
    // present in the saved queue.
    songs.forEach((x,i)=>{
        const key=`song-index:${i}`;
        if(seenQueue.has(key))return;
        seenQueue.add(key);
        queue.push({type:"song",id:String(x?.id||""),item:x,sourceIndex:i});
    });
    uniquePresentations.forEach(x=>{
        const slideId=String(x?.presentationSlide?.id||"");
        const key=slideId?`presentation-slide:${slideId}`:`presentation:${String(x?.id||"")}`;
        if(seenQueue.has(key))return;
        seenQueue.add(key);
        queue.push({type:"presentation",id:String(x?.id||""),item:x,sourceIndex:-1});
    });
    return queue;
}

function multiScreenQueueIndexForSong(songId,sourceIndex=index){
    const queue=multiScreenQueue();
    // Prefer the exact Service Planner occurrence.  The same master song can
    // appear multiple times, so matching only by song id would always select
    // the first copy and could make the wrong Multi-Screen structure editable.
    if(Number.isInteger(Number(sourceIndex))&&Number(sourceIndex)>=0){
        const byIndex=queue.findIndex(x=>x.type==="song"&&Number(x.sourceIndex)===Number(sourceIndex));
        if(byIndex>=0)return byIndex;
    }
    const id=String(songId||"");
    return queue.findIndex(x=>x.type==="song"&&String(x.id)===id);
}
function multiScreenQueueRef(x){
    if(x.type==="presentation")return {type:"presentation",id:String(x.id||"")};
    return {type:"song",id:String(x.id||""),instanceId:String(x.item?._chordioInstanceId||""),songIndex:Number.isInteger(Number(x.sourceIndex))?Number(x.sourceIndex):-1};
}
async function saveMultiScreenQueue(queue){
    if(!service)return false;
    const normalized=queue.map(multiScreenQueueRef).filter(x=>x.id||x.instanceId);
    service={...service,multiScreenQueue:normalized};
    try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
    const serviceId=localStorage.getItem("currentServiceId");
    if(serviceId&&auth.currentUser){
        try{
            await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{multiScreenQueue:normalized,updatedAt:serverTimestamp()},{merge:true});
            return true;
        }catch(error){console.warn("Unable to save Multi-Screen service sequence:",error);return false;}
    }
    return true;
}
function currentMultiQueueEntry(){
    const queue=multiScreenQueue();
    const qIndex=Number.isInteger(multiScreenQueueIndex)?multiScreenQueueIndex:multiScreenQueueIndexForSong(song?.id);
    return queue[Math.max(0,Math.min(qIndex,Math.max(0,queue.length-1)))]||null;
}
function currentServiceSongSlides(){
    const current=service?.songs?.[index];
    if(current?.presentation){
        const sourceId=String(current.presentationForSongId||"");
        const source=service?.songs?.find(x=>String(x?.id||"")===sourceId);
        return Array.isArray(source?.pageSlides)?source.pageSlides:[];
    }
    return Array.isArray(current?.pageSlides)?current.pageSlides:[];
}
async function saveServiceSongs(updatedSongs){
    const serviceId=localStorage.getItem("currentServiceId");
    const used=new Set();
    const normalizedSongs=(updatedSongs||[]).map((item,i)=>{
        const existing=String(item?._chordioInstanceId||"").trim();
        if(existing&&!used.has(existing)){used.add(existing);return item;}
        const instanceId=createServiceSongInstanceId(i);used.add(instanceId);return {...item,_chordioInstanceId:instanceId};
    });
    const updatedService={...service,songs:normalizedSongs};service=updatedService;
    try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
    if(serviceId&&auth.currentUser){try{await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{songs:normalizedSongs,updatedAt:serverTimestamp()},{merge:true});return true;}catch(error){console.warn("Unable to save service songs:",error);return false;}}
    return true;
}

window.chordioSyncServicePlannerOrder = async function(updatedSongs){
    if(!service || !Array.isArray(updatedSongs)) return false;
    const normalized=updatedSongs.map((x,i)=>({...x,_chordioInstanceId:x?._chordioInstanceId||createServiceSongInstanceId(i)}));
    service={...service,songs:normalized};
    try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){ }
    const currentQueue=multiScreenQueue();
    const presentations=currentQueue.filter(x=>x.type==="presentation");
    const songQueue=normalized.map((item,i)=>({type:"song",id:String(item?.id||""),item,sourceIndex:i}));
    const rebuilt=[...songQueue,...presentations];
    await saveMultiScreenQueue(rebuilt);
    const serviceId=localStorage.getItem("currentServiceId");
    if(serviceId&&auth.currentUser){try{await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{songs:normalized,multiScreenQueue:rebuilt.map(multiScreenQueueRef),updatedAt:serverTimestamp()},{merge:true});}catch(error){console.warn("Unable to sync Service Planner order to Multi-Screen:",error);return false;}}
    if(Number.isInteger(index)&&index>=normalized.length) index=Math.max(0,normalized.length-1);
    if(normalized[index]) song={...normalized[index],sections:normalizeSections(normalized[index].sections),serviceKey:normalized[index].serviceKey||normalized[index].key,transpose:Number(normalized[index].transpose||0)};
    multiScreenQueueIndex=multiScreenQueueIndexForSong(song?.id,index);
    renderMultiServiceSongs();
    multiScreenBroadcast({});
    return true;
};

let multiSongLibraryCache=null;
async function refreshActiveServiceOccurrenceFromMaster(updatedSong){
    if(!updatedSong?.id || !service?.songs?.length) return false;
    let changed=false;
    const nextSongs=service.songs.map(item=>{
        if(String(item?.id||"")!==String(updatedSong.id)) return item;
        changed=true;
        const occurrenceOnly={};
        ["_chordioInstanceId","serviceKey","transpose","presentationNote",
         "pageSlides","hiddenParts","hiddenSections","partVisibility",
         "lyricsDisplay","customLineBreaks","customSpacing","arrangement",
         "selectedPart","selectedPartIndex"].forEach(key=>{
            if(Object.prototype.hasOwnProperty.call(item,key)) occurrenceOnly[key]=item[key];
        });
        const itemOriginalKey=String(item?.originalKey || updatedSong.originalKey || updatedSong.key || "").trim();
        const itemKey=String(item?.key || "").trim();
        const itemServiceKey=String(item?.serviceKey || "").trim();
        const itemKeyDiffers=!!itemKey && itemOriginalKey && itemKey.toUpperCase()!==itemOriginalKey.toUpperCase();
        const itemSelectedKey=(itemKeyDiffers && (!itemServiceKey || itemServiceKey.toUpperCase()===itemOriginalKey.toUpperCase())) ? itemKey : (itemServiceKey || (itemKeyDiffers ? itemKey : "")).trim();
        return {...updatedSong,...occurrenceOnly,
            // Keep the planner occurrence's selected key. The master song's
            // key is its library/original key and must never reset this value.
            serviceKey:itemSelectedKey || updatedSong.serviceKey || updatedSong.key,
            key:itemSelectedKey || item?.key || updatedSong.key,
            originalKey:itemOriginalKey || updatedSong.key,
            transpose:item?.transpose ?? updatedSong.transpose ?? 0};
    });
    if(!changed) return false;
    service={...service,songs:nextSongs};
    try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
    const active=service.songs[index];
    if(active && String(active.id)===String(updatedSong.id)){
        song=applyServiceKeyToSong({...active,sections:normalizeSections(active.sections)});
        transposeSteps=Number(song.transpose||0);
        render();
        if(document.getElementById("customPresentationScreen")?.classList.contains("show")) renderCustomPresentation();
        if(multiScreenIsOutput){multiScreenLastOutputState=multiScreenMessage();renderMultiScreenOutput(multiScreenLastOutputState);}
        multiScreenResync();
    }
    return true;
}

function initSongSyncChannel(){
    try{
        const channel=new BroadcastChannel("chordio-song-sync");
        channel.onmessage=async event=>{
            const msg=event?.data||{};
            if(msg.type!=="song-updated" || !msg.song?.id) return;
            multiSongLibraryCache=null;
            const master=await refreshMasterSong(msg.song.id);
            const updated=master||msg.song;
            await refreshActiveServiceOccurrenceFromMaster(updated);
            // Refresh the Multi-Screen Add Song picker if it is open.
            renderMultiAddSongList();
        };
        window.addEventListener("beforeunload",()=>{try{channel.close();}catch(_){}},{once:true});
        window.chordioSongSyncChannel=channel;
    }catch(_){}
}

async function refreshMultiSongLibrary(){
    try{
        // Keep local custom songs consistent with the main WorshipHub library.
        const local=JSON.parse(localStorage.getItem("worshipHubCustomSongs")||"[]");
        if(Array.isArray(local)) local.forEach(item=>{
            if(!item?.id)return;
            const i=worshipHubSongs.findIndex(x=>String(x?.id||"")===String(item.id));
            if(i>=0) worshipHubSongs[i]=item; else worshipHubSongs.push(item);
        });
    }catch(_){}
    // The song picker must be a fresh view of the shared song library after
    // any song edit. Do not return a stale in-memory cache here.
    multiSongLibraryCache=worshipHubSongs;
    // Also pick up custom/master song documents saved directly in Firebase.
    if(auth.currentUser){
        try{
            const snap=await getDocs(collection(db,"songs"));
            snap.forEach(d=>{
                const data={id:d.id,...d.data()};
                if(data.deletedSong===true)return;
                const i=worshipHubSongs.findIndex(x=>String(x?.id||"")===String(data.id));
                if(i>=0) worshipHubSongs[i]={...worshipHubSongs[i],...data}; else worshipHubSongs.push(data);
            });
            multiSongLibraryCache=worshipHubSongs;
        }catch(error){console.warn("Unable to refresh Multi-Screen song library:",error);}
    }
    return multiSongLibraryCache;
}
function multiSongLibrary(){
    return Array.isArray(worshipHubSongs)?worshipHubSongs.filter(Boolean):[];
}
function openMultiAddSong(){
    const modal=document.getElementById("multiAddSongModal"); if(!modal)return;
    multiSongLibraryCache=null;
    modal.classList.add("open"); modal.setAttribute("aria-hidden","false");
    const search=document.getElementById("multiAddSongSearch"); if(search){search.value="";setTimeout(()=>search.focus(),50);}
    renderMultiAddSongList();
    void refreshMultiSongLibrary().then(()=>renderMultiAddSongList());
}
function closeMultiAddSong(){
    const modal=document.getElementById("multiAddSongModal"); if(modal){modal.classList.remove("open");modal.setAttribute("aria-hidden","true");}
}
function renderMultiAddSongList(){
    const box=document.getElementById("multiAddSongList"); if(!box)return;
    const q=String(document.getElementById("multiAddSongSearch")?.value||"").trim().toLocaleLowerCase();
    const current=Array.isArray(service?.songs)?service.songs:[];
    const list=multiSongLibrary().filter(item=>{
        if(item.deletedSong===true)return false;
        const hay=`${item.title||""} ${item.artist||""} ${item.category||""} ${item.language||""}`.toLocaleLowerCase();
        return !q || hay.includes(q);
    }).slice().sort((a,b)=>String(a.title||"").localeCompare(String(b.title||""),undefined,{sensitivity:"base",numeric:true}));
    box.innerHTML="";
    if(!list.length){box.innerHTML='<div class="multi-add-song-empty">No songs found.</div>';return;}
    list.forEach(item=>{
        const key=String(item.id||item.file||item.title||"").trim().toLowerCase();
        const count=current.filter(x=>String(x?.id||x?.file||x?.title||"").trim().toLowerCase()===key).length;
        const row=document.createElement("div");row.className="multi-add-song-row";
        const info=document.createElement("div");info.className="multi-add-song-info";
        info.innerHTML=`<strong>${esc(item.title||"Untitled Song")}</strong><span>${esc(item.artist||"")} ${item.key?`• Key: ${esc(item.key)}`:""}</span>`;
        const btn=document.createElement("button");btn.type="button";btn.className="multi-add-song-btn";btn.textContent=count>=3?"✓ 3 Added":(count?`Add (${count}/3)`:"Add");
        btn.disabled=count>=3;
        btn.onclick=()=>void addSongToCurrentMultiService(item);
        row.append(info,btn);box.appendChild(row);
    });
}
async function addSongToCurrentMultiService(source){
    if(!service?.id){alert("No Service Planner is selected.");return;}
    if(!auth.currentUser){alert("Please login first.");return;}
    const current=Array.isArray(service.songs)?[...service.songs]:[];
    const key=String(source?.id||source?.file||source?.title||"").trim().toLowerCase();
    const count=current.filter(x=>String(x?.id||x?.file||x?.title||"").trim().toLowerCase()===key).length;
    if(count>=3){alert(`"${source.title||"This song"}" can only be added a maximum of 3 times to the same Service Planner.`);return;}
    const serviceSong={
        id:source.id||String(Date.now()),title:source.title||"",artist:source.artist||"",file:source.file||"",
        category:source.category||"",language:source.language||"",key:source.key||"",originalKey:source.originalKey||source.key||"",
        serviceKey:source.serviceKey||source.key||"",transpose:0,youtube:source.youtube||"",customSong:source.customSong===true,
        createdByUid:source.createdByUid||"",createdByEmail:source.createdByEmail||"",
        sections:Array.isArray(source.sections)?JSON.parse(JSON.stringify(source.sections)):null,
        contentVersion:source.contentVersion||null,createdAt:source.createdAt||null,updatedAt:source.updatedAt||null
    };
    const updatedSongs=[...current,serviceSong];
    const serviceId=String(service.id);
    try{
        await setDoc(doc(db,"users",auth.currentUser.uid,"services",serviceId),{songs:updatedSongs,updatedAt:serverTimestamp()},{merge:true});
        service={...service,songs:updatedSongs};
        localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));
        renderMultiServiceSongs();
        renderMultiAddSongList();
        // Keep the new song available immediately; do not force a page reload.
        setMultiSlideStatus(`"${source.title||"Song"}" added to Service`);
    }catch(error){console.error("Unable to add song to Service Planner:",error);alert("Unable to add song to this Service Planner.");}
}
function openEmbeddedMultiSongEditor(songId, sourceSong=null){
    const existing=document.getElementById("multiSongEditorModal");
    if(existing) existing.remove();
    // Use the browser's native top layer so the editor is always in front of the
    // Multi-Screen page and cannot be trapped behind another stacking context.
    const modal=document.createElement("dialog");
    modal.id="multiSongEditorModal";
    modal.className="multi-song-editor-modal";
    modal.setAttribute("aria-label","Edit Song");
    modal.innerHTML=`<div class="multi-song-editor-backdrop" data-close-editor="1"></div><section class="multi-song-editor-dialog" role="document"><div class="multi-song-editor-head"><strong>EDIT SONG</strong><button type="button" class="multi-song-editor-close" aria-label="Close">✕</button></div><iframe title="CHORDIO Song Editor" src="song-editor-embed.html?editSong=${encodeURIComponent(songId)}&embeddedEditor=1&serviceId=${encodeURIComponent(String(service?.id||""))}" loading="eager"></iframe></section>`;
    document.body.appendChild(modal);
    try{ modal.showModal(); }catch(_){ modal.setAttribute("open",""); }
    const close=()=>{ try{ if(modal.open) modal.close(); }catch(_){} modal.remove(); };
    const iframe=modal.querySelector("iframe");
    iframe?.addEventListener("load",()=>{
        try{
            iframe.contentWindow?.postMessage({type:"chordio-open-embedded-song-editor",song:sourceSong||null},"*");
        }catch(_){ }
    });
    modal.querySelector(".multi-song-editor-close")?.addEventListener("click",close);
    modal.querySelector("[data-close-editor]")?.addEventListener("click",close);
    window.addEventListener("message",function handler(ev){
        if(ev.source!==modal.querySelector("iframe")?.contentWindow) return;
        if(ev.data?.type==="chordio-embedded-song-closed"){ window.removeEventListener("message",handler); close(); return; }
        if(ev.data?.type!=="chordio-embedded-song-saved") return;
        window.removeEventListener("message",handler);
        close();
        void (async()=>{
            try{
                const serviceId=localStorage.getItem("currentServiceId");
                if(serviceId&&auth.currentUser){
                    const snap=await getDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)));
                    if(snap.exists()) service={id:snap.id,...snap.data()};
                }
                if(ev.data.song){
                    // Show the saved song at once from what the editor sent back; the full library
                    // refresh below runs afterwards in the background.
                    const sv=ev.data.song,li=worshipHubSongs.findIndex(x=>String(x?.id||"")===String(sv.id));
                    if(li>=0) worshipHubSongs[li]={...worshipHubSongs[li],...sv}; else worshipHubSongs.push(sv);
                    multiSongLibraryCache=null;
                    await refreshActiveServiceOccurrenceFromMaster(sv);
                }
                renderMultiServiceSongs();
                renderMultiScreenControl();
                multiScreenBroadcast({});
                setMultiSlideStatus(`"${ev.data.song?.title||"Song"}" saved and updated on screen`);
                void refreshMultiSongLibrary().then(()=>renderMultiAddSongList()).catch(()=>{});
            }catch(error){console.warn("Unable to refresh Multi Screen after embedded song edit:",error);}
        })();
    },{once:false});
}

function updateMultiServiceSongCount(){
    const title=document.getElementById("multiServiceSongTitle");if(!title)return;
    let badge=title.querySelector(".multi-service-song-count");
    if(!badge){badge=document.createElement("span");badge.className="multi-service-song-count";title.appendChild(badge);}
    const queue=multiScreenQueue(),songs=queue.filter(x=>x.type==="song").length;
    badge.textContent=queue.length?`(${songs} song${songs===1?"":"s"}${queue.length>songs?` + ${queue.length-songs} slide${queue.length-songs===1?"":"s"}`:""})`:"";
}
function renderMultiServiceSongs(){
    const box=document.getElementById("multiServiceSongList");if(!box)return;box.innerHTML="";
    const queue=multiScreenQueue();
    updateMultiServiceSongCount();
    if(!queue.length){box.innerHTML='<div class="multi-preview-empty" style="height:120px">No songs in this Service Planner.</div>';return;}
    queue.forEach((entry,i)=>{
        const item=entry.item||{};
        const b=document.createElement("div");
        b.draggable=true;
        b.className="multi-service-song"+(i===multiScreenQueueIndex?" active":"")+(entry.type==="presentation"?" presentation-item":"");
        b.dataset.queueIndex=String(i);
        const isPresentation=entry.type==="presentation";
        if(entry.type!=="presentation"&&getMultiScreenSongBackground(item))b.classList.add("has-bg");
        b.innerHTML=`<span class="song-drag" title="Drag to reorder">☷</span><span class="song-num">${String(i+1).padStart(2,"0")}</span><span class="song-name">${isPresentation?"📄 ":""}${esc(item.title||"Untitled")}</span><span class="song-meta">${isPresentation?"PRESENTATION":"KEY: "+esc(item.serviceKey||item.key||item.originalKey||"—")+(item.presentationNote?` <span class="song-note-inline">| ${esc(item.presentationNote)}</span>`:"")}</span>${isPresentation?`<span class="song-note">${esc(String(item.presentationSlide?.text||"").replace(/\s+/g," ").slice(0,70))}</span>`:""}${isPresentation?`<button type="button" class="multi-service-presentation-delete" title="Remove this presentation" aria-label="Remove presentation">✕</button>`:`<button type="button" class="multi-service-song-edit" title="Edit this song" aria-label="Edit ${esc(item.title||"song")}">✎</button><button type="button" class="multi-service-song-delete" title="Remove this song from the Service Planner" aria-label="Remove ${esc(item.title||"song")} from Service Planner">✕</button>`}`;
        b.addEventListener("click",async e=>{
            if(e.target.closest("button"))return;
            await selectMultiScreenQueueEntry(i);
        });
        b.querySelector(".multi-service-song-edit")?.addEventListener("click",async e=>{
            e.preventDefault();e.stopPropagation();
            const songId=String(item?.id||"").trim();
            if(!songId){alert("This song does not have a valid Song ID.");return;}
            openEmbeddedMultiSongEditor(songId, item);
        });
        b.querySelector(".multi-service-song-delete")?.addEventListener("click",async e=>{
            e.preventDefault();e.stopPropagation();
            const title=item.title||"this song";
            if(!confirm(`Remove "${title}" from this Service Planner?\n\nThis removes it only from the selected Service Planner. The song remains in the main song library.`))return;
            const nextSongs=[...(service.songs||[])];
            // Remove the exact occurrence that was clicked. The same song can be in the
            // planner up to 3 times; matching by id alone deleted the first copy.
            let songIndex=Number.isInteger(Number(entry.sourceIndex))?Number(entry.sourceIndex):-1;
            if(songIndex<0||songIndex>=nextSongs.length)songIndex=nextSongs.findIndex(x=>String(x?.id||"")===String(item.id||""));
            if(songIndex<0)return;nextSongs.splice(songIndex,1);
            const nextQueue=multiScreenQueue().filter(x=>!(x.type==="song"&&Number(x.sourceIndex)===songIndex)).map(x=>x.type==="song"&&Number(x.sourceIndex)>songIndex?{...x,sourceIndex:Number(x.sourceIndex)-1}:x);
            service={...service,songs:nextSongs};
            await saveServiceSongs(nextSongs);await saveMultiScreenQueue(nextQueue);
            if(!nextSongs.length){index=0;song=null;}else{index=Math.min(songIndex,nextSongs.length-1);const current=nextSongs[index];song={...current,sections:normalizeSections(current.sections),serviceKey:current.serviceKey||current.key,transpose:Number(current.transpose||0)};transposeSteps=Number(song.transpose||0);}
            multiScreenQueueIndex=Math.max(0,Math.min(i,Math.max(0,nextQueue.length-1)));
            renderMultiScreenControl();renderMultiAddSongList();multiScreenBroadcast({sectionIndex:0,activePageSlide:null});setMultiSlideStatus(`"${title}" removed from Service`);
        });
        b.querySelector(".multi-service-presentation-delete")?.addEventListener("click",async e=>{
            e.preventDefault();e.stopPropagation();
            if(!confirm(`Remove "${item.title||"this presentation"}" from the Multi-Screen service sequence?`))return;
            const nextPres=(service.multiScreenPresentations||[]).filter(x=>String(x.id)!==String(item.id));
            service={...service,multiScreenPresentations:nextPres};
            await saveMultiScreenQueue(multiScreenQueue().filter(x=>!(x.type==="presentation"&&String(x.id)===String(item.id))));
            const serviceId=localStorage.getItem("currentServiceId");
            if(serviceId&&auth.currentUser)await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{multiScreenPresentations:nextPres,updatedAt:serverTimestamp()},{merge:true});
            multiScreenQueueIndex=Math.max(0,Math.min(i,Math.max(0,multiScreenQueue().length-1)));
            multiActivePageSlide=null;renderMultiScreenControl();multiScreenBroadcast({activePageSlide:null});setMultiSlideStatus("Presentation removed");
        });
        b.addEventListener("dragstart",e=>{e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",String(i));b.classList.add("dragging");});
        b.addEventListener("dragend",()=>b.classList.remove("dragging"));
        b.addEventListener("dragover",e=>{e.preventDefault();e.dataTransfer.dropEffect="move";b.classList.add("drag-over");});
        b.addEventListener("dragleave",()=>b.classList.remove("drag-over"));
        b.addEventListener("drop",async e=>{
            e.preventDefault();e.stopPropagation();b.classList.remove("drag-over");
            const from=Number(e.dataTransfer.getData("text/plain")),to=i;if(!Number.isInteger(from)||from===to)return;
            const next=[...multiScreenQueue()];const [moved]=next.splice(from,1);next.splice(to,0,moved);
            // Reorder the actual Service Planner songs to match the Multi-Screen sequence.
            const songEntries=next.filter(x=>x.type==="song");
            const currentSongs=Array.isArray(service?.songs)?[...service.songs]:[];
            // Use the queue's actual song objects/instance IDs. sourceIndex becomes stale after the first reorder.
            const reorderedSongs=songEntries.map(x=>x.item).filter(Boolean);
            if(reorderedSongs.length===currentSongs.length){
                service={...service,songs:reorderedSongs};
                await saveServiceSongs(reorderedSongs);
                try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
            }
            // Rebuild queue references using the newly saved song indexes.
            const rebuilt=next.map(x=>{
                if(x.type!=="song") return x;
                const idx=reorderedSongs.findIndex(s=>String(s?._chordioInstanceId||s?.id||"")===String(x.item?._chordioInstanceId||x.item?.id||""));
                return {...x,item:reorderedSongs[idx]||x.item,sourceIndex:idx>=0?idx:x.sourceIndex};
            });
            await saveMultiScreenQueue(rebuilt);
            multiScreenQueueIndex=Math.max(0,Math.min(to,Math.max(0,rebuilt.length-1)));
            renderMultiScreenControl();
            multiScreenBroadcast({});
        });
        box.appendChild(b);
    });
}
function renderMultiSlides(){
    const box=document.getElementById("multiSlideList");if(!box)return;box.innerHTML="";const slides=currentServiceSongSlides();
    if(!slides.length){box.innerHTML='<div class="multi-preview-empty">No page slides for this song.</div>';return;}
    slides.forEach((slide,i)=>{const row=document.createElement("div");row.className="multi-slide-row"+(i===multiSelectedPageSlideIndex?" active":"");row.draggable=true;row.innerHTML=`<span class="multi-slide-number">${i+1}</span><strong>${esc(slide.title||`Page ${i+1}`)}</strong><span>${esc(String(slide.text||"").replace(/\s+/g," ").slice(0,90))}</span>`;row.onclick=()=>{multiSelectedPageSlideIndex=i;const title=document.getElementById("multiSlideTitle"),text=document.getElementById("multiSlideText");if(title)title.value=slide.title||"";if(text)text.value=slide.text||"";renderMultiSlides();};row.addEventListener("dragstart",e=>{e.dataTransfer.setData("text/plain",String(i));});row.addEventListener("dragover",e=>e.preventDefault());row.addEventListener("drop",async e=>{e.preventDefault();const from=Number(e.dataTransfer.getData("text/plain"));if(!Number.isInteger(from)||from===i)return;const next=[...slides];const [m]=next.splice(from,1);next.splice(i,0,m);const updated=service.songs.map((x,j)=>j===index?{...x,pageSlides:next}:x);await saveServiceSongs(updated);multiSelectedPageSlideIndex=Math.min(i,next.length-1);renderMultiSlides();});box.appendChild(row);});
}
async function saveMultiScreenPresentationStore(presentations){
    service={...service,multiScreenPresentations:presentations};
    try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
    const serviceId=localStorage.getItem("currentServiceId");
    if(serviceId&&auth.currentUser){
        try{await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{multiScreenPresentations:presentations,updatedAt:serverTimestamp()},{merge:true});return true;}
        catch(error){console.warn("Unable to save Multi-Screen presentations:",error);return false;}
    }
    return true;
}
async function addPresentationEntryForSlide(slide){
    if(!service?.songs?.[index]||!slide)return null;
    const existing=(service.multiScreenPresentations||[]).find(p=>String(p?.presentationSlide?.id||"")===String(slide.id));
    const presentation=existing||{id:`presentation-${slide.id}`,title:slide.title||"Presentation",artist:"Presentation",presentation:true,presentationForSongId:String(service.songs[index].id||""),presentationSourceSongTitle:String(service.songs[index].title||""),presentationSlide:{...slide},presentationSlideIndex:0};
    const presentations=existing?[...(service.multiScreenPresentations||[])]:[...(service.multiScreenPresentations||[]),presentation];
    await saveMultiScreenPresentationStore(presentations);
    const queue=multiScreenQueue();
    const alreadyQueued=queue.some(x=>x.type==="presentation"&&String(x.id)===String(presentation.id));
    if(!alreadyQueued){
        const sourceId=String(service.songs[index].id||"");
        let at=queue.findIndex(x=>x.type==="song"&&String(x.id)===sourceId);
        if(at<0)at=queue.length-1;
        queue.splice(at+1,0,{type:"presentation",id:presentation.id,item:presentation});
        await saveMultiScreenQueue(queue);
    }else{
        // The queue builder can already expose a newly saved presentation via
        // its compatibility append. Do not insert it a second time.
        await saveMultiScreenQueue(queue);
    }
    return presentation;
}
async function syncPresentationForSlide(slide){
    if(!slide)return;
    const presentations=[...(service.multiScreenPresentations||[])];
    const pos=presentations.findIndex(p=>String(p?.presentationSlide?.id||p?.id||"").replace(/^presentation-/,"")===String(slide.id));
    if(pos<0)return;
    presentations[pos]={...presentations[pos],title:slide.title||"Presentation",presentationSlide:{...slide}};
    await saveMultiScreenPresentationStore(presentations);
}
async function addPageSlide(){
    if(!service?.songs?.[index])return;
    const title=String(document.getElementById("multiSlideTitle")?.value||"").trim();
    const text=String(document.getElementById("multiSlideText")?.value||"").trim();
    if(!text){alert("Please enter the slide words first.");return;}
    const slide={id:`slide-${Date.now()}`,title,text};
    const slides=[...currentServiceSongSlides(),slide];
    const sourceSong=service.songs[index];
    await saveServiceSongs(service.songs.map((x,i)=>i===index?{...x,pageSlides:slides}:x));
    const presentation=await addPresentationEntryForSlide(slide);
    multiSelectedPageSlideIndex=slides.length-1;renderMultiSlides();
    if(presentation){multiScreenQueueIndex=multiScreenQueue().findIndex(x=>x.type==="presentation"&&String(x.id)===String(presentation.id));}
    setMultiSlideStatus("Slide added and added to Service Song as PRESENTATION");
    renderMultiServiceSongs();multiScreenBroadcast({});
}
async function saveSelectedPageSlide(){
    if(multiSelectedPageSlideIndex<0||!service?.songs?.[index])return addPageSlide();
    const slides=[...currentServiceSongSlides()];
    const title=String(document.getElementById("multiSlideTitle")?.value||"").trim();
    const text=String(document.getElementById("multiSlideText")?.value||"").trim();
    if(!text){alert("Please enter the slide words first.");return;}
    slides[multiSelectedPageSlideIndex]={...slides[multiSelectedPageSlideIndex],title,text};
    await saveServiceSongs(service.songs.map((x,i)=>i===index?{...x,pageSlides:slides}:x));
    await syncPresentationForSlide(slides[multiSelectedPageSlideIndex]);
    renderMultiSlides();renderMultiServiceSongs();setMultiSlideStatus("Slide and Service Presentation saved");
    multiScreenBroadcast({});
}
async function deleteSelectedPageSlide(){
    if(multiSelectedPageSlideIndex<0||!service?.songs?.[index])return;
    const slides=[...currentServiceSongSlides()];
    const removed=slides[multiSelectedPageSlideIndex];
    slides.splice(multiSelectedPageSlideIndex,1);
    await saveServiceSongs(service.songs.map((x,i)=>i===index?{...x,pageSlides:slides}:x));
    if(removed){
        const presentations=[...(service.multiScreenPresentations||[])];
        const presentation=presentations.find(p=>String(p?.presentationSlide?.id||"")===String(removed.id));
        const nextPres=presentations.filter(p=>String(p?.presentationSlide?.id||"")!==String(removed.id));
        await saveMultiScreenPresentationStore(nextPres);
        if(presentation)await saveMultiScreenQueue(multiScreenQueue().filter(x=>!(x.type==="presentation"&&String(x.id)===String(presentation.id))));
    }
    multiSelectedPageSlideIndex=Math.min(multiSelectedPageSlideIndex,slides.length-1);
    if(multiSelectedPageSlideIndex<0){document.getElementById("multiSlideTitle").value="";document.getElementById("multiSlideText").value="";}
    multiActivePageSlide=null;renderMultiSlides();renderMultiServiceSongs();setMultiSlideStatus("Slide and Service Presentation deleted");multiScreenBroadcast({activePageSlide:null});
}
function setMultiSlideStatus(text,ms){const el=document.getElementById("multiSlideStatus");if(el){el.textContent=text;setTimeout(()=>{if(el.textContent===text)el.textContent="";},ms||(String(text).length>60?7000:1500));}}
function castSelectedPageSlide(){const slides=currentServiceSongSlides(),slide=slides[multiSelectedPageSlideIndex];if(!slide){alert("Select a page slide first.");return;}multiActivePageSlide={...slide,index:multiSelectedPageSlideIndex};multiScreenBroadcast({activePageSlide:multiActivePageSlide});setMultiSlideStatus("Slide cast to enabled screens");}
function stopPageSlideCast(){multiActivePageSlide=null;multiScreenBroadcast({activePageSlide:null});setMultiSlideStatus("Slide cast stopped");}
const CHORDIO_BIBLE_BOOKS=["Genesis","Exodus","Leviticus","Numbers","Deuteronomy","Joshua","Judges","Ruth","1 Samuel","2 Samuel","1 Kings","2 Kings","1 Chronicles","2 Chronicles","Ezra","Nehemiah","Esther","Job","Psalms","Proverbs","Ecclesiastes","Song of Solomon","Isaiah","Jeremiah","Lamentations","Ezekiel","Daniel","Hosea","Joel","Amos","Obadiah","Jonah","Micah","Nahum","Habakkuk","Zephaniah","Haggai","Zechariah","Malachi","Matthew","Mark","Luke","John","Acts","Romans","1 Corinthians","2 Corinthians","Galatians","Ephesians","Philippians","Colossians","1 Thessalonians","2 Thessalonians","1 Timothy","2 Timothy","Titus","Philemon","Hebrews","James","1 Peter","2 Peter","1 John","2 John","3 John","Jude","Revelation"];
const CHORDIO_BIBLE_TRANSLATIONS={BSB:{label:"Berean Standard Bible",id:"BSB"}};
const CHORDIO_BIBLE_BOOK_IDS={Genesis:"GEN",Exodus:"EXO",Leviticus:"LEV",Numbers:"NUM",Deuteronomy:"DEU",Joshua:"JOS",Judges:"JDG",Ruth:"RUT","1 Samuel":"1SA","2 Samuel":"2SA","1 Kings":"1KI","2 Kings":"2KI","1 Chronicles":"1CH","2 Chronicles":"2CH",Ezra:"EZR",Nehemiah:"NEH",Esther:"EST",Job:"JOB",Psalms:"PSA",Proverbs:"PRO",Ecclesiastes:"ECC","Song of Solomon":"SNG",Isaiah:"ISA",Jeremiah:"JER",Lamentations:"LAM",Ezekiel:"EZK",Daniel:"DAN",Hosea:"HOS",Joel:"JOL",Amos:"AMO",Obadiah:"OBA",Jonah:"JON",Micah:"MIC",Nahum:"NAM",Habakkuk:"HAB",Zephaniah:"ZEP",Haggai:"HAG",Zechariah:"ZEC",Malachi:"MAL",Matthew:"MAT",Mark:"MRK",Luke:"LUK",John:"JHN",Acts:"ACT",Romans:"ROM","1 Corinthians":"1CO","2 Corinthians":"2CO",Galatians:"GAL",Ephesians:"EPH",Philippians:"PHP",Colossians:"COL","1 Thessalonians":"1TH","2 Thessalonians":"2TH","1 Timothy":"1TI","2 Timothy":"2TI",Titus:"TIT",Philemon:"PHM",Hebrews:"HEB",James:"JAS","1 Peter":"1PE","2 Peter":"2PE","1 John":"1JN","2 John":"2JN","3 John":"3JN",Jude:"JUD",Revelation:"REV"};
function initOnlineBibleControls(){const list=document.getElementById("multiBibleBookList");if(list&&!list.dataset.ready){list.innerHTML=CHORDIO_BIBLE_BOOKS.map(book=>`<option value="${esc(book)}"></option>`).join("");list.dataset.ready="1";}updateOnlineBibleReferencePreview();}
function getOnlineBibleReference(){const book=String(document.getElementById("multiBibleBook")?.value||"").trim(),chapter=String(document.getElementById("multiBibleChapter")?.value||"").trim(),verse=String(document.getElementById("multiBibleVerse")?.value||"").trim().replace(/[–—]/g,"-").replace(/\s+/g,"");if(!book||!chapter||!verse||!/^[0-9]+$/.test(chapter)||!/^[0-9]+(?:-[0-9]+)?$/.test(verse)||!CHORDIO_BIBLE_BOOK_IDS[book])return "";return `${book} ${chapter}:${verse}`;}
function getOnlineBibleVersion(){return "BSB";}
function updateOnlineBibleReferencePreview(){return getOnlineBibleReference();}
async function fetchHelloAOBible(reference){
    const m=String(reference||"").match(/^(.*?)\s+(\d+):(\d+(?:-\d+)?)$/);if(!m)throw new Error("Invalid scripture reference");
    const bookId=CHORDIO_BIBLE_BOOK_IDS[m[1]];const chapter=m[2];const range=m[3];if(!bookId)throw new Error("Book not supported");
    const url=`https://bible.helloao.org/api/BSB/${bookId}/${chapter}.simple.json`;
    const response=await fetch(url,{headers:{Accept:"application/json"}});if(!response.ok)throw new Error(`HTTP ${response.status}`);
    const data=await response.json();const parts=range.split("-").map(Number),from=parts[0],to=parts[1]||from;
    const verses=Array.isArray(data?.chapter?.content)?data.chapter.content.filter(v=>v?.type==="verse"&&Number(v.number)>=from&&Number(v.number)<=to):[];
    if(!verses.length)throw new Error("Verse not found");
    const text=verses.map(v=>{const verseNo=Number(v.number);const verseText=String(v.text||"").replace(/\s+/g," ").trim();return verseText?(range.includes("-")?`${verseNo}. ${verseText}`:verseText):"";}).filter(Boolean).join(" ").trim();
    if(!text)throw new Error("Verse text empty");
    return {reference,text,version:"BSB"};
}
function setBibleResultText(results,text){if(!results)return;results.innerHTML="";const verse=document.createElement("div");verse.className="multi-bible-result";verse.textContent=String(text||"").trim();results.appendChild(verse);}
function populateOnlineBibleResult(reference,data){const results=document.getElementById("multiBibleResults"),textBox=document.getElementById("multiBibleText"),text=String(data?.text||"").trim();if(textBox)textBox.value=text;setBibleResultText(results,text);const title=document.getElementById("multiSlideTitle"),slideText=document.getElementById("multiSlideText");if(title)title.value=reference;if(slideText)slideText.value=text;return text;}
async function fetchOnlineBibleVerse(){const reference=getOnlineBibleReference(),results=document.getElementById("multiBibleResults"),textBox=document.getElementById("multiBibleText");if(!reference){if(results)results.textContent="Enter Book, Chapter and Verse.";return null;}if(results)results.textContent="Searching…";try{return populateOnlineBibleResult(reference,await fetchHelloAOBible(reference));}catch(error){console.warn("Online Bible lookup failed:",error);if(results)results.textContent="Unable to retrieve this scripture. Check the reference and internet connection.";if(textBox)textBox.value="";return null;}}
async function addBibleReferenceSlide(){const reference=getOnlineBibleReference(),version="BSB";if(!reference){alert("Enter Book, Chapter and Verse first. Example: John → 3 → 16 or John → 3 → 1-5.");return;}let text=String(document.getElementById("multiBibleText")?.value||"").trim();if(!text)text=await fetchOnlineBibleVerse();if(!text)return;if(!service?.songs?.[index]){alert("Open a Service Planner song first.");return;}const slide={id:`scripture-${Date.now()}`,title:reference,text,scriptureReference:reference,scriptureVersion:version},slides=[...currentServiceSongSlides(),slide];await saveServiceSongs(service.songs.map((x,i)=>i===index?{...x,pageSlides:slides}:x));const presentation=await addPresentationEntryForSlide(slide);multiSelectedPageSlideIndex=slides.length-1;renderMultiSlides();if(presentation)multiScreenQueueIndex=multiScreenQueue().findIndex(x=>x.type==="presentation"&&String(x.id)===String(presentation.id));renderMultiServiceSongs();multiScreenBroadcast({});const title=document.getElementById("multiSlideTitle"),slideText=document.getElementById("multiSlideText");if(title)title.value=slide.title;if(slideText)slideText.value=slide.text;setMultiSlideStatus("Scripture added as slide");}

/* PHASE 17 — Edit the currently selected Service Planner from Multi-Screen.
   Reuse the same Service Planner editor used by the dashboard so changes to
   name/date/songs are saved to the same Firebase service and appear in the
   Service Planner list the next time it is opened. */
async function openMultiServicePlannerEditor(){
    if(!service?.id){alert("No Service Planner is selected.");return;}
    try{
        // The shared editor expects the master song library on window.songs.
        // Keep the editor's source synchronized with the Multi-Screen library.
        window.songs = Array.isArray(worshipHubSongs) ? worshipHubSongs : [];
        if(window.chordioV63?.openEditService){
            window.chordioV63.openEditService(JSON.parse(JSON.stringify(service)));
            return;
        }
        alert("Service Planner editor is not available.");
    }catch(error){
        console.error("Unable to open Service Planner editor from Multi-Screen:",error);
        alert("Unable to open Service Planner editor.");
    }
}

// custom-song.html does not load app.js, so provide the same update bridge here.
// This makes the shared New/Edit Service dialog save directly to the current
// user's Firebase Service Planner and immediately update the Multi-Screen state.
if(typeof window.chordioUpdateService !== "function"){
    window.chordioUpdateService = async function(serviceId,payload){
        if(!auth.currentUser){alert("Please login first.");return false;}
        const id=String(serviceId||localStorage.getItem("currentServiceId")||service?.id||"");
        if(!id){alert("Service Planner not found.");return false;}
        const updated={
            ...(service||{}),
            id,
            name:String(payload?.name||service?.name||"").trim(),
            date:String(payload?.date||"")
        };
        if(!updated.name){alert("Enter a service title.");return false;}
        if(!Array.isArray(payload?.songs)) return false;
        const used=new Set();
        updated.songs=payload.songs.map((item,i)=>{
            const existing=String(item?._chordioInstanceId||"").trim();
            if(existing&&!used.has(existing)){used.add(existing);return item;}
            const instanceId=createServiceSongInstanceId(i);used.add(instanceId);
            return {...item,_chordioInstanceId:instanceId};
        });
        try{
            // Firestore rejects `undefined` values; strip them so a valid edit never fails the save.
            const cleanSongs=JSON.parse(JSON.stringify(updated.songs));
            await setDoc(doc(db,"users",auth.currentUser.uid,"services",id),{
                name:updated.name,
                date:updated.date,
                songs:cleanSongs,
                updatedAt:serverTimestamp()
            },{merge:true});
            service=updated;
            localStorage.setItem("currentServiceId",id);
            localStorage.setItem("currentServiceName",updated.name);
            localStorage.setItem("currentServiceSnapshot",JSON.stringify(updated));
            // Rebuild the Multi-Screen queue so additions/removals from the
            // editor are immediately reflected in the current service.
            const currentQueue=multiScreenQueue();
            const presentations=currentQueue.filter(x=>x.type==="presentation");
            const songQueue=updated.songs.map((item,i)=>({type:"song",id:String(item?.id||""),item,sourceIndex:i})).filter(x=>x.id);
            const rebuilt=[...songQueue,...presentations];
            await saveMultiScreenQueue(rebuilt);
            index=Math.max(0,Math.min(index,Math.max(0,updated.songs.length-1)));
            if(updated.songs[index]){
                song={...updated.songs[index],sections:normalizeSections(updated.songs[index].sections),serviceKey:updated.songs[index].serviceKey||updated.songs[index].key,transpose:Number(updated.songs[index].transpose||0)};
                transposeSteps=Number(song.transpose||0);
            }else{song=null;index=0;}
            multiScreenQueueIndex=Math.max(0,Math.min(multiScreenQueueIndex,Math.max(0,rebuilt.length-1)));
            renderMultiScreenControl();
            setMultiSlideStatus("Service Planner updated");
            return true;
        }catch(error){
            console.error("Unable to update Service Planner from Multi-Screen:",error);
            alert(error?.code==="permission-denied"?"Unable to update Service Planner: this account is not allowed to edit it. Please sign in again.":"Unable to update Service Planner ("+(error?.code||error?.message||"unknown error")+"). Please check your connection and try again.");
            return false;
        }
    };
}

function initMultiFeatureAccordions(){
    const root=document.getElementById("multiScreenControl");if(!root)return;
    root.querySelectorAll(".multi-feature-toggle").forEach(toggle=>{
        toggle.style.display="none";
    });
    root.querySelectorAll(".multi-feature-tab").forEach(tab=>{
        if(tab.dataset.bound==="1")return;
        tab.dataset.bound="1";
        tab.addEventListener("click",()=>{
            const target=String(tab.dataset.featureTab||"");
            if(target==="backgrounds"){
                root.querySelectorAll(".multi-feature-tab").forEach(t=>{t.classList.toggle("active",t===tab);t.setAttribute("aria-selected",String(t===tab));});
                document.getElementById("multiBackgroundSettingsPanel")?.classList.add("open");
                return;
            }
            const panel=root.querySelector(`.multi-feature-panel[data-feature-panel="${CSS.escape(target)}"]`);
            if(!panel)return;
            const wasOpen=panel.classList.contains("tab-active");
            root.querySelectorAll(".multi-feature-panel").forEach(p=>p.classList.remove("tab-active"));
            root.querySelectorAll(".multi-feature-tab").forEach(t=>{t.classList.remove("active");t.setAttribute("aria-selected","false");});
            if(!wasOpen){panel.classList.add("tab-active");tab.classList.add("active");tab.setAttribute("aria-selected","true");}
        });
        tab.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();tab.click();}});
    });
    root.querySelectorAll(".multi-feature-panel").forEach(panel=>panel.classList.remove("tab-active"));
    initChordioBgGallery();
}
function renderMultiScreenControl(){
    const title=document.getElementById("multiServiceSongTitle");
    if(title) title.textContent=service?.name?`SERVICE SONG - ${service.name}`:"NO SERVICE PLANNER SELECTED";
    renderMultiServiceSongs();renderMultiScreenSectionButtons();renderMultiPartLyricsPreview();renderMultiStructureList();renderMultiBackgroundControls();syncMultiLyricsSettingsControls();syncMultiLyricsEditor();renderMultiSlides();renderMultiScreenPreviews();
}
function renderMultiLivePreview(){renderMultiPartLyricsPreview();}
function renderMultiPartLyricsPreview(){
    const box=document.getElementById("multiPartLyricsPreview");if(!box)return;box.innerHTML="";
    const layout=getPresentationLayout(),sections=normalizeSections(song?.sections||[]);
    if(!song||!layout.length){box.innerHTML='<div class="multi-preview-empty">Select a song part.</div>';return;}
    const visible=multiScreenVisibleSections();
    const selectedId=visible[multiScreenCurrentSection]?.item?.id;
    const settings=getMultiLyricsSettings();

    layout.forEach((item,pos)=>{
        const section=sections[Number(item.id)];if(!section)return;
        const hidden=item.visible===false;
        const part=document.createElement("div");
        part.className="multi-part-preview-section"+(String(item.id)===String(selectedId)&&!hidden?" active":"")+(hidden?" hidden-part":"");
        part.draggable=true;part.dataset.layoutPosition=String(pos);part.dataset.sectionId=String(item.id);
        const head=document.createElement("div");head.className="multi-part-preview-section-head";
        const headTitle=document.createElement("div");headTitle.className="multi-part-preview-section-title";headTitle.textContent=presentationSectionLabel(section,pos);
        const hide=document.createElement("button");hide.type="button";hide.className="multi-part-preview-hide";hide.textContent=hidden?"UNHIDE":"HIDE";hide.title=hidden?"Show this song part":"Hide this song part";
        head.append(headTitle,hide);
        part.appendChild(head);
        const lines=getMultiLyricsForSection(section,item.id);
        const body=document.createElement("div");body.className="multi-part-preview-section-lines";
        lines.forEach(text=>{const ly=document.createElement("div");ly.textContent=String(text||"");ly.style.fontFamily=settings.fontFamily||"Arial";ly.style.fontSize=`${Math.max(10,Math.min(80,Number(settings.fontPx||100)))}px`;ly.style.fontWeight=settings.bold?"800":"400";ly.style.fontStyle=settings.italic?"italic":"normal";ly.style.textDecoration=settings.underline?"underline":"none";ly.style.color=settings.color||"#111827";ly.style.letterSpacing=`${Number(settings.letterSpacing||0)}px`;ly.style.lineHeight=String(Math.max(.7,Math.min(2.4,Number(settings.spacing)||1.15)));body.appendChild(ly);});
        part.appendChild(body);
        part.addEventListener("click",e=>{
            if(e.target.closest(".multi-part-preview-hide"))return;
            const vi=multiScreenVisibleSections().findIndex(x=>String(x.item.id)===String(item.id));
            if(vi>=0){multiScreenSelectSection(vi,presentationSectionLabel(section,vi));part.focus();}
        });
        part.tabIndex=0;
        part.addEventListener("keydown",e=>{
            if(e.key==="Enter"||e.key===" "){e.preventDefault();part.click();}
        });
        hide.addEventListener("click",async e=>{
            e.preventDefault();e.stopPropagation();
            const next=getPresentationLayout();const target=next.find(x=>String(x.id)===String(item.id));if(!target)return;
            target.visible=target.visible===false;
            await savePresentationLayout(next);
            const newVisible=multiScreenVisibleSections();
            if(!newVisible.length){multiScreenCurrentSection=0;}
            else{
                const nextSelected=Math.max(0,newVisible.findIndex(x=>String(x.item.id)===String(selectedId)));
                multiScreenCurrentSection=nextSelected>=0?nextSelected:Math.min(multiScreenCurrentSection,newVisible.length-1);
            }
            renderMultiScreenSectionButtons();renderMultiPartLyricsPreview();renderMultiScreenPreviews();multiScreenBroadcast({sectionIndex:multiScreenCurrentSection});
        });
        part.addEventListener("dragstart",e=>{e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",String(item.id));part.classList.add("dragging");});
        part.addEventListener("dragend",()=>part.classList.remove("dragging"));
        part.addEventListener("dragover",e=>{e.preventDefault();e.dataTransfer.dropEffect="move";part.classList.add("drag-over");});
        part.addEventListener("dragleave",()=>part.classList.remove("drag-over"));
        part.addEventListener("drop",async e=>{
            e.preventDefault();e.stopPropagation();part.classList.remove("drag-over");
            const fromId=String(e.dataTransfer.getData("text/plain")),toId=String(item.id);if(!fromId||fromId===toId)return;
            const next=getPresentationLayout(),from=next.findIndex(x=>String(x.id)===fromId),to=next.findIndex(x=>String(x.id)===toId);
            if(from<0||to<0)return;
            const [moved]=next.splice(from,1);next.splice(to,0,moved);
            await savePresentationLayout(next);
            const visAfter=multiScreenVisibleSections(),selectedAfter=visAfter.findIndex(x=>String(x.item.id)===String(selectedId));
            multiScreenCurrentSection=Math.max(0,selectedAfter<0?0:selectedAfter);
            renderMultiScreenSectionButtons();renderMultiPartLyricsPreview();renderMultiScreenPreviews();multiScreenBroadcast({sectionIndex:multiScreenCurrentSection});
        });
        box.appendChild(part);
    });
}
function syncMultiLyricsSettingsControls(){
    const settings=getMultiLyricsSettings();
    const fields=[
        ["multiLyricsSpacing",settings.spacing],
        ["multiLyricsVertical",settings.vertical],
        ["multiLyricsFontPx",settings.fontPx],
        ["multiLyricsAlign",settings.align],
        ["multiLyricsFontFamily",settings.fontFamily],
        ["multiLyricsColor",settings.color],
        ["multiLyricsLetterSpacing",settings.letterSpacing]
    ];
    fields.forEach(([id,value])=>{
        const el=document.getElementById(id);
        // Never overwrite the field currently being edited.
        if(el && document.activeElement!==el) el.value=String(value);
    });
    ["multiLyricsBold","multiLyricsItalic","multiLyricsUnderline"].forEach(id=>{
        const el=document.getElementById(id);
        const key=id.replace("multiLyrics","").toLowerCase();
        if(el){const on=!!settings[key];el.setAttribute("aria-pressed",String(on));el.classList.toggle("active",on);}
    });
    const a=document.getElementById("multiLyricsSpacingValue");
    if(a)a.textContent=Number(settings.spacing).toFixed(2);
    const b=document.getElementById("multiLyricsVerticalValue");
    if(b)b.textContent=`${Math.round(Number(settings.vertical))}%`;
    const c=document.getElementById("multiLyricsFontValue");
    if(c)c.textContent=`${Math.round(Number(settings.fontPx||100))} px`;
    const color=document.getElementById("multiLyricsColorValue");
    if(color)color.textContent=String(settings.color||"#FFFFFF").toUpperCase();
}
function readMultiLyricsSettingsControls(){return{spacing:Number(document.getElementById("multiLyricsSpacing")?.value||1.15),vertical:Number(document.getElementById("multiLyricsVertical")?.value||50),fontPx:Number(document.getElementById("multiLyricsFontPx")?.value||100),align:document.getElementById("multiLyricsAlign")?.value||"center",fontFamily:document.getElementById("multiLyricsFontFamily")?.value||"Arial",color:document.getElementById("multiLyricsColor")?.value||"#FFFFFF",letterSpacing:Number(document.getElementById("multiLyricsLetterSpacing")?.value||0),bold:document.getElementById("multiLyricsBold")?.getAttribute("aria-pressed")==="true",italic:document.getElementById("multiLyricsItalic")?.getAttribute("aria-pressed")==="true",underline:document.getElementById("multiLyricsUnderline")?.getAttribute("aria-pressed")==="true"};}
function fitMultiLyricsPreviewToStage(stage, element, settings){
    if(!stage||!element)return;
    const refH=1080, refW=1920;
    const scale=Math.max(.1,Math.min(1,stage.clientHeight/refH));
    const requested=Math.max(10,Math.min(240,Number(settings?.fontPx)||100))*scale;
    const spacing=Math.max(.7,Math.min(2.2,Number(settings?.spacing)||1.15));
    const vertical=Math.max(0,Math.min(100,Number(settings?.vertical)||50));
    const width=Math.max(1,stage.clientWidth),height=Math.max(1,stage.clientHeight);
    element.style.width='100%';element.style.height='100%';element.style.boxSizing='border-box';
    element.style.display='flex';element.style.flexDirection='column';element.style.justifyContent='flex-start';
    element.style.alignItems='stretch';element.style.paddingLeft='6%';element.style.paddingRight='6%';
    element.style.paddingTop='0';element.style.paddingBottom='0';element.style.lineHeight=String(spacing);
    const lines=[...element.children];
    lines.forEach(line=>{line.style.margin='0';line.style.padding='0';line.style.width='100%';line.style.boxSizing='border-box';line.style.lineHeight=String(spacing);});
    const applySize=size=>{element.style.fontSize=`${size}px`;lines.forEach(line=>line.style.fontSize=`${size}px`);};
    const fits=size=>{applySize(size);const h=element.scrollHeight,w=element.scrollWidth;return h<=height*.90+1&&w<=width*.92+1;};
    let low=Math.max(7,requested*.18),high=requested,best=low;
    if(fits(high))best=high;else for(let i=0;i<16&&low<=high;i++){const mid=(low+high)/2;if(fits(mid)){best=mid;low=mid+.25;}else high=mid-.25;}
    applySize(best);
    const used=element.scrollHeight,free=Math.max(0,height-used),top=free*(vertical/100);
    element.style.paddingTop=`${Math.round(top)}px`;element.style.paddingBottom=`${Math.max(0,Math.round(free-top))}px`;
    element.dataset.fittedFontSize=String(best);
    element.dataset.referenceScreen=`${refW}x${refH}`;
}

function initUnifiedMultiScreenOutputSettings(){
    const btn=document.getElementById("multiScreenOutputSettingsBtn");
    let drawer=document.querySelector(".multi-output-settings-in-preview");
    if(!btn||!drawer)return;

    // Phase 16: move the real settings panel to BODY so parent preview CSS/overflow
    // can never hide or clip it. Keep the same DOM so existing setting controls work.
    if(drawer.parentElement!==document.body){
        document.body.appendChild(drawer);
    }
    drawer.classList.add("chordio-screen-settings-popup");

    // There is one close button for the whole SCREEN OUTPUT SETTINGS panel.
    // Remove/hide the old per-screen close controls so there can never be four.
    drawer.querySelectorAll(".multi-popup-close,.multi-screen-settings-close,.multi-preview-settings-close").forEach(el=>el.remove());
    let globalClose=drawer.querySelector(".chordio-screen-settings-global-close");
    if(!globalClose){
        globalClose=document.createElement("button");
        globalClose.type="button";
        globalClose.className="chordio-screen-settings-global-close";
        globalClose.setAttribute("aria-label","Close screen output settings");
        globalClose.title="Close";
        globalClose.textContent="✕";
        drawer.appendChild(globalClose);
    }

    if(btn.dataset.bound==="1")return;
    btn.dataset.bound="1";

    const close=()=>{
        drawer.classList.remove("phase12-open","phase16-open");
        document.body.classList.remove("chordio-output-settings-open");
    };
    const open=()=>{
        drawer.classList.add("phase16-open");
        document.body.classList.add("chordio-output-settings-open");
    };

    btn.addEventListener("click",ev=>{ev.preventDefault();ev.stopPropagation();open();});
    globalClose.addEventListener("click",ev=>{ev.preventDefault();ev.stopPropagation();close();});
    // Clicking the overlay/backdrop closes the popup.
    drawer.addEventListener("click",ev=>{if(ev.target===drawer)close();});
    document.addEventListener("keydown",ev=>{if(ev.key==="Escape"&&drawer.classList.contains("phase16-open"))close();});
}

function renderMultiScreenPreviews(){
    initUnifiedMultiScreenOutputSettings();
    const box=document.getElementById("multiScreenPreviews");if(!box)return;
    // Settings dialogs are portaled to <body> so they can never be clipped by the preview grid/card.
    document.querySelectorAll(".multi-preview-card-settings[data-portal='1']").forEach(el=>el.remove());
    box.innerHTML="";
    multiScreenClampSection();
    const visible=multiScreenVisibleSections(),selected=visible[multiScreenCurrentSection]?.section,settings=getMultiLyricsSettings();
    // The preview represents only the outputs currently marked USE.
    // 1 used screen = 1 preview, 2 used screens = 2 previews, etc.
    const enabledSlots=[1,2,3,4].filter(n=>multiScreenEnabled[n]!==false);
    const count=Math.min(4,enabledSlots.length);
    const slots=enabledSlots.slice(0,count);
    box.classList.remove("preview-count-1","preview-count-2","preview-count-3","preview-count-4","preview-expanded");
    box.classList.add(`preview-count-${count}`);if(multiScreenPreviewExpanded)box.classList.add("preview-expanded");

    // V65.4: remove the Screen 1–4 selector toolbar above the preview.
    // The preview cards themselves remain visible.
    const grid=document.createElement("div");grid.className="multi-screen-preview-layout";box.appendChild(grid);
    const screens=slots;
    if(!screens.length){
        const empty=document.createElement("div");
        empty.className="multi-screen-preview-empty-state";
        empty.textContent="No screens are currently set to USE.";
        grid.appendChild(empty);
    }
    screens.forEach(n=>{
        const card=document.createElement("div");
        card.className="multi-screen-preview-card"+(multiScreenEnabled[n]===false?" disabled":"")+(multiScreenPreviewExpanded===n?" expanded":"");
        card.dataset.screen=String(n);
        card.draggable=true;
        card.title=`Drag Screen ${n} to change the preview sequence`;
        card.addEventListener("dragstart",ev=>{
            ev.dataTransfer.effectAllowed="move";
            ev.dataTransfer.setData("text/plain",String(n));
            card.classList.add("dragging");
        });
        card.addEventListener("dragend",()=>card.classList.remove("dragging"));
        card.addEventListener("dragover",ev=>{ev.preventDefault();ev.dataTransfer.dropEffect="move";card.classList.add("drag-over");});
        card.addEventListener("dragleave",()=>card.classList.remove("drag-over"));
        card.addEventListener("drop",ev=>{
            ev.preventDefault();ev.stopPropagation();card.classList.remove("drag-over");
            const from=Number(ev.dataTransfer.getData("text/plain"));
            const to=n;
            if(!from||from===to)return;
            const ordered=[...multiScreenPreviewSlots];
            const fromIndex=ordered.indexOf(from),toIndex=ordered.indexOf(to);
            if(fromIndex<0||toIndex<0)return;
            ordered.splice(fromIndex,1);
            ordered.splice(ordered.indexOf(to),0,from);
            multiScreenPreviewSlots=ordered;
            try{localStorage.setItem("chordioMultiScreenPreviewSlots",JSON.stringify(multiScreenPreviewSlots));}catch(_){}
            multiScreenPreviewExpanded=0;
            renderMultiScreenPreviews();
        });
        const head=document.createElement("div");head.className="multi-screen-preview-card-head";
        const title=document.createElement("strong");title.textContent=`SCREEN ${n}`;
        const mode=document.createElement("span");mode.textContent=multiScreenEnabled[n]===false?"HIDDEN":multiScreenModeLabel(multiScreenModes[n]);
        const status=document.createElement("span");status.id=`multiScreenLiveStatus${n}`;status.className="multi-screen-live-status";status.textContent=multiScreenEnabled[n]===false?"● DISABLED":"● OFFLINE";
        const settingsBtn=document.createElement("button");settingsBtn.type="button";settingsBtn.className="multi-preview-settings-button";settingsBtn.textContent="⚙ SETTINGS";settingsBtn.setAttribute("data-preview-settings",String(n));
        settingsBtn.onclick=(ev)=>{ev.stopPropagation();const panel=document.getElementById(`multiScreenSettings${n}`);if(panel){document.querySelectorAll("#multiScreenControl .multi-screen-settings-panel.open").forEach(p=>{if(p!==panel)p.classList.remove("open")});panel.classList.toggle("open");}};
        head.append(title,mode,status,settingsBtn);card.appendChild(head);
        // Each preview card owns its output settings so the controls are always available here.
        const settingsPanel=document.createElement("div");
        settingsPanel.className="multi-preview-card-settings";
        settingsPanel.id=`multiPreviewSettings${n}`;
        settingsPanel.dataset.portal="1";
        settingsPanel.innerHTML=`<div class="multi-preview-card-settings-dialog">
            <div class="multi-preview-card-settings-head"><div><span>SCREEN ${n}</span><strong>Output Settings</strong><small>Choose what this screen sends to its display.</small></div><button type="button" class="multi-preview-settings-close" aria-label="Close settings">✕</button></div>
            <div class="multi-preview-settings-grid">
              <label class="multi-preview-enable"><input type="checkbox" ${multiScreenEnabled[n]!==false?"checked":""} data-preview-enabled="${n}"><span><b>Use Screen ${n}</b><small>Enable this output</small></span></label>
              <label><span>Display Mode</span><select data-preview-mode="${n}"><option value="lyrics">Lyrics Only</option><option value="chords">Lyrics + Chords</option><option value="blank">Blank</option></select></label>
              <label><span>Background</span><select data-preview-bg="${n}"><option value="common">Common Background</option><option value="black">Black Background</option></select></label>
            </div>
            <div class="multi-preview-settings-actions"><button type="button" class="multi-preview-settings-secondary multi-preview-settings-close">CLOSE</button><button type="button" class="multi-preview-settings-primary" data-preview-open="${n}">OPEN OUTPUT</button></div>
        </div>`;
        const modeSelect=settingsPanel.querySelector(`[data-preview-mode="${n}"]`); if(modeSelect) modeSelect.value=multiScreenModes[n]||"lyrics";
        const bgSelect=settingsPanel.querySelector(`[data-preview-bg="${n}"]`); if(bgSelect) bgSelect.value=multiScreenBackgroundModes[n]||"common";
        settingsPanel.querySelectorAll(".multi-preview-settings-close").forEach(btn=>btn.addEventListener("click",()=>settingsPanel.classList.remove("open")));
        settingsPanel.addEventListener("click",e=>{if(e.target===settingsPanel)settingsPanel.classList.remove("open");});
        settingsBtn.onclick=(ev)=>{ev.stopPropagation();settingsPanel.classList.add("open");};
        settingsPanel.querySelector(`[data-preview-enabled="${n}"]`)?.addEventListener("change",e=>{multiScreenEnabled[n]=e.target.checked;try{localStorage.setItem("chordioMultiScreenEnabled",JSON.stringify(multiScreenEnabled));}catch(_){}renderMultiScreenPreviews();if(!multiScreenEnabled[n]){try{multiScreenWindows[n]?.close();}catch(_){}}multiScreenBroadcast({});});
        modeSelect?.addEventListener("change",e=>{multiScreenModes[n]=e.target.value;try{localStorage.setItem("chordioMultiScreenModes",JSON.stringify(multiScreenModes));}catch(_){}renderMultiScreenPreviews();multiScreenBroadcast({});});
        bgSelect?.addEventListener("change",e=>{multiScreenBackgroundModes[n]=e.target.value;try{localStorage.setItem("chordioMultiScreenBackgroundModes",JSON.stringify(multiScreenBackgroundModes));}catch(_){}renderMultiScreenPreviews();multiScreenBroadcast({});});
        settingsPanel.querySelector(`[data-preview-open="${n}"]`)?.addEventListener("click",()=>multiScreenOpenDisplay(n));
        document.body.appendChild(settingsPanel);

        const stage=document.createElement("div");stage.className="multi-screen-preview-stage";stage.title="Double-click to enlarge this screen";
        stage.ondblclick=(ev)=>{ev.preventDefault();ev.stopPropagation();multiScreenPreviewExpanded=(multiScreenPreviewExpanded===n?0:n);renderMultiScreenPreviews();};
        if(multiScreenEnabled[n]===false) stage.innerHTML='<span class="multi-preview-empty">Screen disabled</span>';
        else if(multiActivePageSlide&&(multiActivePageSlide.image||multiActivePageSlide.text)&&multiScreenModes[n]!=="blank"){
            stage.style.background="#000";
            if(multiActivePageSlide.image){
                const im=document.createElement("img");im.className="ms-slide-img";im.alt="";im.draggable=false;stage.appendChild(im);
                const cache=(window.__msSlideUrls=window.__msSlideUrls||new Map());const key=String(multiActivePageSlide.image);
                if(cache.has(key))im.src=cache.get(key);else chordioResolveBackgroundUrl(key).then(u=>{if(u){cache.set(key,u);im.src=u;}});
            }else{
                const t=document.createElement("div");t.className="multi-preview-bg-overlay";t.style.cssText="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;color:#fff;padding:8%;font-weight:700;font-size:clamp(8px,1.4vw,18px);white-space:pre-wrap";t.textContent=String(multiActivePageSlide.text||"");stage.appendChild(t);
            }
        }
        else if(!song||!selected) stage.innerHTML='<span class="multi-preview-empty">No song selected</span>';
        else if(multiScreenModes[n]==="blank") stage.innerHTML='<span class="multi-preview-empty">BLACK / BLANK</span>';
        else {
            const bg=multiScreenBackgroundModes[n]==="black"?{type:"none",url:""}:getMultiScreenActiveBackground(song);
            if(bg.type==="image"&&bg.url){void chordioResolveBackgroundForDisplay(bg).then(resolved=>{if(resolved.url){stage.style.setProperty("background-image",`linear-gradient(rgba(0,0,0,.32),rgba(0,0,0,.32)),url(${JSON.stringify(String(resolved.url))})`,"important");stage.style.setProperty("background-size","cover","important");stage.style.setProperty("background-position","center","important");}});}
            if(bg.type==="video"&&bg.url){void chordioResolveBackgroundForDisplay(bg).then(resolved=>{if(resolved.url&&stage.isConnected){const v=document.createElement("video");v.src=resolved.url;v.autoplay=true;v.muted=true;v.loop=true;v.playsInline=true;v.className="multi-preview-bg-video";stage.prepend(v);void v.play().catch(()=>{});}});}
            const overlay=document.createElement("div");overlay.className="multi-preview-bg-overlay";stage.appendChild(overlay);
            if(multiScreenModes[n]==="lyrics"){
                stage.classList.add("lyrics-preview");stage.style.textAlign=settings.align||"center";
                const l=document.createElement("div");l.className="preview-selected-lyrics";l.style.fontFamily=settings.fontFamily||"Arial";l.style.fontWeight=settings.bold?"800":"400";l.style.fontStyle=settings.italic?"italic":"normal";l.style.textDecoration=settings.underline?"underline":"none";l.style.color=settings.color||"#fff";l.style.letterSpacing=`${Number(settings.letterSpacing||0)}px`;
                getMultiLyricsForSection(selected,visible[multiScreenCurrentSection]?.item?.id).forEach(text=>{const x=document.createElement("div");x.textContent=String(text||"");l.appendChild(x);});stage.appendChild(l);
                requestAnimationFrame(()=>fitMultiLyricsPreviewToStage(stage,l,settings));
            }else{
                stage.classList.add("chords-preview");
                const entry=visible[multiScreenCurrentSection];
                if(entry){const sec=document.createElement("div");sec.className="preview-chords-section selected";const lab=document.createElement("b");lab.textContent=presentationSectionLabel(entry.section,multiScreenCurrentSection);sec.appendChild(lab);(entry.section.lines||[]).forEach(line=>{const row=document.createElement("div");row.className="preview-chord-row";const ch=document.createElement("span");ch.className="pc-chord";
                        // IMPORTANT: the Screen Output Preview must use the
                        // Service Key for this service occurrence, never the
                        // library/original key and never a stale transpose value.
                        // This is especially important after selecting/double-clicking
                        // the Selected Part preview, which re-renders this preview.
                        const previewOccurrence=multiScreenQueue()[Number.isInteger(multiScreenQueueIndex)?multiScreenQueueIndex:0]?.item||null;
                        const previewOriginalKey=String(song?.originalKey||previewOccurrence?.originalKey||previewOccurrence?.key||song?.key||"C");
                        const previewServiceKey=String(previewOccurrence?.serviceKey||previewOccurrence?.key||song?.serviceKey||song?.key||previewOriginalKey);
                        const previewSteps=serviceKeyTransposeSteps(previewOriginalKey,previewServiceKey);
                        const originalChordText=chordRowFromPositionsNoTranspose(line);
                        ch.textContent=transposeChord(originalChordText,previewSteps);
                        const ly=document.createElement("span");ly.textContent=String(line.lyrics||"");row.append(ch,ly);sec.appendChild(row);});stage.appendChild(sec);}
            }
        }
        card.appendChild(stage);grid.appendChild(card);
    });
}

function renderMultiScreenSectionButtons(){
    const box=document.getElementById("multiSectionButtons");if(!box)return;box.innerHTML="";
    const visible=multiScreenVisibleSections();
    visible.forEach((entry,i)=>{const sec=entry.section;const b=document.createElement("button");b.type="button";b.textContent=presentationSectionLabel(sec,i);if(i===multiScreenCurrentSection)b.classList.add("active");b.onclick=()=>multiScreenSelectSection(i,b.textContent);box.appendChild(b);});
    const status=document.getElementById("multiScreenCurrent");if(status)status.textContent=visible[multiScreenCurrentSection]?presentationSectionLabel(visible[multiScreenCurrentSection].section,multiScreenCurrentSection):"No section selected";
}
function multiScreenSelectSection(index,label=""){
    const visible=multiScreenVisibleSections();if(!visible.length)return;
    multiScreenCurrentSection=Math.max(0,Math.min(Number(index)||0,visible.length-1));
    customPresentationSectionIndex=multiScreenCurrentSection;
    selectCustomPresentationSection(multiScreenCurrentSection,true);updateCustomPresentationSectionButtons();
    renderMultiScreenSectionButtons();renderMultiPartLyricsPreview();syncMultiLyricsEditor();renderMultiScreenPreviews();
    multiScreenBroadcast({sectionIndex:multiScreenCurrentSection});
}
function initMultiScreenPartKeyboard(){
    if(window.__chordioMultiPartKeyboardBound)return;
    window.__chordioMultiPartKeyboardBound=true;
    document.addEventListener("keydown",e=>{
        const panel=document.getElementById("multiScreenControl");
        if(!panel?.classList.contains("show"))return;
        if(e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement||e.target instanceof HTMLSelectElement)return;
        if(e.key!=="ArrowDown"&&e.key!=="ArrowUp")return;
        const visible=multiScreenVisibleSections();if(!visible.length)return;
        e.preventDefault();
        const delta=e.key==="ArrowDown"?1:-1;
        const next=Math.max(0,Math.min(visible.length-1,multiScreenCurrentSection+delta));
        if(next!==multiScreenCurrentSection)multiScreenSelectSection(next,presentationSectionLabel(visible[next].section,next));
        const chosen=document.querySelector(`#multiPartLyricsPreview .multi-part-preview-section[data-section-id="${CSS.escape(String(visible[next].item.id))}"]`);
        chosen?.focus({preventScroll:false});
    });
}
function renderMultiStructureList(){
    const box=document.getElementById("multiStructureList");if(!box)return;box.innerHTML="";
    const layout=getPresentationLayout();const sections=normalizeSections(song?.sections||[]);
    layout.forEach((item,pos)=>{
        const row=document.createElement("div");row.className="multi-structure-row"+(item.visible===false?" hidden":"");
        const p=document.createElement("span");p.className="pos";p.textContent=String(pos+1);
        const name=document.createElement("span");name.className="name";name.textContent=presentationSectionLabel(sections[item.id],item.id);
        const up=document.createElement("button");up.textContent="↑";up.disabled=pos===0;up.title="Move up";up.onclick=()=>{const n=getPresentationLayout();[n[pos-1],n[pos]]=[n[pos],n[pos-1]];void savePresentationLayout(n).then(()=>{multiScreenCurrentSection=0;renderMultiScreenControl();});};
        const down=document.createElement("button");down.textContent="↓";down.disabled=pos===layout.length-1;down.title="Move down";down.onclick=()=>{const n=getPresentationLayout();[n[pos],n[pos+1]]=[n[pos+1],n[pos]];void savePresentationLayout(n).then(()=>{multiScreenCurrentSection=0;renderMultiScreenControl();});};
        const hide=document.createElement("button");hide.className="hide-btn";hide.textContent=item.visible===false?"Show":"Hide";hide.onclick=()=>{const n=getPresentationLayout();n[pos].visible=n[pos].visible===false;void savePresentationLayout(n).then(()=>{multiScreenCurrentSection=0;renderMultiScreenControl();});};
        row.append(p,name,up,down,hide);box.appendChild(row);
    });
}
function renderMultiBackgroundControls(){
    initCmgBackgroundLibrary();
    const type=document.getElementById("multiBackgroundType"),url=document.getElementById("multiBackgroundUrl"),file=document.getElementById("multiBackgroundFile");
    const common=multiScreenBackground||{type:"none",url:""}, songBg=getMultiScreenSongBackground(song), bg=songBg||common;
    const scopeSelect=document.getElementById("multiBackgroundScopeSelect");
    const scopeValue=scopeSelect?.value||"all";
    const displayBg=scopeValue==="song"?(songBg||{type:"none",url:""}):common;
    if(type)type.value=displayBg.type||"none";
    if(url)url.value=displayBg.url||"";
    if(file)file.value="";
    const scope=document.getElementById("multiBackgroundScope");if(scope)scope.textContent=(scopeSelect?.value||"all")==="song"?(songBg?"CUSTOM BACKGROUND — THIS SONG":"NO SONG OVERRIDE — USING COMMON"):(songBg?"COMMON BACKGROUND + SONG OVERRIDES":"COMMON BACKGROUND — ALL SCREENS");
    const name=document.getElementById("multiBackgroundSongName");if(name)name.textContent=song?.title?`Current song: ${song.title}`:"No song selected";
}
async function saveMultiScreenBackground(){
    try{localStorage.setItem("chordioMultiScreenBackground",JSON.stringify(multiScreenBackground));}catch(_){}
    const serviceId=localStorage.getItem("currentServiceId");
    if(serviceId&&service&&auth.currentUser){
        try{
            service={...service,multiScreenBackground:{...multiScreenBackground}};
            localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));
            await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{multiScreenBackground:{...multiScreenBackground},updatedAt:serverTimestamp()},{merge:true});
        }catch(error){console.warn("Unable to save Service Planner background:",error);return false;}
    }
    multiScreenBroadcast({background:{...multiScreenBackground},songBackground:getMultiScreenSongBackground(song)});
    return true;
}
async function setMultiScreenBackground(type,url,forSong=false){
    const bg={type:type||"none",url:url||""};
    if(forSong&&song){
        multiScreenSongBackgrounds[multiScreenSongBackgroundKey(song)]=bg;
        try{localStorage.setItem("chordioMultiScreenSongBackgrounds",JSON.stringify(multiScreenSongBackgrounds));}catch(_){}
        const serviceId=localStorage.getItem("currentServiceId");
        if(serviceId&&service&&auth.currentUser){try{const all={...(service.multiScreenSongBackgrounds||{}),[multiScreenSongBackgroundKey(song)]:bg};service={...service,multiScreenSongBackgrounds:all};localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));await setDoc(doc(db,"users",auth.currentUser.uid,"services",String(serviceId)),{multiScreenSongBackgrounds:all,updatedAt:serverTimestamp()},{merge:true});}catch(error){console.warn("Unable to save song background:",error);}}
    }else{
        multiScreenBackground=bg;
        await saveMultiScreenBackground();
    }
    renderMultiBackgroundControls();renderMultiScreenPreviews();multiScreenBroadcast({background:{...multiScreenBackground},songBackground:getMultiScreenSongBackground(song)});
}
function clearMultiScreenSongBackground(){if(!song)return;delete multiScreenSongBackgrounds[multiScreenSongBackgroundKey(song)];try{localStorage.setItem("chordioMultiScreenSongBackgrounds",JSON.stringify(multiScreenSongBackgrounds));}catch(_){}renderMultiBackgroundControls();renderMultiScreenPreviews();multiScreenBroadcast({songBackground:null});}

function multiScreenOpenDisplay(displayNumber){
    if(!song)return;const n=Number(displayNumber);if(multiScreenEnabled[n]===false)return;const mode=multiScreenModes[n]||"lyrics";
    const fresh={...multiScreenMessage(),display:String(n)};try{localStorage.setItem(`chordioMultiScreenOutputState:${n}`,JSON.stringify(fresh));localStorage.setItem("chordioMultiScreenState",JSON.stringify(fresh));}catch(_){}
    const url=new URL(location.href);url.pathname=url.pathname.replace(/[^/]+$/, "multi-screen-output.html");url.search="";url.searchParams.set("display",String(n));url.searchParams.set("id",String(song.id||""));url.searchParams.set("mode",mode);url.searchParams.set("ts",String(Date.now()));
    const features="popup=yes,resizable=yes,scrollbars=no,fullscreen=yes,width=1920,height=1080";let w=multiScreenWindows[n];if(!w||w.closed)w=window.open(url.href,`CHORDIO_SCREEN_${n}`,features);else{try{w.location.replace(url.href);w.focus();}catch(_){}}multiScreenWindows[n]=w;
    const send=()=>{try{w?.postMessage({...multiScreenMessage(),display:String(n)},"*");}catch(_){} };send();setTimeout(send,200);setTimeout(send,500);setTimeout(send,1000);setTimeout(send,1800);
}
function updateMultiScreenLiveStatus(){
    [1,2,3,4].forEach(n=>{
        const el=document.getElementById(`multiScreenLiveStatus${n}`);
        if(!el) return;
        let heartbeat=0;
        try{heartbeat=Number(JSON.parse(localStorage.getItem(`chordioMultiScreenOutputHeartbeat:${n}`)||"0")?.at||0);}catch(_){heartbeat=0;}
        const age=Date.now()-heartbeat;
        const enabled=multiScreenEnabled[n]!==false;
        el.classList.remove("online","stale");
        if(!enabled){el.textContent="● DISABLED";return;}
        if(age<4500){el.textContent="● LIVE";el.classList.add("online");}
        else if(age<15000){el.textContent="● STALE";el.classList.add("stale");}
        else el.textContent="● OFFLINE";
    });
}

function multiScreenOpenAll(){
    // Opens every screen that is ticked "Use". All windows are opened synchronously inside the click
    // so the browser treats them as one user action; blocked pop-ups are reported instead of failing silently.
    const targets=[1,2,3,4].filter(n=>multiScreenEnabled[n]!==false);
    if(!targets.length){setMultiSlideStatus("No screen is set to Use. Tick Use in Settings first.");return;}
    if(!song){setMultiSlideStatus("Select a song first, then open the screens.");return;}
    targets.forEach(n=>{try{multiScreenOpenDisplay(n);}catch(error){console.warn("Unable to open screen",n,error);}});
    const blocked=targets.filter(n=>!multiScreenWindows[n]);
    setMultiSlideStatus(blocked.length?`Allow pop-ups for this site to open Screen ${blocked.join(", ")} (browser blocked it), then press Open screens again.`:`Opened ${targets.length} screen${targets.length>1?"s":""}.`);
}
function clearMultiScreenServiceSession(){
    // Closing Multi-Screen ends the currently selected Service Planner session.
    // This prevents the planner from being restored as ACTIVE when the user
    // returns to Home or opens the app again.
    try{
        multiScreenBroadcast({type:"chordio-multiscreen-stop",stoppedAt:Date.now()});
    }catch(_){}
    [
        "currentService",
        "currentServiceId",
        "currentServiceName",
        "currentServiceSnapshot",
        "currentSongIndex",
        "resumePresentation",
        "presentationMode",
        "startMultiScreenOnLoad"
    ].forEach(key=>{try{localStorage.removeItem(key);}catch(_){} });
}

function multiScreenCloseAll(){
    clearMultiScreenServiceSession();
    Object.values(multiScreenWindows).forEach(w=>{try{if(w&&!w.closed)w.close();}catch(_){}});
    multiScreenWindows={};
}
function multiScreenBlackAll(){multiScreenBroadcast({black:true,logo:false});}
function multiScreenLogoAll(){multiScreenBroadcast({logo:true,black:false});}
function fitMultiLyricsToScreen(output, section, settings){
    if(!output||!section)return;
    const width=Math.max(320,output.clientWidth||window.innerWidth||1280);
    const height=Math.max(240,output.clientHeight||window.innerHeight||720);
    const spacing=Math.max(.75,Math.min(1.9,Number(settings?.spacing)||1.15));
    const vertical=Math.max(0,Math.min(100,Number(settings?.vertical??50)));
    const align=settings?.align||"center";
    const requested=Math.max(14,Math.min(180,Number(settings?.fontPx)||100));
    const lines=[...section.querySelectorAll('.multi-output-lyric-only-line')];
    if(!lines.length)return;

    // Lyrics Only is an independent full-screen layout.  Do not use the
    // custom line-break/spacing editor for sizing; only the saved Lyrics
    // Display Settings are used here.
    section.style.width="100%";
    section.style.height="100%";
    section.style.minHeight="100%";
    section.style.margin="0";
    section.style.boxSizing="border-box";
    section.style.display="flex";
    section.style.flexDirection="column";
    section.style.alignItems=align==="left"?"flex-start":align==="right"?"flex-end":"center";
    section.style.justifyContent="flex-start";
    section.style.padding="0 5vw";
    section.style.overflow="hidden";
    output.style.width="100%";
    output.style.height="100%";
    output.style.minHeight="100%";
    output.style.boxSizing="border-box";
    output.style.overflow="hidden";
    output.style.textAlign=align;

    const applySize=size=>lines.forEach(line=>{
        line.style.fontSize=`${size}px`;
        line.style.lineHeight=String(spacing);
        line.style.width="100%";
        line.style.boxSizing="border-box";
        line.style.whiteSpace="pre-wrap";
        line.style.overflowWrap="anywhere";
        line.style.wordBreak="break-word";
        line.style.textAlign=align;
        line.style.margin="0";
        line.style.padding="0";
    });
    const contentHeight=()=>lines.reduce((sum,line)=>sum+line.getBoundingClientRect().height,0);
    const contentWidth=()=>Math.max(0,...lines.map(line=>line.scrollWidth||line.getBoundingClientRect().width));
    const fits=size=>{
        applySize(size);
        return contentHeight()<=height*.90 && contentWidth()<=width*.92;
    };

    // Find the largest size at or below the user's requested PX value that
    // fits the actual output window. This makes the Font Size control affect
    // the physical Screen Output while still auto-fitting smaller screens.
    let low=14, high=requested, best=14;
    if(fits(high)) best=high;
    else {
        for(let i=0;i<16&&low<=high;i++){
            const mid=Math.floor((low+high)/2);
            if(fits(mid)){best=mid;low=mid+1;}else high=mid-1;
        }
    }
    applySize(best);

    const used=contentHeight();
    const free=Math.max(0,height-used);
    const topSpace=Math.round(free*(vertical/100));
    section.style.paddingTop=`${topSpace}px`;
    section.style.paddingBottom=`${Math.max(0,free-topSpace)}px`;
    section.dataset.fittedFontSize=String(best);
}

function fitMultiPageSlideText(output,body,settings){
    if(!output||!body)return;
    const requested=Math.max(12,Math.min(240,Number(settings?.fontPx)||100));
    const min=18;let size=requested;
    body.style.fontSize=`${size}px`;body.style.lineHeight=String(Math.max(.85,Math.min(1.8,Number(settings?.spacing)||1.15)));
    body.style.maxHeight="86vh";body.style.overflow="hidden";body.style.width="92vw";body.style.boxSizing="border-box";
    const fits=()=>body.scrollHeight<=body.clientHeight+2&&body.scrollWidth<=body.clientWidth+2;
    for(let i=0;i<18&&!fits()&&size>min;i++){size=Math.max(min,Math.floor(size*0.88));body.style.fontSize=`${size}px`;}
}
function renderMultiScreenOutput(message){
    const root=document.getElementById("multiScreenOutput");if(!root)return;const output=document.getElementById("multiOutputLyrics");if(!output)return;
    const data=message?.song||song;if(!data)return;const display=String(multiScreenDisplayId);const mode=message?.modes?.[display]||new URLSearchParams(location.search).get("mode")||"lyrics";const enabled=message?.enabled?.[display]!==false;
    root.classList.add("active");root.classList.remove("multi-page-slide-active");document.body.classList.add("multi-output-active");
    const bgMode=message?.backgroundModes?.[display]||multiScreenBackgroundModes[display]||"common";
    let bg=(bgMode==="black"||message?.black)?{type:"none",url:""}:(message?.songBackground||message?.background||{type:"none",url:""});
    if(message?.activePageSlide && bgMode!=="black"){bg=message?.serviceSlidesBackground||getMultiServiceSlidesBackground()||bg;}
    // Fullscreen/output reload fallback: recover the song-specific background directly from localStorage.
    if(bgMode!=="black" && (!bg.url || bg.type==="none")){try{const saved=JSON.parse(localStorage.getItem("chordioMultiScreenSongBackgrounds")||"{}");const key=String(data?.id||data?.title||"song");if(saved?.[key]?.url)bg=saved[key];}catch(_){} }
    const bgEl=document.getElementById("multiOutputBackground");
    const lyricsOnly=mode==="lyrics";
    root.classList.toggle("multi-output-lyrics-only",lyricsOnly);root.classList.toggle("multi-output-chords",mode==="chords");
    if(bgEl){
        bgEl.style.display="block";
        bgEl.style.backgroundImage="none";
        bgEl.style.backgroundSize="cover";bgEl.style.backgroundPosition="center";bgEl.style.backgroundRepeat="no-repeat";
        let video=bgEl.querySelector("video");
        if(bg.type==="video"&&bg.url){
            void chordioResolveBackgroundForDisplay(bg).then(resolved=>{if(!resolved.url)return;if(!video){video=document.createElement("video");video.autoplay=true;video.muted=true;video.loop=true;video.playsInline=true;video.setAttribute("aria-hidden","true");bgEl.appendChild(video);}video.src=resolved.url;video.style.cssText="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0;";void video.play().catch(()=>{});});
        }else if(bg.type==="image"&&bg.url){void chordioResolveBackgroundForDisplay(bg).then(resolved=>{if(resolved.url)bgEl.style.backgroundImage=`url(${JSON.stringify(String(resolved.url))})`;});if(video)video.remove();}
        else if(video){video.remove();}
    }
    document.getElementById("multiOutputTitle").textContent=data.title||"CHORDIO";document.getElementById("multiOutputArtist").textContent=data.artist||"";
    const key=data.serviceKey||data.key||data.originalKey||"";document.getElementById("multiOutputKey").textContent=key?`Key: ${key}`:"";document.getElementById("multiOutputMode").textContent=enabled?multiScreenModeLabel(mode):"Hidden";
    const passing=document.getElementById("multiOutputPassing");if(passing){const items=customPassingChordsForSong(data);passing.innerHTML=`<div class="multi-output-passing-items">${items.map((x,i)=>`${i?'<span class="multi-output-passing-sep">|</span>':''}<span class="multi-output-passing-item"><span class="multi-output-passing-label">${esc(x[0])}:</span><span class="multi-output-passing-value">${esc(x[1])}</span></span>`).join("")}</div>`;}
    const note=document.getElementById("multiOutputNoteText");if(note)note.textContent=message?.serviceSongs?.[Number(message?.serviceIndex)]?.presentationNote||"";
    const next=message?.serviceSongs?.[Number(message?.serviceIndex)+1];document.getElementById("multiOutputNextTitle").textContent=next?.title||"END OF SERVICE";document.getElementById("multiOutputNextKey").textContent=next?`Service Key: ${next.serviceKey||next.key||next.originalKey||"—"}`:"";
    const pageSlide=message?.activePageSlide||null;
    if(pageSlide && enabled){
        if(pageSlide.image){
            root.classList.add("multi-page-slide-active");output.className="multi-output-page-slide ms-image-slide";output.innerHTML="";
            const im=document.createElement("img");im.className="ms-slide-img";im.alt=pageSlide.title||"";im.draggable=false;output.appendChild(im);
            const cache=(window.__msSlideUrls=window.__msSlideUrls||new Map());const key=String(pageSlide.image);
            if(cache.has(key))im.src=cache.get(key);else chordioResolveBackgroundUrl(key).then(u=>{if(u){cache.set(key,u);im.src=u;}});
            document.getElementById("multiOutputSection").textContent="PRESENTATION";return;
        }
        root.classList.add("multi-page-slide-active");output.className="multi-output-page-slide";output.innerHTML="";const slide=document.createElement("div");slide.className="multi-page-slide-output-card";const st=document.createElement("div");st.className="multi-page-slide-output-title";st.textContent=pageSlide.title||"";const body=document.createElement("div");body.className="multi-page-slide-output-text";body.textContent=String(pageSlide.text||"");const typ=message?.lyricsSettings||getMultiLyricsSettings();body.style.fontFamily=typ.fontFamily||"Arial";body.style.fontWeight=typ.bold?"800":"400";body.style.fontStyle=typ.italic?"italic":"normal";body.style.textDecoration=typ.underline?"underline":"none";body.style.color=typ.color||"#FFFFFF";body.style.letterSpacing=`${Number(typ.letterSpacing||0)}px`;slide.append(st,body);output.appendChild(slide);fitMultiPageSlideText(output,body,typ);document.getElementById("multiOutputSection").textContent="PAGE SLIDE";return;}
    if(message?.black||message?.logo||!enabled||mode==="blank"){output.innerHTML="";return;}
    const source=normalizeSections(data.sections||[]),layout=message?.layout||getPresentationLayout();const visible=layout.map(item=>({item,section:source[Number(item.id)]})).filter(x=>x.section&&x.item.visible!==false);const idx=Math.max(0,Math.min(Number(message?.sectionIndex??0),Math.max(0,visible.length-1)));const settings={spacing:1.15,vertical:50,font:100,align:"center",...(message?.lyricsSettings||{})};const outputLyricsOverrides=message?.lyricsOverrides||{};
    output.innerHTML="";
    if(mode==="lyrics"){
        const entry=visible[idx]||visible[0];
        if(!entry){output.innerHTML='<div class="multi-output-empty-state">No lyrics available for this song.</div>';return;}
        const sec=entry.section;
        output.className="multi-output-lyrics-stage";output.style.textAlign=settings.align||"center";output.style.paddingTop="0";
        const el=document.createElement("section");el.className="multi-output-section current lyrics-only-section";
        const lyricLines=Array.isArray(outputLyricsOverrides[String(entry.item.id)])?outputLyricsOverrides[String(entry.item.id)]:((sec.lines||[]).map(line=>String(line?.lyrics||"")));
        lyricLines.forEach(text=>{const ly=document.createElement("div");ly.className="multi-output-lyric-only-line";ly.textContent=String(text||"");ly.style.fontFamily=settings.fontFamily||"Arial";ly.style.fontWeight=settings.bold?"800":"400";ly.style.fontStyle=settings.italic?"italic":"normal";ly.style.textDecoration=settings.underline?"underline":"none";ly.style.color=settings.color||"#FFFFFF";ly.style.letterSpacing=`${Number(settings.letterSpacing||0)}px`;el.appendChild(ly);});
        output.appendChild(el);fitMultiLyricsToScreen(output,el,settings);document.getElementById("multiOutputSection").textContent="";
    }else{
        // Lyrics + Chords MUST be the same content/structure as PRESENTATION.
        // Deliberately ignore the Multi-Screen Custom Lyrics Line Breaks/Spacing
        // editor and its lyricsOverrides here. Those controls belong only to
        // Lyrics Only. Presentation uses the saved presentation layout and its
        // normal line-wrapping, so Screen Output follows that same source.
        // Screen Output Preview must render the SAME transposed chords as the
        // service occurrence.  The serviceKey is authoritative; do not trust
        // a stale `transpose` value (older saved service entries can still
        // contain transpose: 0 even when serviceKey was changed).
        const previewOriginalKey = String(data?.originalKey || data?.baseKey || data?.key || "C");
        const previewServiceKey = String(data?.serviceKey || data?.key || previewOriginalKey);
        const previewTransposeSteps = serviceKeyTransposeSteps(previewOriginalKey, previewServiceKey);
        const presentationSections=wrappedSectionsForDisplay(
            applyPresentationLayout(data.sections||[]),
            output,
            32
        );
        const presentationVisible=presentationSections.map((section,sectionIndex)=>({
            item:{id:sectionIndex},
            section
        }));
        const presentationIdx=Math.max(0,Math.min(Number(message?.sectionIndex??0),Math.max(0,presentationVisible.length-1)));
        if(!presentationVisible.length){output.innerHTML='<div class="multi-output-empty-state">No lyrics or chords available for this song.</div>';return;}
        output.className="multi-output-chords-stage";output.style.textAlign="left";output.style.paddingTop="0";
        presentationVisible.forEach((entry,sectionIndex)=>{
            const sec=entry.section;
            const sectionEl=document.createElement("section");
            sectionEl.className="custom-presentation-section"+(sectionIndex===presentationIdx?" current-part":"");
            sectionEl.dataset.sectionIndex=String(sectionIndex);
            sectionEl.id=`multiOutputPresentationSection-${sectionIndex}`;
            const title=document.createElement("div");
            title.className="custom-presentation-section-title";
            title.textContent=presentationSectionLabel(sec,sectionIndex);
            sectionEl.appendChild(title);
            (sec.lines||[]).forEach(line=>{
                const pair=document.createElement("div");pair.className="custom-presentation-line";
                const originalChordText = chordRowFromPositionsNoTranspose(line);
                const chordText = transposeChord(originalChordText, previewTransposeSteps);
                if(chordText){
                    const ch=document.createElement("div");
                    ch.className="custom-presentation-chord";
                    ch.textContent=chordText;
                    pair.appendChild(ch);
                }
                const ly=document.createElement("div");
                ly.className="custom-presentation-lyric";
                ly.textContent=String(line.lyrics||"");
                pair.appendChild(ly);
                sectionEl.appendChild(pair);
            });
            output.appendChild(sectionEl);
        });
        const selectedSection=output.querySelector(`#multiOutputPresentationSection-${presentationIdx}`)||output.firstElementChild;
        document.getElementById("multiOutputSection").textContent=presentationSectionLabel(presentationVisible[presentationIdx]?.section||presentationVisible[0].section,presentationIdx);
        requestAnimationFrame(()=>{
            if(selectedSection)selectedSection.scrollIntoView({block:"start",behavior:"auto"});
        });
    }
}
function customPassingChordsForSong(data){
    const key=String(data?.serviceKey||data?.key||data?.originalKey||"C");
    const normalize=v=>String(v||"C").trim().replace(/\s*(major|minor|maj|m)\s*$/i,"").replace(/[♯]/g,"#").replace(/[♭]/g,"b");
    const sharp=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];const flat=["C","Db","D","Eb","E","F","Gb","G","Ab","A","Bb","B"];
    const root=(normalize(key).match(/^[A-G](?:#|b)?/i)||["C"])[0];const mapped={Db:"C#",Eb:"D#",Gb:"F#",Ab:"G#",Bb:"A#"};const idx=Math.max(0,sharp.indexOf(mapped[root]||root));const trans=n=>((sharp[(idx+n+120)%12]));
    const out=[["RETURN TO VERSE 1",trans(7)],["LAST 3",trans(9)+"m"]];if(String(data?.category||data?.genre||"").trim().toLowerCase()==="worship"){const p5=trans(5);out.push(["OUTRO",`${p5} → ${p5}m → ${normalize(key)}`],["SINGING IN THE SPIRIT",`${normalize(key)} → ${p5}`]);}return out;
}
window.addEventListener("resize",()=>{if(multiScreenIsOutput){try{if(multiScreenLastOutputState)renderMultiScreenOutput(multiScreenLastOutputState);else{const cached=JSON.parse(localStorage.getItem("chordioMultiScreenState")||"null");if(cached)renderMultiScreenOutput(cached);}}catch(_){}}});

function multiScreenReadCachedState(display){
    const keys=[];
    if(display)keys.push(`chordioMultiScreenOutputState:${display}`);
    keys.push("chordioMultiScreenState");
    for(const key of keys){
        try{const state=JSON.parse(localStorage.getItem(key)||"null");if(state?.song?.sections?.length || state?.song?.title)return state;}catch(_){}
    }
    return null;
}
function multiScreenNormalizeIncomingState(state){
    if(!state)return null;
    const out={...state};
    if(out.song){out.song={...out.song,sections:normalizeSections(out.song.sections||[])};}
    out.modes={...multiScreenModes,...(out.modes||{})};
    out.enabled={...multiScreenEnabled,...(out.enabled||{})};
    out.backgroundModes={...multiScreenBackgroundModes,...(out.backgroundModes||{})};
    out.lyricsSettings={...getMultiLyricsSettings(),...(out.lyricsSettings||{})};
    out.lyricsOverrides=out.lyricsOverrides||{};
    return out;
}
function multiScreenEnsureOutputContent(state){
    const normalized=multiScreenNormalizeIncomingState(state);
    if(normalized?.song?.sections?.length)return normalized;
    const cached=multiScreenReadCachedState(multiScreenDisplayId);
    return multiScreenNormalizeIncomingState(cached);
}

function loadOutputSongFallback(id){
    if(!id)return false;
    const wanted=String(id);
    // 1) Service snapshot is available to the popup on the same origin even
    // when the popup has not completed Firebase Auth yet.
    try{
        const snap=JSON.parse(localStorage.getItem("currentServiceSnapshot")||"null");
        const match=Array.isArray(snap?.songs)?snap.songs.find(x=>String(x?.id||"")===wanted):null;
        if(match&&Array.isArray(match.sections)&&match.sections.length){
            song=applyServiceKeyToSong({...match,sections:normalizeSections(match.sections)});
            transposeSteps=Number(song.transpose||0);
            return true;
        }
    }catch(_){}
    // 2) Locally saved custom songs / previously cached Firebase songs.
    if(loadFromLocalCustomSong(wanted)||loadCachedFirebaseSong(wanted)){
        transposeSteps=Number(song?.transpose||0);
        return true;
    }
    return false;
}

/* ===== Multi-Screen: keep the previews alive and let the user change Service Planner ===== */
function multiScreenIsOpen(){return !multiScreenIsOutput&&!!document.getElementById("multiScreenControl")?.classList.contains("show");}
function multiScreenClampSection(){
    try{
        const n=multiScreenVisibleSections().length;
        if(n&&(!Number.isInteger(multiScreenCurrentSection)||multiScreenCurrentSection<0||multiScreenCurrentSection>=n))multiScreenCurrentSection=Math.max(0,Math.min(Number(multiScreenCurrentSection)||0,n-1));
    }catch(_){}
}
// Re-draw the whole Multi-Screen control and tell every output window. Coalesced, safe to call often.
let multiScreenResyncTimer=null;
function multiScreenResync(){
    if(multiScreenIsOutput)return;
    clearTimeout(multiScreenResyncTimer);
    multiScreenResyncTimer=setTimeout(()=>{
        if(!multiScreenIsOpen())return;
        try{multiScreenClampSection();renderMultiScreenControl();multiScreenBroadcast({resync:true,sectionIndex:multiScreenCurrentSection});}
        catch(error){console.warn("Multi-Screen resync failed:",error);}
    },40);
}
function multiScreenPreviewsHealthy(){
    if(!song)return true;
    let hasParts=false;try{hasParts=multiScreenVisibleSections().length>0;}catch(_){}
    if(!hasParts)return true;
    const cards=document.querySelectorAll("#multiScreenPreviews .multi-screen-preview-card");
    const enabled=[1,2,3,4].filter(n=>multiScreenEnabled[n]!==false).length;
    if(enabled&&cards.length!==enabled)return false;
    return ![...document.querySelectorAll("#multiScreenPreviews .multi-screen-preview-stage")].some(st=>/No song selected/i.test(st.textContent||""));
}
// When the browser tab/page comes back (or the planner was edited elsewhere), the page can be showing an old
// copy of the planner. Re-read it from Firestore and keep the same song/part selected when possible.
let multiScreenReloading=false,multiScreenLastReload=0;
async function multiScreenReloadServiceFromCloud(force){
    if(multiScreenIsOutput||!service?.id||!auth.currentUser||multiScreenReloading)return false;
    if(!force&&Date.now()-multiScreenLastReload<2500)return false;
    multiScreenReloading=true;multiScreenLastReload=Date.now();
    const old=service,sid=String(service.id);
    try{
        const snap=await getDoc(doc(db,"users",auth.currentUser.uid,"services",sid));
        if(!snap.exists()||String(service?.id||"")!==sid)return false;
        service={id:snap.id,...snap.data()};ensureServiceSongInstanceIds();
        const fresh=service;service=old;
        const sig=x=>JSON.stringify([x?.name,x?.date,x?.songs,x?.multiScreenQueue,x?.multiScreenPresentations]);
        if(sig(fresh)===sig(old))return false;
        const prevInstance=old.songs?.[index]?._chordioInstanceId,prevId=String(song?.id||""),prevSection=multiScreenCurrentSection;
        service=fresh;
        try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));localStorage.setItem("currentServiceName",String(service.name||"Service Planner"));}catch(_){}
        loadServiceScopedMultiBackground();
        let next=prevInstance?service.songs.findIndex(x=>x?._chordioInstanceId===prevInstance):-1;
        if(next<0)next=service.songs.findIndex(x=>String(x?.id||"")===prevId);
        if(next<0)next=Math.max(0,Math.min(index,service.songs.length-1));
        if(service.songs.length){await loadServiceIndex(next);multiScreenCurrentSection=prevSection;}
        else{song=null;index=0;}
        multiScreenQueueIndex=Math.max(0,Math.min(multiScreenQueueIndexForSong(song?.id,index),Math.max(0,multiScreenQueue().length-1)));
        multiScreenClampSection();
        multiScreenResync();
        return true;
    }catch(error){console.warn("Unable to refresh the Service Planner:",error);service=old;return false;}
    finally{multiScreenReloading=false;}
}
// Closing Multi-Screen removes the saved planner session; if this page is shown again (back/forward cache,
// another tab) put it back so reload, previews and the output screens keep working.
function multiScreenRestoreSessionKeys(){
    if(multiScreenIsOutput||!service?.id||!multiScreenIsOpen())return;
    const set=(k,v)=>{try{localStorage.setItem(k,v);}catch(_){}};
    let cur="";try{cur=String(localStorage.getItem("currentServiceId")||"");}catch(_){}
    if(cur!==String(service.id)){
        set("currentServiceId",String(service.id));set("currentServiceName",String(service.name||"Service Planner"));
        set("currentServiceSnapshot",JSON.stringify(service));set("currentSongIndex",String(index));
        set("resumePresentation","true");set("presentationMode","service");
    }
    set("chordioMultiScreenControlOpen","true");
}
function initMultiScreenResilience(){
    if(window.__chordioMsResilience||multiScreenIsOutput)return;
    window.__chordioMsResilience=true;
    const wake=async(force)=>{
        if(document.visibilityState==="hidden"||!multiScreenIsOpen())return;
        multiScreenRestoreSessionKeys();
        const changed=await multiScreenReloadServiceFromCloud(force);
        if(!changed){if(!multiScreenPreviewsHealthy())multiScreenResync();else multiScreenBroadcast({resync:true,sectionIndex:multiScreenCurrentSection});}
    };
    window.addEventListener("pageshow",e=>{void wake(!!e.persisted);if(e.persisted)multiScreenResync();});
    document.addEventListener("visibilitychange",()=>{void wake(false);});
    window.addEventListener("focus",()=>{void wake(false);});
    window.addEventListener("online",()=>{void wake(true);});
    let storageTimer=null;
    window.addEventListener("storage",e=>{
        if(!["currentServiceSnapshot","worshipHubServiceKeyUpdate","worshipHubServiceNoteUpdate"].includes(e.key))return;
        clearTimeout(storageTimer);storageTimer=setTimeout(()=>{if(multiScreenIsOpen())void multiScreenReloadServiceFromCloud(true);},400);
    });
    // Watchdog: if a preview card is missing or stuck on "No song selected" while a song is loaded, repair it.
    setInterval(()=>{
        if(!multiScreenIsOpen()||document.visibilityState==="hidden")return;
        if(multiScreenPreviewsHealthy())return;
        try{multiScreenClampSection();renderMultiScreenPreviews();multiScreenBroadcast({resync:true,sectionIndex:multiScreenCurrentSection});}catch(error){console.warn("Preview repair failed:",error);}
    },2500);
}

// ---- Change the selected Service Planner without leaving Multi-Screen ----
async function multiScreenFetchServices(){
    if(!auth.currentUser)return [];
    const snap=await getDocs(collection(db,"users",auth.currentUser.uid,"services"));
    const list=[];snap.forEach(d=>list.push({id:d.id,...d.data()}));
    // latest date first, undated last
    return list.sort((a,b)=>{const ad=String(a?.date||""),bd=String(b?.date||"");if(ad&&!bd)return -1;if(!ad&&bd)return 1;return bd.localeCompare(ad)||String(a?.name||"").localeCompare(String(b?.name||""),undefined,{sensitivity:"base",numeric:true});});
}
function multiCloseServiceSwitcher(){document.getElementById("multiServiceSwitcher")?.remove();}
async function openMultiServiceSwitcher(){
    multiCloseServiceSwitcher();
    const modal=document.createElement("div");modal.id="multiServiceSwitcher";modal.className="ms-svc-modal";
    modal.innerHTML=`<div class="ms-svc-backdrop" data-close="1"></div><section class="ms-svc-dialog" role="dialog" aria-modal="true" aria-label="Change Service Planner"><header><div><span>MULTI-SCREEN</span><strong>Change Service Planner</strong></div><button type="button" class="ms-svc-x" data-close="1" aria-label="Close">✕</button></header><p class="ms-svc-note">Your screens stay connected and switch to the planner you pick.</p><div class="ms-svc-list" id="multiServiceSwitcherList"><div class="ms-svc-empty">Loading…</div></div></section>`;
    modal.addEventListener("click",e=>{if(e.target.closest("[data-close]"))multiCloseServiceSwitcher();});
    document.body.appendChild(modal);
    const box=modal.querySelector("#multiServiceSwitcherList");
    try{
        const list=await multiScreenFetchServices();
        if(!list.length){box.innerHTML='<div class="ms-svc-empty">No Service Planners found.</div>';return;}
        box.innerHTML="";
        list.forEach(item=>{
            const count=Array.isArray(item.songs)?item.songs.length:0;
            const b=document.createElement("button");b.type="button";b.className="ms-svc-item"+(String(item.id)===String(service?.id)?" current":"");
            b.innerHTML=`<span><strong>${esc(item.name||"Unnamed Service")}</strong><small>${esc(item.date||"Date not set")} · ${count} ${count===1?"song":"songs"}</small></span><em>${String(item.id)===String(service?.id)?"CURRENT":"OPEN"}</em>`;
            b.onclick=async()=>{b.disabled=true;const ok=await multiScreenSwitchService(item.id);if(ok)multiCloseServiceSwitcher();else b.disabled=false;};
            box.appendChild(b);
        });
    }catch(error){console.warn("Unable to list Service Planners:",error);box.innerHTML='<div class="ms-svc-empty">Unable to load Service Planners. Check your connection.</div>';}
}
async function multiScreenSwitchService(serviceId){
    const id=String(serviceId||"");
    if(!id||!auth.currentUser)return false;
    if(String(service?.id||"")===id)return true;
    let next=null;
    try{
        const snap=await getDoc(doc(db,"users",auth.currentUser.uid,"services",id));
        if(!snap.exists()){alert("Service Planner not found.");return false;}
        next={id:snap.id,...snap.data()};
    }catch(error){console.warn("Unable to load Service Planner:",error);alert("Unable to load that Service Planner. Please try again.");return false;}
    if(!Array.isArray(next.songs))next.songs=[];
    const previous={service,song,index,transposeSteps,q:multiScreenQueueIndex,sec:multiScreenCurrentSection,slide:multiActivePageSlide};
    try{
        const set=(k,v)=>{try{localStorage.setItem(k,v);}catch(_){}};
        set("currentServiceId",id);
        service=next;ensureServiceSongInstanceIds();
        const first=service.songs[0]||{};set("currentServiceName",String(service.name||"Service Planner"));
        set("currentServiceSnapshot",JSON.stringify(service));set("currentSongIndex","0");
        set("resumePresentation","true");set("presentationMode","service");set("chordioMultiScreenControlOpen","true");
        // The URL is the authoritative planner context on reload, so keep it in step.
        try{const u=new URL(location.href);u.searchParams.set("serviceId",id);u.searchParams.set("id",String(first.id||""));u.searchParams.set("multiScreenStart","1");history.replaceState(history.state,"",u.href);}catch(_){}
        loadServiceScopedMultiBackground();
        multiActivePageSlide=null;multiSelectedPageSlideIndex=-1;multiScreenQueueIndex=0;multiScreenCurrentSection=0;customPresentationSectionIndex=0;index=0;
        if(multiScreenQueue().length){
            const ok=await selectMultiScreenQueueEntry(0);
            if(!ok)throw new Error("The first song of the planner could not be selected.");
        }else{
            song=null;index=0;multiActivePageSlide=null;
            renderMultiScreenControl();multiScreenBroadcast({sectionIndex:0,activePageSlide:null});
        }
        multiScreenCurrentSection=0;multiScreenClampSection();
        multiScreenResync();
        // Re-send to every open output window a few times so none misses the switch.
        [250,800,1800].forEach(ms=>setTimeout(()=>{if(String(service?.id||"")===id)multiScreenBroadcast({resync:true,sectionIndex:multiScreenCurrentSection});},ms));
        setMultiSlideStatus(`Switched to "${service.name||"Service Planner"}"`);
        return true;
    }catch(error){
        console.warn("Unable to switch Service Planner:",error);
        service=previous.service;song=previous.song;index=previous.index;transposeSteps=previous.transposeSteps;multiScreenQueueIndex=previous.q;multiScreenCurrentSection=previous.sec;multiActivePageSlide=previous.slide;
        try{localStorage.setItem("currentServiceId",String(service?.id||""));localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));}catch(_){}
        try{const u=new URL(location.href);u.searchParams.set("serviceId",String(service?.id||""));history.replaceState(history.state,"",u.href);}catch(_){}
        multiScreenResync();alert("Unable to switch Service Planner. The previous one is still selected.");
        return false;
    }
}
window.openMultiServiceSwitcher=openMultiServiceSwitcher;

// ---- Bridge used by the EasyWorship-style layout (js/chordio-ms-ew.js) ----
window.chordioMsApi={
    getService:()=>service,
    isReady:()=>!!auth.currentUser,
    getQueue:()=>multiScreenQueue().map(x=>({type:x.type,id:x.id,title:x.item?.title||"",slide:x.type==="presentation"?(x.item?.presentationSlide||null):null})),
    libraryNow:()=>multiSongLibrary().filter(x=>x&&x.deletedSong!==true),
    async getLibrary(){try{await refreshMultiSongLibrary();}catch(_){}return multiSongLibrary().filter(x=>x&&x.deletedSong!==true);},
    async addSong(source,at){
        if(!source)return false;
        const before=(service?.songs||[]).length;
        await addSongToCurrentMultiService(source);
        if((service?.songs||[]).length===before)return false;
        try{ensureServiceSongInstanceIds();}catch(_){}
        if(Number.isInteger(at)&&at>=0){
            const q=multiScreenQueue();const i=q.findIndex(x=>x.type==="song"&&Number(x.sourceIndex)===before);
            if(i>=0&&i!==at){const [it]=q.splice(i,1);q.splice(Math.min(at,q.length),0,it);await saveMultiScreenQueue(q);}
        }
        if(!song&&multiScreenQueue().length)await selectMultiScreenQueueEntry(0);
        renderMultiScreenControl();multiScreenBroadcast({});
        return true;
    },
    async newService(name,date){
        if(!auth.currentUser){alert("Please login first.");return false;}
        const id=String(Date.now());
        const data={id,name:String(name||"New Service").trim()||"New Service",date:String(date||""),songs:[],notes:[],multiScreenQueue:[],multiScreenPresentations:[],createdAt:new Date().toISOString()};
        await setDoc(doc(db,"users",auth.currentUser.uid,"services",id),{...data,updatedAt:serverTimestamp()},{merge:true});
        return multiScreenSwitchService(id);
    },
    exportService(){
        if(!service)return null;
        const copy=JSON.parse(JSON.stringify(service));
        delete copy.updatedAt;
        return {format:"chordio-service",version:1,exportedAt:new Date().toISOString(),service:copy};
    },
    async importService(obj){
        const src=obj?.format==="chordio-service"?obj.service:obj;
        if(!src||!Array.isArray(src.songs)){throw new Error("This file is not a CHORDIO service planner.");}
        if(!auth.currentUser){alert("Please login first.");return false;}
        const id=String(Date.now());
        const data={...JSON.parse(JSON.stringify(src)),id,name:String(src.name||"Imported service"),createdAt:new Date().toISOString()};
        data.songs=data.songs.map((x,i)=>({...x,_chordioInstanceId:createServiceSongInstanceId(i)}));
        data.multiScreenQueue=[];
        await setDoc(doc(db,"users",auth.currentUser.uid,"services",id),{...data,updatedAt:serverTimestamp()},{merge:true});
        return multiScreenSwitchService(id);
    },
    async saveAs(name){
        const data=window.chordioMsApi.exportService();if(!data||!auth.currentUser)return false;
        const copy=data.service;const id=String(Date.now());
        copy.id=id;copy.name=String(name||copy.name||"Service")||"Service";copy.createdAt=new Date().toISOString();
        await setDoc(doc(db,"users",auth.currentUser.uid,"services",id),{...copy,updatedAt:serverTimestamp()},{merge:true});
        return multiScreenSwitchService(id);
    },
    async saveNow(){
        if(!service?.id||!auth.currentUser)return false;
        const sid=String(service.id);
        try{await setDoc(doc(db,"users",auth.currentUser.uid,"services",sid),{name:service.name||"",date:service.date||"",songs:service.songs||[],multiScreenQueue:multiScreenQueue().map(multiScreenQueueRef),multiScreenPresentations:service.multiScreenPresentations||[],updatedAt:serverTimestamp()},{merge:true});return true;}
        catch(error){console.warn("Save failed:",error);return false;}
    },
    async renameService(name,date){
        if(!service?.id||!auth.currentUser)return false;
        service={...service,name:String(name||service.name||""),date:date!==undefined?String(date):service.date};
        try{localStorage.setItem("currentServiceSnapshot",JSON.stringify(service));localStorage.setItem("currentServiceName",service.name);}catch(_){}
        return window.chordioMsApi.saveNow();
    },
    async addSlides(title,slides,at){
        if(!service||!Array.isArray(slides)||!slides.length)return false;
        const stamp=Date.now();
        const pres=[...(service.multiScreenPresentations||[])];
        const entries=slides.map((sl,i)=>{
            const sid=`slide-${stamp}-${i}`;
            const t=slides.length>1?`${title} – ${i+1}`:title;
            return {id:`presentation-${sid}`,title:t,artist:"Presentation",presentation:true,presentationForSongId:"",presentationSourceSongTitle:"",presentationSlide:{id:sid,title:t,text:sl.text||"",image:sl.image||"",kind:sl.kind||(sl.image?"image":"text")},presentationSlideIndex:0};
        });
        await saveMultiScreenPresentationStore([...pres,...entries]);
        const q=multiScreenQueue().filter(x=>!(x.type==="presentation"&&entries.some(e=>e.id===x.id)));
        const pos=Number.isInteger(at)&&at>=0?Math.min(at,q.length):q.length;
        q.splice(pos,0,...entries.map(e=>({type:"presentation",id:e.id,item:e})));
        await saveMultiScreenQueue(q);
        if(!song)await selectMultiScreenQueueEntry(pos);
        renderMultiScreenControl();multiScreenBroadcast({});
        return entries.map(e=>e.id);
    },
    async saveSlideImage(blob,name){
        const id="pptx-"+Date.now()+"-"+Math.random().toString(36).slice(2,8);
        const db=await chordioOpenUploadedBackgroundDB();
        await new Promise((res,rej)=>{const tx=db.transaction(CHORDIO_UPLOADED_BG_STORE,"readwrite");tx.objectStore(CHORDIO_UPLOADED_BG_STORE).put({id,name:String(name||"slide"),type:blob.type||"image/png",size:blob.size||0,createdAt:Date.now(),blob,hidden:true});tx.oncomplete=res;tx.onerror=()=>rej(tx.error);});
        db.close();return "idb://"+id;
    },
    async select(i){return selectMultiScreenQueueEntry(i);},
    queueIndex:()=>multiScreenQueueIndex,
    screenState:()=>multiScreenHold.black?"black":multiScreenHold.logo?"logo":"live",
    partLines(i){const e=multiScreenVisibleSections()[i];return e?getMultiLyricsForSection(e.section,e.item?.id).map(String):[];},
    refresh(){renderMultiScreenControl();multiScreenBroadcast({});},
    async assignBackground(value,queueIndex){return chordioAssignBackground(value,queueIndex);}
};

function initMultiScreen(){
    initSongSyncChannel();
    initMultiScreenResilience();
    initOnlineBibleControls();
    const params=new URLSearchParams(location.search);multiScreenIsOutput=params.get("multiScreen")==="1";multiScreenDisplayId=params.get("display")||"";
    try{multiScreenChannel=new BroadcastChannel("chordio-multiscreen");}catch(_){multiScreenChannel=null;}
    if(multiScreenIsOutput){
        document.body.classList.add("multi-screen-output-page");
        const enterOutputFullscreen=()=>{try{if(!document.fullscreenElement)document.documentElement.requestFullscreen?.().catch(()=>{});}catch(_){}};
        setTimeout(enterOutputFullscreen,250);
        window.addEventListener("click",enterOutputFullscreen,{once:true});
        const expectedSongId=String(params.get("id")||"");
        let outputHandshakeComplete=false;
        const acceptState=state=>{
            if(state?.type==="chordio-multiscreen-stop"){
                try{ window.close(); }catch(_){}
                return;
            }
            if(state?.resync)outputHandshakeComplete=true;
            const normalized=multiScreenEnsureOutputContent(state);
            if(!normalized?.song)return;
            const incomingId=String(normalized?.song?.id||"");
            if(!outputHandshakeComplete&&expectedSongId&&incomingId&&incomingId!==expectedSongId)return;
            if(expectedSongId&&incomingId===expectedSongId)outputHandshakeComplete=true;
            multiScreenLastOutputState=normalized;
            renderMultiScreenOutput(normalized);
        };
        window.addEventListener("message",e=>{if(e.data?.type==="chordio-multiscreen-state")acceptState(e.data);if(e.data?.type==="chordio-multiscreen-request")window.opener?.postMessage(multiScreenMessage(),"*");});
        multiScreenChannel?.addEventListener("message",e=>{if(e.data?.type==="chordio-multiscreen-state")acceptState(e.data);});
        window.addEventListener("storage",e=>{if(e.key==="chordioServiceSlidesBackground"||e.key==="chordioServiceSlidesBackgroundUpdatedAt"){try{if(multiScreenLastOutputState){const next={...multiScreenLastOutputState,serviceSlidesBackground:getMultiServiceSlidesBackground()};multiScreenLastOutputState=next;renderMultiScreenOutput(next);}}catch(_){}}});
        try{const scoped=JSON.parse(localStorage.getItem(`chordioMultiScreenOutputState:${multiScreenDisplayId}`)||"null");if(scoped&&(!expectedSongId||String(scoped?.song?.id||"")===expectedSongId))acceptState(scoped);if(!multiScreenLastOutputState){const cached=JSON.parse(localStorage.getItem("chordioMultiScreenState")||"null");if(cached&&(!expectedSongId||String(cached?.song?.id||"")===expectedSongId))acceptState(cached);}}catch(_){}
        // Do not depend on the opener/Auth handshake to paint the output.
        // A newly opened HDMI/presentation window must be able to recover the
        // exact song from the same-origin service snapshot/local cache.
        setTimeout(()=>{
            const id=String(params.get("id")||"");
            if(!multiScreenLastOutputState && id && loadOutputSongFallback(id)){
                const state=multiScreenNormalizeIncomingState({...multiScreenMessage(),display:multiScreenDisplayId});
                multiScreenLastOutputState=state;
                try{localStorage.setItem(`chordioMultiScreenOutputState:${multiScreenDisplayId}`,JSON.stringify(state));localStorage.setItem("chordioMultiScreenState",JSON.stringify(state));}catch(_){}
                renderMultiScreenOutput(state);
            }
            try{window.opener?.postMessage({type:"chordio-multiscreen-request",display:multiScreenDisplayId},"*");}catch(_){}
        },150);
        setTimeout(()=>{try{window.opener?.postMessage({type:"chordio-multiscreen-request",display:multiScreenDisplayId},"*");}catch(_){}},900);
    }else{
        window.addEventListener("message",e=>{if(e.data?.type==="chordio-multiscreen-request")try{e.source?.postMessage(multiScreenMessage(),"*")}catch(_){} });
        document.getElementById("multiScreenControl")?.addEventListener("click",e=>{if(e.target.id==="multiScreenControl")multiScreenCloseControl();});
        document.getElementById("multiScreenClose")?.addEventListener("click",multiScreenCloseControl);
        document.getElementById("multiEditServiceButton")?.addEventListener("click",()=>openMultiServicePlannerEditor());
        document.getElementById("multiChangeServiceButton")?.addEventListener("click",()=>void openMultiServiceSwitcher());
        document.getElementById("multiAddSongClose")?.addEventListener("click",closeMultiAddSong);
        document.getElementById("multiAddSongCancel")?.addEventListener("click",closeMultiAddSong);
        document.getElementById("multiAddSongSearch")?.addEventListener("input",renderMultiAddSongList);
        document.getElementById("multiAddSongModal")?.addEventListener("click",e=>{if(e.target.id==="multiAddSongModal")closeMultiAddSong();});
        document.getElementById("multiOpenAll")?.addEventListener("click",multiScreenOpenAll);document.getElementById("multiBlackAll")?.addEventListener("click",multiScreenBlackAll);document.getElementById("multiLogoAll")?.addEventListener("click",multiScreenLogoAll);document.getElementById("multiCloseAll")?.addEventListener("click",multiScreenCloseAll);document.querySelector('[data-ms-black="off"]')?.addEventListener("click",()=>multiScreenBroadcast({black:false,logo:false}));
        document.getElementById("multiPreviewSong")?.addEventListener("click",()=>multiScreenBroadcast({sectionIndex:multiScreenCurrentSection}));
        ["multiLyricsSpacing","multiLyricsVertical","multiLyricsFontPx","multiLyricsAlign","multiLyricsFontFamily","multiLyricsColor","multiLyricsLetterSpacing"].forEach(id=>document.getElementById(id)?.addEventListener("input",()=>{
    // Do not re-sync form controls while the user is editing. Reassigning
    // range/number values on every keystroke can reset the slider thumb or
    // prevent normal typing (especially for multi-digit font sizes).
    const settings=readMultiLyricsSettingsControls();
    multiLyricsSettings={...multiLyricsSettings,...settings};
    const spacingValue=document.getElementById("multiLyricsSpacingValue");
    const verticalValue=document.getElementById("multiLyricsVerticalValue");
    const fontValue=document.getElementById("multiLyricsFontValue");
    const colorValue=document.getElementById("multiLyricsColorValue");
    if(spacingValue) spacingValue.textContent=Number(settings.spacing).toFixed(2);
    if(verticalValue) verticalValue.textContent=`${Math.round(Number(settings.vertical))}%`;
    if(fontValue) fontValue.textContent=`${Math.round(Number(settings.fontPx||100))} px`;
    if(colorValue) colorValue.textContent=String(settings.color||"#FFFFFF").toUpperCase();
    renderMultiPartLyricsPreview();
    renderMultiScreenPreviews();
    multiScreenBroadcast({lyricsSettings:multiLyricsSettings});
}));
        ["multiLyricsBold","multiLyricsItalic","multiLyricsUnderline"].forEach(id=>document.getElementById(id)?.addEventListener("click",e=>{const el=e.currentTarget;const on=el.getAttribute("aria-pressed")!=="true";el.setAttribute("aria-pressed",String(on));el.classList.toggle("active",on);multiLyricsSettings={...multiLyricsSettings,...readMultiLyricsSettingsControls()};renderMultiPartLyricsPreview();renderMultiScreenPreviews();multiScreenBroadcast({lyricsSettings:multiLyricsSettings});}));
        document.getElementById("multiLyricsSettingsApply")?.addEventListener("click",async()=>{const ok=await saveMultiLyricsSettings(readMultiLyricsSettingsControls());syncMultiLyricsSettingsControls();renderMultiPartLyricsPreview();renderMultiScreenPreviews();multiScreenBroadcast({lyricsSettings:getMultiLyricsSettings()});const st=document.getElementById("multiLyricsSettingsStatus");if(st){st.textContent=ok?"Saved for this Service Planner":"Save failed";setTimeout(()=>st.textContent="",1600);}});
        document.getElementById("multiLyricsEditorSave")?.addEventListener("click",async()=>{const ok=await saveMultiLyricsFormatting();const st=document.getElementById("multiLyricsEditorStatus");if(st){st.textContent=ok?"Lyrics formatting saved for this Service Planner":"Save failed";setTimeout(()=>st.textContent="",1800);}});
        document.getElementById("multiLyricsEditorReset")?.addEventListener("click",()=>{const visible=multiScreenVisibleSections(),entry=visible[multiScreenCurrentSection];if(!entry)return;const all=getMultiLyricsOverrides();delete all[String(entry.item.id)];try{localStorage.setItem(multiLyricsOverridesStorageKey(),JSON.stringify(all));}catch(_){}syncMultiLyricsEditor();renderMultiPartLyricsPreview();renderMultiScreenPreviews();multiScreenBroadcast({lyricsOverrides:all});});
        document.getElementById("multiStructureReset")?.addEventListener("click",()=>{void savePresentationLayout(defaultPresentationLayout()).then(()=>{multiScreenCurrentSection=0;renderMultiScreenControl();multiScreenBroadcast({sectionIndex:0});});});
        document.getElementById("multiStructureSave")?.addEventListener("click",async()=>{await savePresentationLayout(getPresentationLayout());const b=document.getElementById("multiStructureSave");if(b){const old=b.textContent;b.textContent="✓ Saved";setTimeout(()=>b.textContent=old,1200);}});
        document.querySelectorAll("[data-screen-settings]").forEach(btn=>btn.addEventListener("click",()=>{const n=btn.getAttribute("data-screen-settings");const panel=document.getElementById(`multiScreenSettings${n}`);if(panel){document.querySelectorAll("#multiScreenControl .multi-screen-settings-panel.open").forEach(p=>{if(p!==panel)p.classList.remove("open");});panel.classList.add("open");}}));
        document.querySelectorAll("[data-close-screen-settings]").forEach(btn=>btn.addEventListener("click",()=>{const n=btn.getAttribute("data-close-screen-settings");document.getElementById(`multiScreenSettings${n}`)?.classList.remove("open");}));
        [1,2,3,4].forEach(n=>{document.getElementById(`multiMode${n}`)?.addEventListener("change",e=>{multiScreenModes[n]=e.target.value;try{localStorage.setItem("chordioMultiScreenModes",JSON.stringify(multiScreenModes));}catch(_){}renderMultiScreenPreviews();multiScreenBroadcast({});});document.getElementById(`multiBackgroundMode${n}`)?.addEventListener("change",e=>{multiScreenBackgroundModes[n]=e.target.value||"common";try{localStorage.setItem("chordioMultiScreenBackgroundModes",JSON.stringify(multiScreenBackgroundModes));}catch(_){}renderMultiScreenPreviews();multiScreenBroadcast({});});document.getElementById(`multiEnabled${n}`)?.addEventListener("change",e=>{multiScreenEnabled[n]=e.target.checked;try{localStorage.setItem("chordioMultiScreenEnabled",JSON.stringify(multiScreenEnabled));}catch(_){}renderMultiScreenPreviews();if(!multiScreenEnabled[n]){try{multiScreenWindows[n]?.close();}catch(_){}}multiScreenBroadcast({});});document.querySelector(`[data-open-screen="${n}"]`)?.addEventListener("click",()=>multiScreenOpenDisplay(n));});
        document.getElementById("multiSlideAdd")?.addEventListener("click",()=>void addPageSlide());
        document.getElementById("multiSlideSave")?.addEventListener("click",()=>void saveSelectedPageSlide());
        document.getElementById("multiSlideDelete")?.addEventListener("click",()=>void deleteSelectedPageSlide());
        document.getElementById("multiSlideCast")?.addEventListener("click",castSelectedPageSlide);
        document.getElementById("multiSlideStop")?.addEventListener("click",stopPageSlideCast);
        document.getElementById("multiBibleSearch")?.addEventListener("click",()=>void fetchOnlineBibleVerse());
        ["multiBibleBook","multiBibleChapter","multiBibleVerse"].forEach(id=>document.getElementById(id)?.addEventListener("input",updateOnlineBibleReferencePreview));
        ["multiBibleBook","multiBibleChapter","multiBibleVerse"].forEach(id=>document.getElementById(id)?.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();void fetchOnlineBibleVerse();}}));
        document.getElementById("multiBibleAdd")?.addEventListener("click",()=>void addBibleReferenceSlide());
        document.getElementById("multiBackgroundSettingsToggle")?.addEventListener("click",()=>{const panel=document.getElementById("multiBackgroundSettingsPanel");panel?.classList.toggle("open");});
        document.getElementById("multiBackgroundSettingsClose")?.addEventListener("click",()=>document.getElementById("multiBackgroundSettingsPanel")?.classList.remove("open"));
        document.getElementById("multiBackgroundApply")?.addEventListener("click",async()=>{const scope=document.getElementById("multiBackgroundScopeSelect")?.value||"all";let type=document.getElementById("multiBackgroundType")?.value||"none";let url=document.getElementById("multiBackgroundUrl")?.value.trim()||"";if(!url){const selected=String(document.getElementById("multiCmgBackground")?.value||"").trim();if(selected){url=selected.startsWith("idb://")?selected:chordioCmgBackgroundUrl(selected);if(selected.startsWith("idb://")){const item=await chordioGetUploadedBackground(selected.slice(6));if(item)type=chordioIsVideoType(item.type)?"video":"image";}else type=/\.(mp4|webm|ogg|mov|m4v)$/i.test(selected)?"video":"image";}}if(!url&&type!=="none"){alert("Please choose or upload an image/video background first.");return;}await setMultiScreenBackground(type,url,scope==="song");const st=document.getElementById("multiBackgroundSongName");if(st){const old=st.textContent;st.textContent="✓ Background applied";setTimeout(()=>{st.textContent=old;},1500);}});
        document.getElementById("multiBackgroundClear")?.addEventListener("click",()=>{const scope=document.getElementById("multiBackgroundScopeSelect")?.value||"all";if(scope==="song")clearMultiScreenSongBackground();else{multiScreenBackground={type:"none",url:""};void saveMultiScreenBackground().then(()=>{renderMultiBackgroundControls();renderMultiScreenPreviews();});}});
        document.getElementById("multiBackgroundScopeSelect")?.addEventListener("change",()=>renderMultiBackgroundControls());
        document.getElementById("multiCmgBackground")?.addEventListener("change",async()=>{const value=String(document.getElementById("multiCmgBackground")?.value||"");if(!value)return;const typeEl=document.getElementById("multiBackgroundType");const input=document.getElementById("multiBackgroundUrl");let type="image",url=value;if(value.startsWith("idb://")){const item=await chordioGetUploadedBackground(value.slice(6));if(item)type=chordioIsVideoType(item.type)?"video":"image";}else{url=chordioCmgBackgroundUrl(value);type=/\.(mp4|webm|ogg|mov|m4v)$/i.test(value)?"video":"image";}if(typeEl)typeEl.value=type;if(input)input.value=url;});
                document.getElementById("chordioBackgroundLibraryOpen")?.addEventListener("click",()=>void openChordioBackgroundLibrary());
        document.getElementById("chordioBackgroundLibraryClose")?.addEventListener("click",closeChordioBackgroundLibrary);
        document.getElementById("chordioBackgroundLibraryModal")?.addEventListener("click",e=>{if(e.target.id==="chordioBackgroundLibraryModal")closeChordioBackgroundLibrary();});
        void initCmgBackgroundLibrary();
        initMultiFeatureAccordions();
        initOnlineBibleControls();
        document.getElementById("multiBackgroundFile")?.addEventListener("change",async e=>{const file=e.target.files?.[0];if(!file)return;try{const saved=await chordioSaveUploadedBackground(file);await initCmgBackgroundLibrary();const select=document.getElementById("multiCmgBackground");if(select)select.value=chordioUploadedBackgroundUrl(saved.id);const type=saved.type.startsWith("video/")?"video":"image";const url=chordioUploadedBackgroundUrl(saved.id);const typeEl=document.getElementById("multiBackgroundType");if(typeEl)typeEl.value=type;const input=document.getElementById("multiBackgroundUrl");if(input)input.value=url;await openChordioBackgroundLibrary();}catch(error){console.error("Unable to save uploaded background:",error);alert("Unable to save this background. Please try another file.");}});
        document.getElementById("multiBackgroundSongFile")?.addEventListener("change",async e=>{const file=e.target.files?.[0];if(!file)return;try{const saved=await chordioSaveUploadedBackground(file);await initCmgBackgroundLibrary();const select=document.getElementById("multiCmgBackground");if(select)select.value=chordioUploadedBackgroundUrl(saved.id);await updateCmgBackgroundPreview();const type=saved.type.startsWith("video/")?"video":"image";await setMultiScreenBackground(type,chordioUploadedBackgroundUrl(saved.id),true);}catch(error){console.error("Unable to save uploaded song background:",error);alert("Unable to save this background. Please try another file.");}});
    }
}

// CHORDIO HOME NAVIGATION — defined globally so the Home button works even
// if another optional control initialization fails before bindControls finishes.
window.chordioGoHome = function(){
    // Returning Home from the song/Multi-Screen page also ends the selected
    // Service Planner session so it cannot resume automatically later.
    try {
        clearMultiScreenServiceSession();
        localStorage.removeItem("currentService");
        // Keep the index-origin marker until history.back() has returned to
        // the existing Index page. Removing it here would force a full reload.
    } catch(_) {}

    try {
        if (document.fullscreenElement && document.exitFullscreen) {
            document.exitFullscreen().catch(()=>{});
        }
    } catch(_) {}

    // Prefer the existing Index page in browser history. This avoids a full
    // Firebase/Auth bootstrap when leaving Song Page or Multi-Screen. If the
    // page was opened directly, fall back to index.html.
    let canReturnToIndex=false;
    try{ canReturnToIndex=sessionStorage.getItem("worshiphubSongOpenedFromIndex")==="true"; }catch(_){}
    if(canReturnToIndex && window.history.length>1){
        try{ window.history.back(); return; }catch(_){}
    }
    const homeUrl = new URL("index.html", window.location.href).href;
    window.location.href = homeUrl;
};

function bindControls(){
    // Bind Home first. Other optional UI initialization must never prevent it.
    const homeButton = document.getElementById("close");
    if (homeButton && !homeButton.dataset.homeBound) {
        homeButton.dataset.homeBound = "true";
        homeButton.addEventListener("click",(event)=>{
            event.preventDefault();
            event.stopPropagation();
            window.chordioGoHome();
        }, true);
    }

    try { initMultiScreen(); } catch(error) { console.error("CHORDIO Multi-Screen init error:", error); }
    document.getElementById("multiScreenOpen")?.addEventListener("click",multiScreenOpenControl);
    bindPresentationLayoutControls();
    document.getElementById("plus")?.addEventListener("click",()=>{fontSize=Math.min(14,fontSize+1);render();if(document.getElementById("customPresentationScreen")?.classList.contains("show"))renderCustomPresentation();});
    document.getElementById("minus")?.addEventListener("click",()=>{fontSize=Math.max(0,fontSize-1);render();if(document.getElementById("customPresentationScreen")?.classList.contains("show"))renderCustomPresentation();});
    // Keep the Song Page +A/-A controls and the runtime renderer on the same font size.
    // The page-level controls store the size in the CSS variable/session state; this
    // listener updates the renderer's own inline chord/lyric sizes as well.
    if (!window.__chordioSongFontSyncBound) {
        window.__chordioSongFontSyncBound = true;
        window.addEventListener("chordio:song-font-change", event => {
            const next = Number(event?.detail?.size);
            if (!Number.isFinite(next)) return;
            fontSize = Math.max(0, Math.min(14, next));
            const paper=document.getElementById("songPaper");
            if(paper){
                /* +A/-A is a zoom control, not separate chord/lyric font editing. */
                const zoom=1 + (fontSize/10);
                paper.style.setProperty("--song-zoom", String(zoom));
                paper.classList.add("song-zoom-active");
            }
            render();
            if(document.getElementById("customPresentationScreen")?.classList.contains("show")) renderCustomPresentation();
        });
    }
    document.getElementById("up")?.addEventListener("click",()=>{setTranspose(1);if(document.getElementById("customPresentationScreen")?.classList.contains("show"))renderCustomPresentation();});
    document.getElementById("down")?.addEventListener("click",()=>{setTranspose(-1);if(document.getElementById("customPresentationScreen")?.classList.contains("show"))renderCustomPresentation();});
    document.getElementById("close")?.addEventListener("click",(event)=>{
        event.preventDefault();
        event.stopPropagation();
        window.chordioGoHome();
    });
    document.getElementById("presentationBtn")?.addEventListener("click",startCustomPresentation);
    document.getElementById("printBtn")?.addEventListener("click",printCustomSong);
    document.getElementById("customPresentationClose")?.addEventListener("click",exitCustomPresentation);
    document.getElementById("customPresentationMax")?.addEventListener("click",enterCustomFullscreen);
    document.getElementById("customPresentationStop")?.addEventListener("click",stopCustomService);
    document.getElementById("customPresentationNoteSave")?.addEventListener("click",()=>void saveCustomPresentationNote());
    document.getElementById("serviceSongNoteSave")?.addEventListener("click",()=>void saveServiceSongNote());
    document.getElementById("serviceNoteOpen")?.addEventListener("click",()=>{
        const p=document.getElementById("serviceNotePopup");
        if(p){p.classList.add("show");p.setAttribute("aria-hidden","false");document.getElementById("serviceSongNote")?.focus();}
    });
    document.getElementById("serviceNoteClose")?.addEventListener("click",()=>{
        const p=document.getElementById("serviceNotePopup");
        if(p){p.classList.remove("show");p.setAttribute("aria-hidden","true");}
    });
    document.getElementById("serviceSongPrevious")?.addEventListener("click",()=>void goServiceSong(-1));
    document.getElementById("serviceSongNext")?.addEventListener("click",()=>void goServiceSong(1));
    document.getElementById("stopServiceBtn")?.addEventListener("click",stopCustomService);
    ["customPresentationSectionPrev","customPresentationSectionPrevBottom"].forEach(id=>document.getElementById(id)?.addEventListener("click",()=>goCustomPresentationSection(-1)));
    ["customPresentationSectionNext","customPresentationSectionNextBottom"].forEach(id=>document.getElementById(id)?.addEventListener("click",()=>goCustomPresentationSection(1)));
    document.addEventListener("keydown",(event)=>{
        if(!document.getElementById("customPresentationScreen")?.classList.contains("show")) return;
        if(["INPUT","TEXTAREA","SELECT"].includes(event.target?.tagName)) return;
        if(event.key==="ArrowRight"){event.preventDefault();next();return;}
        if(event.key==="ArrowLeft"){event.preventDefault();prev();return;}
        if(event.key==="ArrowDown"){event.preventDefault();goCustomPresentationSection(1);return;}
        if(event.key==="ArrowUp"){event.preventDefault();goCustomPresentationSection(-1);return;}
        if(event.key==="Escape"){event.preventDefault();exitCustomPresentation();}
    });
    const prev=()=>{
        if(!service||!Array.isArray(service.songs)||index<=0)return;
        const target=index-1; index=target; redirectSong(service.songs[target],target);
    };
    const next=()=>{
        if(!service||!Array.isArray(service.songs)||index>=service.songs.length-1)return;
        const target=index+1; index=target; redirectSong(service.songs[target],target);
    };
    ["customPresentationPrev","customPresentationPrevBottom","prev"].forEach(id=>document.getElementById(id)?.addEventListener("click",prev));
    ["customPresentationNext","customPresentationNextBottom","next"].forEach(id=>document.getElementById(id)?.addEventListener("click",next));
    document.getElementById("dark")?.addEventListener("click",()=>{document.body.classList.toggle("custom-dark");localStorage.setItem("customSongDarkMode",document.body.classList.contains("custom-dark")?"true":"false");});
    if(localStorage.getItem("customSongDarkMode")==="true")document.body.classList.add("custom-dark");
}

document.addEventListener("DOMContentLoaded",()=>{
    bindControls();
    // Direct Song Page: start immediately; it does not need Auth to render.
    // Service launch: wait for Auth so we can read the user's service once.
    if(!serviceLaunchRequested()) void load();
});
onAuthStateChanged(auth,async()=>{
    authResolved=true;
    if(serviceLaunchRequested() && !song){
        index=Number(localStorage.getItem("currentSongIndex")||0);
        await load();
    }
});

window.stopService = stopCustomService;
window.WorshipHubCustomSong={transposeUp:()=>setTranspose(1),transposeDown:()=>setTranspose(-1),getTranspose:()=>transposeSteps,getSong:()=>song,startPresentation:startCustomPresentation,exitPresentation:exitCustomPresentation,loadServiceIndex,refreshSongLibrary:refreshMultiSongLibrary,reload:()=>{song=null;service=null;loading=false;bootPromise=null;load();}};

setInterval(()=>{if(document.hidden||!document.getElementById("multiScreenControl")?.classList.contains("show"))return;try{updateMultiScreenLiveStatus();}catch(_){ }},1500);
