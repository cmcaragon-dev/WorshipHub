/* CHORDIO Multi-Screen — EasyWorship-style shell.
   Adds: top toolbar (New / Open / Save / Save As / Save to PC / Open from PC), Schedule · Preview · Live pane titles,
   and a bottom library with Songs · Scriptures · Media · Presentations (+ Display settings).
   It reuses the existing panels (Bible, Backgrounds, slides, lyrics display) by moving them into the library. */
(function(){
"use strict";
const $=(s,r)=>(r||document).querySelector(s);
const $$=(s,r)=>Array.from((r||document).querySelectorAll(s));
const api=()=>window.chordioMsApi;
const esc=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const el=(tag,cls,html)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(html!=null)e.innerHTML=html;return e;};
const BOOKS_OT=["Genesis","Exodus","Leviticus","Numbers","Deuteronomy","Joshua","Judges","Ruth","1 Samuel","2 Samuel","1 Kings","2 Kings","1 Chronicles","2 Chronicles","Ezra","Nehemiah","Esther","Job","Psalms","Proverbs","Ecclesiastes","Song of Solomon","Isaiah","Jeremiah","Lamentations","Ezekiel","Daniel","Hosea","Joel","Amos","Obadiah","Jonah","Micah","Nahum","Habakkuk","Zephaniah","Haggai","Zechariah","Malachi"];
const BOOKS_NT=["Matthew","Mark","Luke","John","Acts","Romans","1 Corinthians","2 Corinthians","Galatians","Ephesians","Philippians","Colossians","1 Thessalonians","2 Thessalonians","1 Timothy","2 Timothy","Titus","Philemon","Hebrews","James","1 Peter","2 Peter","1 John","2 John","3 John","Jude","Revelation"];
const MIME_SONG="application/x-chordio-song",MIME_SLIDE="application/x-chordio-slide",MIME_BG="application/x-chordio-bg";
let built=false,tab=localStorage.getItem("chordio-ew-tab")||"songs";
let library=[],songFilter="all",query="",deckOpen=null,selSong="";
const idbUrls=new Map();

/* ---------- helpers ---------- */
function toast(msg){let t=$("#ewToast");if(!t){t=el("div");t.id="ewToast";document.body.appendChild(t);}t.textContent=msg;t.classList.add("on");clearTimeout(t._t);t._t=setTimeout(()=>t.classList.remove("on"),2600);}
function dialog({title,fields=[],ok="OK",cancel="Cancel",body}){
  return new Promise(res=>{
    const m=el("div","ew-modal");const d=el("div","ew-dlg");d.setAttribute("role","dialog");d.setAttribute("aria-modal","true");
    d.innerHTML=`<header>${esc(title)}</header><div class="bd">${body||""}${fields.map(f=>`<label>${esc(f.label)}<input data-f="${f.id}" type="${f.type||"text"}" value="${esc(f.value||"")}" placeholder="${esc(f.placeholder||"")}"></label>`).join("")}</div><footer>${cancel?`<button type="button" data-x="0">${esc(cancel)}</button>`:""}<button type="button" class="ok" data-x="1">${esc(ok)}</button></footer>`;
    m.appendChild(d);document.body.appendChild(m);
    const done=v=>{m.remove();res(v);};
    const collect=()=>{const o={};$$("[data-f]",d).forEach(i=>o[i.dataset.f]=i.value.trim());return o;};
    d.addEventListener("click",e=>{const b=e.target.closest("[data-x]");if(!b)return;done(b.dataset.x==="1"?collect():null);});
    m.addEventListener("mousedown",e=>{if(e.target===m)done(null);});
    d.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.tagName==="INPUT")done(collect());if(e.key==="Escape"){e.stopPropagation();done(null);}});
    d.addEventListener("keyup",e=>e.stopPropagation());
    setTimeout(()=>{const f=$("input",d);if(f){f.focus();f.select();}},30);
  });
}
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;};
const safeName=s=>String(s||"service").replace(/[^\p{L}\p{N} ._-]+/gu,"").trim().replace(/\s+/g," ")||"service";
function svc(){try{return api()?.getService?.()||null;}catch(_){return null;}}

async function idbUrl(ref){
  if(!ref)return "";if(!String(ref).startsWith("idb://"))return ref;
  if(idbUrls.has(ref))return idbUrls.get(ref);
  const url=await new Promise(res=>{try{const rq=indexedDB.open("chordioUploadedBackgroundsDB",1);rq.onsuccess=()=>{try{const g=rq.result.transaction("backgrounds","readonly").objectStore("backgrounds").get(String(ref).slice(6));g.onsuccess=()=>res(g.result?.blob?URL.createObjectURL(g.result.blob):"");g.onerror=()=>res("");}catch(_){res("");}};rq.onerror=()=>res("");}catch(_){res("");}});
  if(url)idbUrls.set(ref,url);return url;
}

/* ---------- decks (imported PowerPoints) ---------- */
const decks=()=>{try{return JSON.parse(localStorage.getItem("chordio-ew-decks")||"[]");}catch(_){return [];}};
const saveDecks=d=>{try{localStorage.setItem("chordio-ew-decks",JSON.stringify(d));}catch(_){toast("Could not remember this deck on this computer (storage full).");}};

/* ---------- build ---------- */
function build(){
  const root=$("#multiScreenControl"),layout=$(".multi-control-layout"),lower=$(".multi-lower-settings-row");
  if(built||!root||!layout||!lower||!api())return;
  built=true;root.classList.add("ew");

  /* toolbar */
  const tb=el("div");tb.id="ewToolbar";tb.setAttribute("role","toolbar");tb.setAttribute("aria-label","Service planner");
  tb.innerHTML=`
   <div class="ew-grp">
    <button type="button" data-ew="new" title="Create a new, empty service planner"><i>📄</i>New</button>
    <button type="button" data-ew="open" title="Open another service planner"><i>📂</i>Open</button>
    <button type="button" data-ew="save" title="Save this planner to your account now"><i>💾</i>Save</button>
    <button type="button" data-ew="saveas" title="Save a copy as a new service planner"><i>🗂</i>Save As</button>
   </div><div class="ew-sep"></div>
   <div class="ew-grp">
    <button type="button" data-ew="export" title="Download this planner as a file on your computer"><i>⬇</i>Save to PC</button>
    <button type="button" data-ew="import" title="Open a planner file from your computer"><i>⬆</i>Open from PC</button>
   </div>
   <div class="ew-name" id="ewName" title="Click to rename or change the date"><small>Service planner</small><strong id="ewNameText">—</strong><em id="ewNameMeta"></em></div>
   <div class="ew-spacer"></div>
   <div class="ew-grp ew-prevnext"><button type="button" data-ew="prev" title="Previous part (←)"><i>◀</i>Prev</button><button type="button" data-ew="next" title="Next part (→)"><i>▶</i>Next</button></div><div class="ew-sep"></div>
   <div class="ew-grp" id="ewOutputs"></div>
   <input type="file" id="ewImportFile" accept=".json,application/json,.chordio-service" hidden>`;
  const head=$(".multi-screen-head",root);head.insertAdjacentElement("afterend",tb);
  {const brand=$(".multi-screen-head-brand",head)||head;if(!$(".ew-home",head)){const h=document.createElement("a");h.className="ew-home";h.href="index.html?home=1";h.title="Go to the Home page / Admin";h.innerHTML="🏠 Admin / Home";h.addEventListener("click",()=>{try{sessionStorage.setItem("chordio-home","1");}catch(_){}});brand.appendChild(h);}}
  const grp=$("#msTransport .ms-group");if(grp)$("#ewOutputs",tb).appendChild(grp);
  tb.addEventListener("click",onToolbar);
  $("#ewName",tb).addEventListener("click",renameDialog);
  $("#ewImportFile",tb).addEventListener("change",onImportFile);

  /* pane titles */
  const centerHead=$(".multi-top-center-panel>.multi-section-head strong",layout);if(centerHead)centerHead.id="ewPreviewTitle";
  const liveHead=$(".multi-screen-output-preview-head strong",layout);if(liveHead)liveHead.id="ewLiveTitle";
  const prevPanel=$(".multi-top-center-panel",layout);
  if(prevPanel){const sp=el("div","ew-slide-preview");sp.id="ewSlidePreview";sp.hidden=true;sp.innerHTML="<img alt=''>";prevPanel.appendChild(sp);}

  /* library */
  const lib=el("section");lib.id="ewLibrary";lib.setAttribute("aria-label","Library");
  lib.innerHTML=`<div id="ewLibSplit" role="separator" aria-orientation="horizontal" title="Drag to resize · double-click to reset"></div>
   <div class="ew-tabs" role="tablist">
    <button class="ew-tab" role="tab" data-tab="songs">♪ Songs</button>
    <button class="ew-tab" role="tab" data-tab="scripture">📖 Scriptures</button>
    <button class="ew-tab" role="tab" data-tab="media">🖼 Media</button>
    <button class="ew-tab" role="tab" data-tab="present">🖥 Presentations</button>
    <button class="ew-tab" role="tab" data-tab="display">Aa Display</button>
    <span class="ew-tab-spacer"></span>
    <label class="ew-search" id="ewSearchWrap">🔍<input id="ewSearch" type="search" placeholder="Search…" autocomplete="off"></label>
   </div>
   <div class="ew-body"><aside class="ew-side" id="ewSide"></aside>
    <div class="ew-main">
     <div class="ew-pane" data-pane="songs" id="ewSongs"></div>
     <div class="ew-pane" data-pane="scripture"></div>
     <div class="ew-pane" data-pane="media"></div>
     <div class="ew-pane" data-pane="present"><div class="ew-split2"><div id="ewDecks"></div><div id="ewTextSlides"></div></div></div>
     <div class="ew-pane" data-pane="display"></div>
    </div></div>
   <div class="ew-status"><span id="ewStatusL">Ready</span><span id="ewStatusR"></span></div>`;
  layout.insertAdjacentElement("afterend",lib);
  lower.style.display="none";
  /* move the existing panels into the library */
  const mv=(sel,pane)=>{const p=$(sel,root);if(p){p.classList.add("tab-active");$(`[data-pane="${pane}"]`,lib).appendChild(p);}};
  mv(".multi-bible-panel","scripture");mv(".multi-gallery-panel","media");mv(".multi-lyrics-settings","display");
  const slides=$(".multi-page-slides-panel",root);if(slides){slides.classList.add("tab-active");$("#ewTextSlides",lib).appendChild(slides);}

  /* library height + splitter */
  const saved=parseInt(localStorage.getItem("chordio-ew-lib-h")||"",10);if(saved)root.style.setProperty("--ew-lib-h",saved+"px");
  const sp=$("#ewLibSplit",lib);
  sp.addEventListener("pointerdown",e=>{e.preventDefault();sp.setPointerCapture(e.pointerId);sp.classList.add("dragging");
    const move=ev=>{const h=Math.max(150,Math.min(window.innerHeight*.72,window.innerHeight-ev.clientY));root.style.setProperty("--ew-lib-h",h+"px");};
    const up=()=>{sp.classList.remove("dragging");sp.removeEventListener("pointermove",move);sp.removeEventListener("pointerup",up);const h=parseInt(getComputedStyle(lib).height,10);if(h)localStorage.setItem("chordio-ew-lib-h",String(h));};
    sp.addEventListener("pointermove",move);sp.addEventListener("pointerup",up);});
  sp.addEventListener("dblclick",()=>{root.style.setProperty("--ew-lib-h","310px");localStorage.removeItem("chordio-ew-lib-h");});

  lib.addEventListener("click",onLibClick);
  $("#ewSearch",lib).addEventListener("input",e=>{query=e.target.value.trim().toLowerCase();renderActive();});
  $("#ewSearch",lib).addEventListener("keydown",e=>e.stopPropagation());

  wireSchedule();wireLive();
  setTab(tab);loadLibrary();
  setInterval(tick,500);tick();
}

/* ---------- toolbar actions ---------- */
async function onToolbar(e){
  const b=e.target.closest("[data-ew]");if(!b)return;const a=b.dataset.ew;
  try{
    if(a==="new"){const r=await dialog({title:"New service planner",fields:[{id:"name",label:"Name",value:"Sunday Service"},{id:"date",label:"Date",type:"date",value:today()}],ok:"Create"});if(!r)return;
      const ok=await api().newService(r.name||"New Service",r.date||"");if(ok)toast(`"${r.name||"New Service"}" created — drag songs into the Schedule`);}
    else if(a==="open"){if(window.openMultiServiceSwitcher)window.openMultiServiceSwitcher();}
    else if(a==="save"){const ok=await api().saveNow();toast(ok?"Service planner saved":"Could not save — check your connection");}
    else if(a==="saveas"){const s=svc();const r=await dialog({title:"Save as a new service planner",fields:[{id:"name",label:"New name",value:(s?.name||"Service")+" copy"}],ok:"Save"});if(!r)return;const ok=await api().saveAs(r.name);if(ok)toast(`Saved as "${r.name}"`);}
    else if(a==="export"){const data=api().exportService();if(!data){toast("Nothing to save yet");return;}
      const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const link=el("a");link.href=url;link.download=safeName(data.service.name)+".chordio-service.json";document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),4000);toast("Planner file saved to your computer");}
    else if(a==="import"){$("#ewImportFile").click();}
    else if(a==="prev"){$("#msPrev")?.click();}
    else if(a==="next"){$("#msNext")?.click();}
  }catch(err){console.warn(err);toast("Something went wrong: "+(err.message||err));}
}
async function onImportFile(e){
  const f=e.target.files&&e.target.files[0];e.target.value="";if(!f)return;
  try{const obj=JSON.parse(await f.text());const ok=await api().importService(obj);if(ok)toast(`Opened "${obj?.service?.name||obj?.name||f.name}"`);}
  catch(err){toast("That file is not a CHORDIO service planner.");}
}
async function renameDialog(){
  const s=svc();if(!s)return;
  const r=await dialog({title:"Service planner",fields:[{id:"name",label:"Name",value:s.name||""},{id:"date",label:"Date",type:"date",value:s.date||""}],ok:"Save"});if(!r)return;
  await api().renameService(r.name||s.name,r.date);tick(true);toast("Planner updated");
}

/* ---------- tabs ---------- */
function setTab(t){
  tab=t;try{localStorage.setItem("chordio-ew-tab",t);}catch(_){}
  $$(".ew-tab").forEach(b=>{const on=b.dataset.tab===t;b.classList.toggle("on",on);b.setAttribute("aria-selected",on?"true":"false");});
  $$(".ew-pane").forEach(p=>p.classList.toggle("on",p.dataset.pane===t));
  $("#ewSearchWrap").style.visibility=(t==="songs"||t==="present")?"visible":"hidden";
  $("#ewSearch").value="";query="";
  if(t==="media")try{$('[data-feature-tab="gallery"]')?.click();setTimeout(()=>renderMediaSide(null),400);}catch(_){}
  renderActive();
}
function onLibClick(e){const t=e.target.closest(".ew-tab");if(t)setTab(t.dataset.tab);}
function renderActive(){renderSide();if(tab==="songs")renderSongs();else if(tab==="present")renderDecks();}

/* ---------- sidebar ---------- */
function renderSide(){
  const s=$("#ewSide");s.innerHTML="";
  const btn=(label,cls,fn,small)=>{const b=el("button",cls,`<span>${esc(label)}</span>${small!=null?`<small>${small}</small>`:""}`);b.type="button";b.onclick=fn;s.appendChild(b);return b;};
  if(tab==="songs"){
    const lib=library.filter(x=>x&&x.deletedSong!==true);
    const cats={};lib.forEach(x=>{const c=String(x.category||"").trim();if(c)cats[c]=(cats[c]||0)+1;});
    const langs={};lib.forEach(x=>{const c=String(x.language||"").trim();if(c)langs[c]=(langs[c]||0)+1;});
    s.appendChild(el("h6",null,"Songs"));
    const mk=(label,val,count)=>{const b=btn(label,songFilter===val?"on":"",()=>{songFilter=val;renderActive();},count);};
    mk("All songs","all",lib.length);mk("In this service","service",(svc()?.songs||[]).length);
    if(Object.keys(cats).length){s.appendChild(el("h6",null,"Category"));Object.keys(cats).sort().forEach(c=>mk(c,"cat:"+c,cats[c]));}
    if(Object.keys(langs).length){s.appendChild(el("h6",null,"Language"));Object.keys(langs).sort().forEach(c=>mk(c,"lang:"+c,langs[c]));}
    const nb=btn("＋ New song…","ew-lite",()=>{window.location.href="index.html#new-song";});
  }else if(tab==="scripture"){
    s.appendChild(el("h6",null,"Old Testament"));BOOKS_OT.forEach(b=>btn(b,"",()=>pickBook(b)));
    s.appendChild(el("h6",null,"New Testament"));BOOKS_NT.forEach(b=>btn(b,"",()=>pickBook(b)));
  }else if(tab==="media"){
    s.appendChild(el("h6",null,"Media"));
    [["All media","all"],["Images","images"],["Videos","videos"]].forEach(([l,v])=>btn(l,"",()=>{$(`[data-bg-filter="${v}"]`)?.click();$$("#ewSide button").forEach(x=>x.classList.remove("on"));renderMediaSide(v);}));
    const up=el("button","ew-big","＋ Upload image / video");up.type="button";up.onclick=()=>$("#chordioBgGalleryUpload")?.click();s.appendChild(up);
    const tip=el("div");tip.style.cssText="margin:8px 12px;font-size:12px;color:#a8a8a8;line-height:1.4";tip.innerHTML="Drag a picture or video onto a <b>song in the Schedule</b> to use it as that song's background, onto <b>Preview</b> for the current song, or onto <b>Live</b> for all screens.";s.appendChild(tip);
    renderMediaSide(null);
  }else if(tab==="present"){
    s.appendChild(el("h6",null,"Presentations"));
    const up=el("button","ew-big","＋ Upload PowerPoint");up.type="button";up.onclick=()=>pickPptx();s.appendChild(up);
    const ts=el("button","ew-lite","✎ New text slide");ts.type="button";ts.onclick=()=>{$("#multiSlideText")?.focus();};s.appendChild(ts);
    const tip=el("div");tip.style.cssText="margin:8px 12px;font-size:12px;color:#a8a8a8;line-height:1.45";tip.innerHTML="Upload a <b>.pptx</b> file. Every slide is added to the Schedule; select one to show it on the screens. Text, pictures, backgrounds and shapes are shown — animations and transitions are not.";s.appendChild(tip);
  }else{s.appendChild(el("h6",null,"Display"));const t=el("div");t.style.cssText="margin:8px 12px;font-size:12px;color:#a8a8a8;line-height:1.45";t.textContent="Font, size, colour and layout of the words on every screen.";s.appendChild(t);}
}
function renderMediaSide(active){const f=active||($('[data-bg-filter][aria-pressed="true"]')?.dataset.bgFilter)||"all";const names={all:0,images:1,videos:2};const bs=$$("#ewSide button");bs.forEach(b=>b.classList.remove("on"));if(bs[names[f]])bs[names[f]].classList.add("on");}
function pickBook(name){
  const b=$("#multiBibleBook");if(!b)return;b.value=name;b.dispatchEvent(new Event("input",{bubbles:true}));b.dispatchEvent(new Event("change",{bubbles:true}));
  $("#multiBibleChapter")?.focus();$("#ewStatusL").textContent=`${name} — enter chapter and verse, then Find verse`;
}

/* ---------- songs ---------- */
async function loadLibrary(){
  try{library=api().libraryNow();renderActive();library=await api().getLibrary();renderActive();}catch(e){console.warn(e);}
}
function songsInService(){const a=svc()?.songs||[];const m={};a.forEach(x=>{const k=String(x?.id||"");m[k]=(m[k]||0)+1;});return m;}
function renderSongs(){
  const host=$("#ewSongs");if(!host)return;
  const inSvc=songsInService();
  let list=library.filter(x=>x&&x.deletedSong!==true);
  if(songFilter==="service")list=list.filter(x=>inSvc[String(x.id)]);
  else if(songFilter.startsWith("cat:"))list=list.filter(x=>String(x.category||"").trim()===songFilter.slice(4));
  else if(songFilter.startsWith("lang:"))list=list.filter(x=>String(x.language||"").trim()===songFilter.slice(5));
  if(query)list=list.filter(x=>`${x.title||""} ${x.artist||""} ${x.category||""} ${x.language||""} ${x.key||""}`.toLowerCase().includes(query));
  list=list.slice().sort((a,b)=>String(a.title||"").localeCompare(String(b.title||""),undefined,{sensitivity:"base",numeric:true}));
  host._map=new Map(list.map(x=>[String(x.id),x]));
  if(!list.length){host.innerHTML='<div class="ew-empty">No songs found.</div>';$("#ewStatusL").textContent="0 songs";return;}
  const rows=list.slice(0,600).map(x=>{const n=inSvc[String(x.id)]||0;
    return `<tr class="ew-song${selSong===String(x.id)?" sel":""}" draggable="true" data-id="${esc(x.id)}"><td>♪ ${esc(x.title||"Untitled")}${n?`<span class="ew-badge">in service${n>1?" ×"+n:""}</span>`:""}</td><td>${esc(x.artist||"")}</td><td>${esc(x.key||"")}</td><td>${esc(x.category||"")}</td><td class="ew-add"><button type="button" data-add="${esc(x.id)}"${n>=3?" disabled":""}>${n>=3?"✓ 3 added":"＋ Add"}</button></td></tr>`;}).join("");
  host.innerHTML=`<table class="ew-songs"><thead><tr><th>Title</th><th>Artist</th><th>Key</th><th>Category</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
  $("#ewStatusL").textContent=`${list.length} song${list.length===1?"":"s"} — drag a song into the Schedule, or double-click to add`;
  $("#ewStatusR").textContent=list.length>600?"Showing the first 600 — use search":"";
}
function wireSongs(){
  const host=$("#ewSongs");
  host.addEventListener("click",async e=>{
    const add=e.target.closest("[data-add]");
    if(add){e.stopPropagation();const s=host._map.get(add.dataset.add);if(s){add.disabled=true;await api().addSong(s);toast(`"${s.title}" added`);renderActive();}return;}
    const r=e.target.closest(".ew-song");if(r){selSong=r.dataset.id;$$(".ew-song",host).forEach(x=>x.classList.toggle("sel",x===r));}
  });
  host.addEventListener("dblclick",async e=>{const r=e.target.closest(".ew-song");if(!r||e.target.closest("[data-add]"))return;const s=host._map.get(r.dataset.id);if(s){await api().addSong(s);toast(`"${s.title}" added`);renderActive();}});
  host.addEventListener("dragstart",e=>{const r=e.target.closest(".ew-song");if(!r)return;e.dataTransfer.setData(MIME_SONG,r.dataset.id);e.dataTransfer.setData("text/plain",r.querySelector("td").textContent);e.dataTransfer.effectAllowed="copy";r.classList.add("dragging");});
  host.addEventListener("dragend",e=>{$$(".dragging",host).forEach(x=>x.classList.remove("dragging"));clearDrop();});
}

/* ---------- schedule drop target (songs, slides) ---------- */
function rowsOf(list){return Array.from(list.children).filter(c=>c.classList&&(c.classList.contains("multi-service-song")||c.draggable));}
function dropIndex(list,y){const rows=rowsOf(list);let i=0;for(;i<rows.length;i++){const r=rows[i].getBoundingClientRect();if(y<r.top+r.height/2)break;}return {i,rows};}
function clearDrop(){$$(".ew-drop-before,.ew-drop-end").forEach(x=>x.classList.remove("ew-drop-before","ew-drop-end"));}
function wireSchedule(){
  wireSongs();
  const col=$(".multi-service-column"),list=$("#multiServiceSongList");if(!col||!list)return;
  const mine=e=>{const t=e.dataTransfer&&e.dataTransfer.types;return t&&(Array.from(t).includes(MIME_SONG)||Array.from(t).includes(MIME_SLIDE));};
  col.addEventListener("dragover",e=>{if(!mine(e))return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect="copy";clearDrop();const {i,rows}=dropIndex(list,e.clientY);if(rows[i])rows[i].classList.add("ew-drop-before");else if(rows.length)rows[rows.length-1].classList.add("ew-drop-end");},true);
  col.addEventListener("dragleave",e=>{if(!col.contains(e.relatedTarget))clearDrop();},true);
  col.addEventListener("drop",async e=>{
    if(!mine(e))return;e.preventDefault();e.stopPropagation();
    const {i}=dropIndex(list,e.clientY);clearDrop();
    const types=Array.from(e.dataTransfer.types);
    try{
      if(types.includes(MIME_SONG)){const s=$("#ewSongs")._map?.get(e.dataTransfer.getData(MIME_SONG))||library.find(x=>String(x.id)===e.dataTransfer.getData(MIME_SONG));
        if(s){const ok=await api().addSong(s,i);if(ok)toast(`"${s.title}" added to the Schedule`);}}
      else{const d=JSON.parse(e.dataTransfer.getData(MIME_SLIDE)||"{}");await addDeckSlides(d.deck,d.idx,i);}
    }catch(err){console.warn(err);}
    renderActive();
  },true);
}

/* ---------- live / preview media drops ---------- */
function wireLive(){
  const bgMime=e=>{const t=e.dataTransfer&&e.dataTransfer.types;return t&&Array.from(t).includes(MIME_BG);};
  const live=$(".multi-screen-column"),prev=$(".multi-main-panel");
  if(live){
    live.addEventListener("dragover",e=>{if(!bgMime(e))return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect="copy";live.classList.add("ew-live-drop");},true);
    live.addEventListener("dragleave",e=>{if(!live.contains(e.relatedTarget))live.classList.remove("ew-live-drop");},true);
    live.addEventListener("drop",e=>{if(!bgMime(e))return;e.preventDefault();e.stopPropagation();live.classList.remove("ew-live-drop");const v=e.dataTransfer.getData(MIME_BG);const tile=$$("#chordioBgGalleryGrid [data-value]").find(t=>t.dataset.value===v);if(tile){tile.click();toast("Background applied to all screens");}},true);
  }
  if(prev){
    prev.addEventListener("dragover",e=>{if(!bgMime(e))return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect="copy";prev.classList.add("ew-live-drop");},true);
    prev.addEventListener("dragleave",e=>{if(!prev.contains(e.relatedTarget))prev.classList.remove("ew-live-drop");},true);
    prev.addEventListener("drop",async e=>{if(!bgMime(e))return;e.preventDefault();e.stopPropagation();prev.classList.remove("ew-live-drop");const v=e.dataTransfer.getData(MIME_BG);await api().assignBackground(v,api().queueIndex());toast("Background applied to this item");},true);
  }
}

/* ---------- presentations ---------- */
function pickPptx(){
  let inp=$("#ewPptxFile");if(!inp){inp=el("input");inp.type="file";inp.id="ewPptxFile";inp.accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation";inp.hidden=true;document.body.appendChild(inp);inp.addEventListener("change",async()=>{const f=inp.files&&inp.files[0];inp.value="";if(f)await importPptx(f);});}
  inp.click();
}
async function importPptx(file){
  if(!/\.pptx$/i.test(file.name)){await dialog({title:"PowerPoint file",body:`<div>Please choose a <b>.pptx</b> file. Older <b>.ppt</b> files: open them in PowerPoint and use <i>Save As → PowerPoint Presentation (.pptx)</i> first.</div>`,ok:"OK",cancel:""});return;}
  if(!svc()){toast("Open or create a service planner first");return;}
  const m=el("div","ew-modal");m.innerHTML=`<div class="ew-dlg"><header>Importing ${esc(file.name)}</header><div class="bd"><div id="ewPptxMsg">Reading slides…</div><div class="prog"><i id="ewPptxBar"></i></div></div></div>`;document.body.appendChild(m);
  try{
    const out=await window.chordioPptx.render(file,(n,t)=>{$("#ewPptxMsg").textContent=`Drawing slide ${Math.min(n+1,t)} of ${t}…`;$("#ewPptxBar").style.width=Math.round(n/Math.max(1,t)*100)+"%";});
    if(!out.length)throw new Error("No slides were found in this file.");
    const base=file.name.replace(/\.pptx$/i,"");const slides=[];
    for(let i=0;i<out.length;i++){$("#ewPptxMsg").textContent=`Saving slide ${i+1} of ${out.length}…`;const ref=await api().saveSlideImage(out[i].blob,`${base}-${i+1}.png`);slides.push({image:ref,text:out[i].text,title:out[i].title});}
    const deck={id:"deck-"+Date.now(),name:base,at:Date.now(),slides};
    const all=decks();all.unshift(deck);saveDecks(all);
    $("#ewPptxMsg").textContent="Adding to the Schedule…";
    await api().addSlides(base,slides.map(s=>({image:s.image,text:s.text})),undefined);
    m.remove();toast(`${slides.length} slide${slides.length===1?"":"s"} from "${base}" added to the Schedule`);
    deckOpen=null;renderActive();
  }catch(err){console.warn(err);m.remove();await dialog({title:"Could not import",body:`<div>${esc(err.message||err)}</div>`,ok:"OK",cancel:""});}
}
async function addDeckSlides(deckId,idx,at){
  const d=decks().find(x=>x.id===deckId);if(!d)return;
  const sl=(idx===undefined||idx===null||idx==="")?d.slides:[d.slides[Number(idx)]].filter(Boolean);
  await api().addSlides(d.name,sl.map(s=>({image:s.image,text:s.text})),at);
  toast(`${sl.length} slide${sl.length===1?"":"s"} added`);
}
async function renderDecks(){
  const host=$("#ewDecks");if(!host)return;
  const all=decks().filter(d=>!query||d.name.toLowerCase().includes(query));
  if(deckOpen){
    const d=decks().find(x=>x.id===deckOpen);if(!d){deckOpen=null;return renderDecks();}
    host.innerHTML=`<button class="ew-back" type="button" data-back>◀ All presentations</button><div class="ew-slides"></div>`;
    const grid=$(".ew-slides",host);
    d.slides.forEach((s,i)=>{const c=el("div","ew-slide");c.draggable=true;c.dataset.idx=i;c.title=s.title||`Slide ${i+1}`;c.innerHTML=`<span>${i+1}</span><button type="button" data-addslide="${i}">＋ Add</button>`;grid.appendChild(c);idbUrl(s.image).then(u=>{if(u)c.style.backgroundImage=`url("${u}")`;});});
    $("#ewStatusL").textContent=`${d.name} — ${d.slides.length} slides · drag a slide into the Schedule`;
    host.onclick=async e=>{if(e.target.closest("[data-back]")){deckOpen=null;renderDecks();return;}const a=e.target.closest("[data-addslide]");if(a){await addDeckSlides(d.id,a.dataset.addslide);}};
    host.ondragstart=e=>{const c=e.target.closest(".ew-slide");if(!c)return;e.dataTransfer.setData(MIME_SLIDE,JSON.stringify({deck:d.id,idx:Number(c.dataset.idx)}));e.dataTransfer.setData("text/plain",c.title);e.dataTransfer.effectAllowed="copy";};
    host.ondragend=clearDrop;host.ondblclick=async e=>{const c=e.target.closest(".ew-slide");if(c)await addDeckSlides(d.id,c.dataset.idx);};
    return;
  }
  if(!all.length){host.innerHTML='<div class="ew-empty">No PowerPoint files yet.<br>Use <b>＋ Upload PowerPoint</b> on the left.</div>';$("#ewStatusL").textContent="Presentations";host.onclick=null;return;}
  host.innerHTML=`<div class="ew-decks">${all.map(d=>`<div class="ew-deck" draggable="true" data-deck="${esc(d.id)}"><div class="th" data-th="${esc(d.slides[0]?.image||"")}"><b>${d.slides.length}</b></div><div class="nm" title="${esc(d.name)}">🖥 ${esc(d.name)}</div><div class="ac"><button type="button" data-open="${esc(d.id)}">Slides</button><button type="button" data-all="${esc(d.id)}">＋ Add all</button><button type="button" data-del="${esc(d.id)}" title="Remove from this list">✕</button></div></div>`).join("")}</div>`;
  $$("[data-th]",host).forEach(t=>idbUrl(t.dataset.th).then(u=>{if(u)t.style.backgroundImage=`url("${u}")`;}));
  $("#ewStatusL").textContent=`${all.length} presentation${all.length===1?"":"s"} — click Add all to put every slide in the Schedule`;
  host.onclick=async e=>{
    const o=e.target.closest("[data-open]");if(o){deckOpen=o.dataset.open;renderDecks();return;}
    const a=e.target.closest("[data-all]");if(a){await addDeckSlides(a.dataset.all);return;}
    const x=e.target.closest("[data-del]");if(x){saveDecks(decks().filter(d=>d.id!==x.dataset.del));renderDecks();return;}
    const c=e.target.closest(".ew-deck");if(c){deckOpen=c.dataset.deck;renderDecks();}
  };
  host.ondragstart=e=>{const c=e.target.closest(".ew-deck");if(!c)return;e.dataTransfer.setData(MIME_SLIDE,JSON.stringify({deck:c.dataset.deck}));e.dataTransfer.setData("text/plain","Presentation");e.dataTransfer.effectAllowed="copy";};
  host.ondragend=clearDrop;host.ondblclick=null;
}

/* ---------- periodic sync of titles / preview ---------- */
let lastSig="";
function tick(force){
  $$('.ew-pane .multi-feature-panel').forEach(p=>{if(!p.classList.contains('tab-active'))p.classList.add('tab-active');});
  const s=svc();
  const nm=$("#ewNameText");if(nm){nm.textContent=s?.name||"No planner selected";const meta=$("#ewNameMeta");if(meta)meta.textContent=s?`${s.date||"Date not set"} · ${(s.songs||[]).length} song${(s.songs||[]).length===1?"":"s"}`:"";}
  const st=$("#multiServiceSongTitle");if(st){const want=`Schedule${s?.name?" – "+s.name:""}`;if(st.textContent!==want)st.textContent=want;}
  const song=($("#msNowSong")?.textContent||"").trim(),part=($("#msNowPart")?.textContent||"").trim();
  const pt=$("#ewPreviewTitle");if(pt){const w="Preview"+(song&&song!=="No song selected"?" – "+song+(part&&part!=="—"?" · "+part:""):"");if(pt.textContent!==w)pt.textContent=w;}
  const lt=$("#ewLiveTitle");if(lt){const w="Live"+(song&&song!=="No song selected"?" – "+song:"");if(lt.textContent!==w)lt.textContent=w;}
  // image slide in the Preview pane
  try{
    const q=api().getQueue(),i=api().queueIndex(),cur=q[i],box=$("#ewSlidePreview");
    const img=cur&&cur.slide&&cur.slide.image?cur.slide.image:"";
    if(box){
      if(img){if(box.dataset.src!==img){box.dataset.src=img;idbUrl(img).then(u=>{if(box.dataset.src===img&&u){$("img",box).src=u;}});}box.hidden=false;}
      else{box.hidden=true;box.dataset.src="";}
    }
    const sig=(s?.songs||[]).map(x=>x.id).join(",")+"|"+q.length;
    if(sig!==lastSig){lastSig=sig;if(tab==="songs"){renderSide();renderSongs();}}
  }catch(_){}
}

/* ---------- boot ---------- */
function boot(){
  if(!$("#multiScreenControl"))return;
  const tryBuild=()=>{if(built)return true;if(api()&&$(".multi-control-layout")&&$(".multi-lower-settings-row")){build();return true;}return false;};
  if(tryBuild())return;
  let n=0;const iv=setInterval(()=>{if(tryBuild()||++n>120)clearInterval(iv);},250);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();
})();
