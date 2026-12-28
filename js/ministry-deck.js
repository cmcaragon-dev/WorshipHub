/* Friday service PowerPoint: build a slide model -> editable on-screen preview -> .pptx with transitions + animations */
const W = 13.33, H = 7.5, G = "1F3D14", G2 = "3F6212", GOLD = "C9A24B", CREAM = "FBF9F2", INK = "1F2A1A", MUTE = "7A8473";
const CHURCH_FULL = "Jesus First Christian Ministries - Sector 7";
export const BS_DEFAULT = "B.S. AIC | EVERY MONDAY @ 8PM\nB.S. ONLINE | EVERY TUESDAY @ 8PM - ONLINE\nB.S. COUPLES | EVERY WEDNESDAY @ 8PM\nB.S. LADIES & B.S. BACHELOR | EVERY FRIDAY @ 3PM\nB.S. KUMRAH | EVERY FRIDAY @ 3PM\nB.S. MUSIC MINISTRY | EVERY THURSDAY @ 8PM\nCOACHING AND MENTORING | EVERY SATURDAY @ 4AM - ONLINE\nEXCEPT LAST SATURDAY OF THE MONTH";

/* ---------- helpers ---------- */
export function parseBs(txt) { // "name | when" per line (tab or 2+ spaces also work); a line with no separator is a note under the previous row
  return String(txt || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => { const m = l.split(/\t+|\s\|\s|\s{2,}/).map(x => x.trim()).filter(Boolean); return m.length > 1 ? { name: m[0], when: m.slice(1).join(" ") } : { note: l }; });
}
export const bsToText = rows => rows.map(r => r.note ? r.note : `${r.name} | ${r.when}`).join("\n");
const rng = seed => { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

/* ---------- generated background art (no downloads; the user can replace any picture with their own) ---------- */
export function art(kind) {
  const Wd = 1600, Ht = 900, c = document.createElement("canvas"); c.width = Wd; c.height = Ht; const g = c.getContext("2d"); const R = rng(kind.length * 977 + kind.charCodeAt(0));
  const grad = (stops, x0 = 0, y0 = 0, x1 = 0, y1 = Ht) => { const q = g.createLinearGradient(x0, y0, x1, y1); stops.forEach(([o, col]) => q.addColorStop(o, col)); g.fillStyle = q; g.fillRect(0, 0, Wd, Ht); };
  const glow = (x, y, r, col) => { const q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, col); q.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2); };
  const rays = (x, y, n, len, col, spread) => { for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i / (n - 1) - .5) * spread, w = .018 + R() * .03; g.fillStyle = col; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a - w) * len, y + Math.sin(a - w) * len); g.lineTo(x + Math.cos(a + w) * len, y + Math.sin(a + w) * len); g.closePath(); g.fill(); } };
  const hills = (cols) => cols.forEach(([col, y, amp, ph]) => { g.fillStyle = col; g.beginPath(); g.moveTo(0, Ht); for (let x = 0; x <= Wd; x += 20) g.lineTo(x, y + Math.sin(x / 260 + ph) * amp); g.lineTo(Wd, Ht); g.fill(); });
  if (kind === "testimony") { // sunrise over hills
    grad([[0, "#0b2208"], [.5, "#2d5a18"], [.78, "#d9b45a"], [1, "#f3dc9a"]]); rays(800, 640, 26, 1500, "rgba(255,240,180,.08)", Math.PI * 1.6); glow(800, 640, 380, "rgba(255,244,200,.95)");
    hills([["#274d14", 690, 30, 0], ["#1a3a0d", 760, 38, 2], ["#102a08", 830, 26, 4]]);
  } else if (kind === "announce") { // sound waves
    grad([[0, "#0a2230"], [.55, "#0e5560"], [1, "#16346a"]], 0, 0, Wd, Ht); glow(260, 450, 600, "rgba(120,220,230,.35)");
    for (let r = 90; r < 1700; r += 105) { g.strokeStyle = `rgba(255,255,255,${Math.max(.03, .26 - r / 6500)})`; g.lineWidth = 7; g.beginPath(); g.arc(260, 450, r, -.95, .95); g.stroke(); }
    for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(255,255,255,${.08 + R() * .18})`; g.beginPath(); g.arc(R() * Wd, R() * Ht, 2 + R() * 4, 0, 7); g.fill(); }
  } else if (kind === "prayer") { // candle-light and soft beams
    grad([[0, "#0e0c27"], [.6, "#2a1d49"], [1, "#5b3b58"]]); rays(800, -40, 18, 1300, "rgba(255,226,170,.06)", 1.5);
    for (let i = 0; i < 46; i++) glow(R() * Wd, 260 + R() * 640, 40 + R() * 110, `rgba(255,${190 + (R() * 40 | 0)},120,${.12 + R() * .2})`);
    glow(800, 900, 700, "rgba(255,190,110,.35)");
  } else if (kind === "tithes") { // wheat harvest
    grad([[0, "#f6d27a"], [.5, "#d99a2b"], [1, "#6d4a10"]]); glow(1250, 200, 420, "rgba(255,248,214,.8)");
    for (let i = 0; i < 46; i++) { const bx = -40 + R() * (Wd + 80), top = 250 + R() * 330, bend = (R() - .5) * 140; g.strokeStyle = "rgba(92,58,10,.85)"; g.lineWidth = 5; g.beginPath(); g.moveTo(bx, Ht + 10); g.quadraticCurveTo(bx + bend * .2, (Ht + top) / 2, bx + bend, top); g.stroke();
      for (let k = 0; k < 9; k++) { const t = k / 9, gx = bx + bend * (1 - (1 - 0) * 0) * 1, y = top + k * 20 - 20; [-1, 1].forEach(sd => { g.fillStyle = k % 2 ? "#f3cd5e" : "#e3b23d"; g.save(); g.translate(bx + bend + sd * 9, y + 14); g.rotate(sd * .5); g.beginPath(); g.ellipse(0, 0, 8, 17, 0, 0, 7); g.fill(); g.restore(); }); } }
  } else { // closing: sunset and cross
    grad([[0, "#171845"], [.4, "#6d3a6a"], [.72, "#e58f58"], [1, "#f8d88a"]]); glow(800, 640, 520, "rgba(255,225,150,.8)"); hills([["#2b1a33", 700, 26, 1], ["#150d1d", 790, 30, 3]]);
    g.fillStyle = "#0e0814"; g.fillRect(1240, 300, 22, 400); g.fillRect(1172, 368, 158, 22);
  }
  return c.toDataURL("image/jpeg", .86);
}
export function coverCrop(file) { // user's own picture -> 16:9 JPEG
  return new Promise((res, rej) => { const fr = new FileReader(); fr.onerror = rej; fr.onload = () => { const im = new Image(); im.onerror = rej; im.onload = () => { const c = document.createElement("canvas"); c.width = 1600; c.height = 900; const g = c.getContext("2d"); const k = Math.max(1600 / im.width, 900 / im.height), w = im.width * k, h = im.height * k; g.drawImage(im, (1600 - w) / 2, (900 - h) / 2, w, h); res(c.toDataURL("image/jpeg", .86)); }; im.src = fr.result; }; fr.readAsDataURL(file); });
}

/* ---------- slide model -> drawing ops (inches). Same ops feed the preview and the .pptx ---------- */
function slideOps(sl, i, n, D) {
  const ops = []; const R = (x, y, w, h, fill, extra = {}) => ops.push({ t: "rect", x, y, w, h, fill, ...extra });
  const T = (text, o) => ops.push({ t: "text", text, ...o });
  const logo = (x, y, h, g) => { if (D.logo) ops.push({ t: "img", x, y, h, w: h * D.logo.w / D.logo.h, data: D.logo.data, g }); };
  if (sl.kind === "title" || sl.kind === "section") {
    if (sl.img) { ops.push({ t: "img", x: 0, y: 0, w: W, h: H, data: sl.img }); R(0, 0, W, H, "08160A", { transp: sl.art === "tithes" ? 45 : 55 }); } else ops.push({ t: "bg", color: G });
    R(0, 0, .35, H, GOLD);
    logo(1.1, 1.0, 1.5, 0);
    T(sl.kicker, { x: 1.1, y: 2.9, w: 11, h: .5, font: "Calibri", size: 16, cs: 6, bold: true, color: GOLD, g: 1, up: true, key: "kicker" });
    T(sl.title, { x: 1.1, y: 3.4, w: 11.3, h: 1.3, font: "Georgia", size: sl.kind === "title" ? 34 : 48, bold: true, color: "FFFFFF", valign: "top", fit: true, g: 2, key: "title" });
    ops.push({ t: "line", x: 1.1, y: 4.85, w: 2.2, color: GOLD, width: 2, g: 3 });
    if (sl.kind === "title") { T(sl.sub || "", { x: 1.1, y: 5.05, w: 11, h: .5, font: "Calibri", size: 18, color: "DDE6D3", g: 4, key: "sub" }); if (sl.verse) T(sl.verse, { x: 1.1, y: 5.8, w: 10.5, h: .9, font: "Georgia", italic: true, size: 15, color: "B9C7AC", valign: "top", g: 5, key: "verse" }); }
    (sl.lines || []).forEach((l, k) => T(l.text, { x: 1.1, y: 5.05 + k * .62, w: 11, h: .55, font: k ? "Calibri" : "Georgia", size: k ? 20 : 26, bold: !k, color: k ? GOLD : "FFFFFF", cs: k ? 3 : 0, g: 4 + k, key: "line" + k, lineIdx: k }));
  } else {
    ops.push({ t: "bg", color: CREAM }); R(0, 0, W, 1.55, G); R(0, 1.55, W, .06, GOLD);
    T(sl.kicker, { x: .7, y: .28, w: 8, h: .35, font: "Calibri", size: 14, cs: 6, bold: true, color: GOLD, key: "kicker" });
    T(sl.title, { x: .7, y: .62, w: 9, h: .75, font: "Georgia", size: 34, bold: true, color: "FFFFFF", key: "title" });
    if (sl.label) T(sl.label, { x: 8.5, y: .45, w: 3.2, h: .4, font: "Calibri", size: 13, color: "DDE6D3", align: "right", key: "label" });
    logo(W - 1.55, .2, 1.15);
    if (sl.kind === "date") {
      const it = sl.items, cols = it.length > 12 ? 3 : 2, per = Math.ceil(it.length / cols), top = 1.95, bottom = H - .75, cw = (W - 1.4 - (cols - 1) * .5) / cols, rh = Math.min(.95, (bottom - top) / per);
      it.forEach((r, k) => {
        const c = Math.floor(k / per), q = k % per, x = .7 + c * (cw + .5), y = top + q * rh, g = k + 1;
        if (r.hl) R(x - .12, y + .04, cw + .24, rh - .08, "F6EBC8", { g });
        R(x, y + .12, .07, rh - .26, r.hl ? GOLD : G2, { g });
        T(r.name, { x: x + .22, y: y + .1, w: cw - .3, h: .28, font: "Calibri", size: 11, bold: true, cs: 2, color: G2, g, up: true, key: "n" + k });
        T(r.value || "—", { x: x + .22, y: y + .36, w: cw - .3, h: rh - .5, font: "Georgia", size: String(r.value || "").length > 34 ? 15 : 20, bold: !!r.value, color: r.value ? INK : "B5BBAE", valign: "top", fit: true, g, key: "v" + k, set: v => { r.value = v === "—" ? "" : v; } });
      });
    } else if (sl.kind === "bs") {
      const rows = sl.rows, top = 1.85, bottom = H - .7, rh = Math.min(.7, (bottom - top) / Math.max(1, rows.length));
      rows.forEach((r, k) => {
        const y = top + k * rh, g = k + 1;
        if (r.note !== undefined) { T(r.note, { x: .95, y: y + .02, w: 11, h: rh - .1, font: "Calibri", size: 13, italic: true, color: MUTE, valign: "top", g, key: "bn" + k, set: v => { r.note = v; } }); return; }
        R(.7, y + .1, .07, rh - .2, G2, { g });
        T(r.name, { x: .95, y, w: 5.2, h: rh - .04, font: "Georgia", size: 20, bold: true, color: G2, valign: "middle", fit: true, g, key: "bb" + k, set: v => { r.name = v; } });
        T(r.when, { x: 6.3, y, w: 6.4, h: rh - .04, font: "Calibri", size: 18, color: INK, valign: "middle", fit: true, g, key: "bw" + k, set: v => { r.when = v; } });
      });
    }
    T(`${D.church}  ·  ${sl.foot || sl.title}`, { x: .7, y: H - .5, w: 9, h: .3, font: "Calibri", size: 10, color: MUTE, key: "foot", set: () => {} });
    if (sl.page) T(sl.page, { x: W - 1.7, y: H - .5, w: 1, h: .3, font: "Calibri", size: 10, color: MUTE, align: "right", key: "pg", set: () => {} });
  }
  // wire edits: every text op writes back to the model
  ops.forEach(o => { if (o.t !== "text" || o.set) return; const k = o.key; o.set = v => { if (/^line(\d)$/.test(k)) sl.lines[+k.slice(4)].text = v; else if (/^n\d+$/.test(k)) sl.items[+k.slice(1)].name = v; else sl[k] = v; }; });
  return ops;
}

/* ---------- deck model ---------- */
export function buildDeck(c, o) { // c: context from ministry.js; o: {ids, extra, bs, prayerDate, prayerMode}
  const cur = c.getCur(), roster = c.getRoster();
  const church = roster.church || CHURCH_FULL;
  const D = { church, logo: c.logo, slides: [] };
  const ds = c.sortedDates().filter(d => o.ids.includes(d.id)); if (!ds.length) throw new Error("Choose at least one date.");
  const title = cur.title || cur.name || "Friday Service Schedule";
  const fmt = iso => c.longDate(iso).replace(/^\w+,?\s*/, "");
  const sec = (t, a, extra = {}) => ({ kind: "section", kicker: church, title: t, art: a, img: a ? art(a) : "", ...extra });
  D.slides.push({ kind: "title", kicker: title, title: church, sub: ds.length === 1 ? fmt(ds[0].date) : `${fmt(ds[0].date)}  –  ${fmt(ds[ds.length - 1].date)}`, verse: cur.verse || "" });
  if (o.extra) { D.slides.push(sec("Testimony", "testimony")); D.slides.push(sec("Service Announcement", "announce")); }
  ds.forEach((d, i) => {
    const [y, m, dd] = d.date.split("-").map(Number), dt = new Date(y, m - 1, dd);
    D.slides.push({ kind: "date", kicker: dt.toLocaleDateString(undefined, { weekday: "long" }).toUpperCase(), title: dt.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }), label: d.label || "", foot: title, page: `${i + 1} / ${ds.length}`,
      items: c.curRoles().map(r => ({ name: r.name, hl: !!r.hl, value: r.type === "text" ? (((d.text || {})[r.id]) || "") : ((d.assign || {})[r.id] || []).map(id => c.memberById(id)).filter(Boolean).map(x => x.name).join("  ·  ") })) });
  });
  if (o.extra) {
    D.slides.push({ kind: "bs", kicker: "WEEKLY SCHEDULE", title: "BS Groups", foot: "BS Groups", rows: parseBs(o.bs) });
    const pd = o.prayerDate; const pdt = pd ? new Date(...pd.split("-").map((v, i) => i === 1 ? v - 1 : +v)) : null;
    D.slides.push(sec("Prayer Meeting Announcement", "prayer", { prayer: true, lines: [{ text: pdt ? pdt.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "Date" }, { text: pdt ? `${pdt.toLocaleDateString(undefined, { weekday: "long" }).toUpperCase()}  ·  ${o.prayerMode === "face" ? "FACE TO FACE" : "ONLINE"}` : (o.prayerMode === "face" ? "FACE TO FACE" : "ONLINE") }] }));
    D.slides.push(sec("Additional Announcement", "announce")); D.slides.push(sec("Tithes and Offering", "tithes")); D.slides.push(sec("Closing Prayer", "closing"));
  }
  return D;
}

/* ---------- renderers ---------- */
const FONT = { Georgia: "Georgia, 'Times New Roman', serif", Calibri: "Calibri, Carlito, 'Segoe UI', Arial, sans-serif" };
export function renderStage(ops, k, editable, onEdit) { // 1280x720 stage scaled by k
  const wrap = document.createElement("div"); wrap.className = "dk-wrap"; wrap.style.width = 1280 * k + "px"; wrap.style.height = 720 * k + "px";
  const st = document.createElement("div"); st.className = "dk-stage"; st.style.transform = `scale(${k})`; wrap.appendChild(st); const P = 96;
  ops.forEach(o => {
    if (o.t === "bg") { st.style.background = "#" + o.color; return; }
    const d = document.createElement("div"); d.style.position = "absolute"; d.style.left = o.x * P + "px"; d.style.top = o.y * P + "px";
    if (o.t === "rect") { d.style.width = o.w * P + "px"; d.style.height = o.h * P + "px"; d.style.background = "#" + o.fill; if (o.transp) d.style.opacity = 1 - o.transp / 100; }
    else if (o.t === "line") { d.style.width = o.w * P + "px"; d.style.height = (o.width || 2) + "px"; d.style.background = "#" + o.color; }
    else if (o.t === "img") { d.style.width = o.w * P + "px"; d.style.height = o.h * P + "px"; d.innerHTML = `<img src="${o.data}" style="width:100%;height:100%;object-fit:cover;display:block">`; }
    else { d.style.width = o.w * P + "px"; d.style.height = o.h * P + "px"; d.style.display = "flex"; d.style.alignItems = o.valign === "middle" ? "center" : o.valign === "top" ? "flex-start" : "flex-start";
      const tx = document.createElement("div"); tx.style.cssText = `width:100%;font-family:${FONT[o.font] || FONT.Calibri};font-size:${o.size * P / 72}px;line-height:1.15;color:#${o.color};text-align:${o.align || "left"};${o.bold ? "font-weight:700;" : ""}${o.italic ? "font-style:italic;" : ""}${o.cs ? `letter-spacing:${o.cs * P / 72}px;` : ""}${o.up ? "text-transform:uppercase;" : ""}white-space:pre-wrap;outline:none`;
      tx.textContent = o.text; if (editable && o.set) { tx.contentEditable = "true"; tx.spellcheck = false; tx.className = "dk-edit"; tx.addEventListener("input", () => { o.set(tx.innerText.replace(/\n$/, "")); }); tx.addEventListener("blur", () => onEdit && onEdit()); tx.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); tx.blur(); } }); tx.addEventListener("paste", e => { e.preventDefault(); document.execCommand("insertText", false, (e.clipboardData || window.clipboardData).getData("text").replace(/\s*\n\s*/g, " ")); }); }
      d.appendChild(tx); }
    st.appendChild(d);
  });
  return wrap;
}

/* ---------- export ---------- */
let pptxLib = null;
function loadScript(src) { return new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = src; sc.onload = res; sc.onerror = () => rej(new Error("Could not load " + src + " (are you offline?)")); document.head.appendChild(sc); }); }
async function loadPptx() { if (!window.PptxGenJS) await loadScript("js/vendor/pptxgen.bundle.js"); return window.PptxGenJS; }
function animXml(xml, kind) { // fade each group in, one after another, automatically; plus a slide transition
  const found = {}; const re = /<p:(sp|pic)>(?:(?!<\/p:\1>)[\s\S])*?<p:cNvPr id="(\d+)" name="anim-(\d+)"/g; let m;
  while ((m = re.exec(xml))) (found[m[3]] = found[m[3]] || []).push({ id: m[2], sp: m[1] === "sp" });
  const keys = Object.keys(found).map(Number).sort((a, b) => a - b); let n = 3, steps = "", bld = ""; const outer = n++;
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
export async function deckToBlob(D) {
  const P = await loadPptx(); const pres = new P(); pres.layout = "LAYOUT_WIDE";
  D.slides.forEach((sl, i) => {
    const s = pres.addSlide(); const nm = o => o.g !== undefined ? { objectName: "anim-" + o.g } : {};
    slideOps(sl, i, D.slides.length, D).forEach(o => {
      if (o.t === "bg") s.background = { color: o.color };
      else if (o.t === "rect") s.addShape(pres.ShapeType.rect, { x: o.x, y: o.y, w: o.w, h: o.h, fill: { color: o.fill, ...(o.transp ? { transparency: o.transp } : {}) }, line: { color: o.fill, width: 0 }, ...nm(o) });
      else if (o.t === "line") s.addShape(pres.ShapeType.line, { x: o.x, y: o.y, w: o.w, h: 0, line: { color: o.color, width: o.width || 2 }, ...nm(o) });
      else if (o.t === "img") s.addImage({ data: o.data, x: o.x, y: o.y, w: o.w, h: o.h, ...nm(o) });
      else s.addText(o.up ? String(o.text).toUpperCase() : String(o.text), { x: o.x, y: o.y, w: o.w, h: o.h, fontFace: o.font, fontSize: o.size, bold: !!o.bold, italic: !!o.italic, color: o.color, align: o.align || "left", valign: o.valign || "top", margin: 0, ...(o.cs ? { charSpacing: o.cs } : {}), ...(o.fit ? { fit: "shrink" } : {}), ...nm(o) });
    });
  });
  if (!window.JSZip) await loadScript("js/vendor/jszip.min.js");
  const zip = await window.JSZip.loadAsync(await pres.write({ outputType: "arraybuffer" }));
  for (const f of Object.keys(zip.files).filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f))) { const num = Number(f.match(/slide(\d+)/)[1]); zip.file(f, animXml(await zip.file(f).async("string"), num === 1 ? "title" : "date")); }
  return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
}

/* ---------- dialog: step 1 (choose) -> step 2 (preview & edit) ---------- */
export function openDeckDialog(c) {
  const cur = c.getCur(), roster = c.getRoster(), { esc, $, $$ } = c; if (!cur) return;
  const ds = c.sortedDates(); if (!ds.length) { c.setStatus("Add a date first"); return; }
  const old = $("#mnDlg"); if (old) old.remove();
  const el = document.createElement("div"); el.id = "mnDlg"; el.className = "mn-dlg"; document.body.appendChild(el);
  const nextMon = () => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  let state = { prayerDate: nextMon(), prayerMode: "online" }, D = null, sel = 0;
  const saveBs = txt => { if (txt.trim() !== (roster.bsGroups || BS_DEFAULT).trim()) { roster.bsGroups = txt; c.queueSave("roster"); } };
  const step1 = () => {
    el.onclick = step1Click; el.onchange = null; el.oninput = null;
    el.innerHTML = `<div class="box" role="dialog" aria-label="PowerPoint"><h3>📽 PowerPoint</h3><p>Choose the Fridays to include, then preview and edit the slides before you create the file.</p>
      <div class="ops"><button type="button" class="mn-btn" data-all>Select all</button><button type="button" class="mn-btn" data-none>None</button></div>
      <div class="lst">${ds.map(d => `<label><input type="checkbox" value="${esc(d.id)}" ${state.ids ? (state.ids.includes(d.id) ? "checked" : "") : "checked"}> ${esc(c.longDate(d.date))}${d.label ? ` <small>${esc(d.label)}</small>` : ""}</label>`).join("")}</div>
      <label class="chk"><input type="checkbox" id="mnXExtra" ${state.extra === false ? "" : "checked"}> Add the other slides (Testimony, Service Announcement, BS Groups, Prayer Meeting, Additional Announcement, Tithes and Offering, Closing Prayer)</label>
      <div class="mn-prayer"><b>Prayer meeting</b><label>Date <input type="date" id="mnXPd" value="${esc(state.prayerDate)}"></label><label>Where <select id="mnXPm"><option value="online" ${state.prayerMode === "online" ? "selected" : ""}>Online</option><option value="face" ${state.prayerMode === "face" ? "selected" : ""}>Face to face</option></select></label></div>
      <div><button type="button" class="mn-btn" id="mnXBsBtn">✏ Type the B.S. Groups</button></div>
      <label class="mn-bsl" id="mnXBsWrap" hidden>One group per line: <b>name | day and time</b> (saved for next time)<textarea id="mnXBs" rows="7">${esc(state.bs || roster.bsGroups || BS_DEFAULT)}</textarea></label>
      <div class="act"><button type="button" class="mn-btn" data-cancel>Cancel</button><button type="button" class="mn-btn" data-quick>⬇ Create now</button><button type="button" class="mn-btn primary" data-prev>👁 Preview &amp; edit →</button></div><p class="msg" style="min-height:1em"></p></div>`;
  };
  const gather = () => { state.ids = $$(".lst input:checked", el).map(i => i.value); state.extra = $("#mnXExtra", el).checked; state.prayerDate = $("#mnXPd", el).value || state.prayerDate; state.prayerMode = $("#mnXPm", el).value; state.bs = $("#mnXBs", el).value; return state; };
  const make = () => buildDeck(c, { ids: state.ids, extra: state.extra, bs: state.bs, prayerDate: state.prayerDate, prayerMode: state.prayerMode });
  const download = async (deck, btn) => { const lbl = btn.textContent; btn.disabled = true; btn.textContent = "Creating…"; try { const bsSl = deck.slides.find(s => s.kind === "bs"); saveBs(bsSl ? bsToText(bsSl.rows) : state.bs); const blob = await deckToBlob(deck); const nm = (cur.name || "Friday Service Schedule").replace(/[^\p{L}\p{N} ._-]/gu, "").trim() || "Friday Service Schedule"; const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nm + ".pptx"; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); c.setStatus("PowerPoint created ✓"); el.remove(); } catch (err) { btn.disabled = false; btn.textContent = lbl; alert(err.message || "Could not create the PowerPoint."); } };

  /* step 2 */
  const step2 = () => {
    el.innerHTML = `<div class="box wide" role="dialog" aria-label="Preview and edit"><div class="dk-top"><h3>👁 Preview &amp; edit</h3><span class="hint">Click any text on the slide to edit it. Changes here only affect this PowerPoint, not your schedule.</span><div class="sp"></div><button type="button" class="mn-btn" data-back>← Back</button><button type="button" class="mn-btn" data-cancel>Close</button><button type="button" class="mn-btn primary" data-go>⬇ Create PowerPoint</button></div>
      <div class="dk-body"><div class="dk-film"></div><div class="dk-main"><div class="dk-big"></div><div class="dk-tools"></div></div></div></div>`;
    const film = $(".dk-film", el), big = $(".dk-big", el), tools = $(".dk-tools", el);
    const drawFilm = () => { film.innerHTML = ""; D.slides.forEach((sl, i) => { const b = document.createElement("button"); b.type = "button"; b.className = "dk-th" + (i === sel ? " on" : ""); b.innerHTML = `<i>${i + 1}</i>`; b.appendChild(renderStage(slideOps(sl, i, D.slides.length, D), 0.14, false)); b.onclick = () => { sel = i; drawBig(); drawFilm(); }; film.appendChild(b); }); };
    const drawTools = () => {
      const sl = D.slides[sel]; if (!sl) { tools.innerHTML = ""; return; }
      let h = `<button type="button" class="mn-btn" data-mv="-1" ${sel === 0 ? "disabled" : ""}>▲ Move up</button><button type="button" class="mn-btn" data-mv="1" ${sel === D.slides.length - 1 ? "disabled" : ""}>▼ Move down</button><button type="button" class="mn-btn danger" data-rm>✕ Remove slide</button>`;
      if (sl.kind === "section") h += `<label class="mn-btn dk-file">🖼 Change picture<input type="file" accept="image/*" hidden data-img></label>${sl.art ? '<button type="button" class="mn-btn" data-art>↺ Original picture</button>' : ""}${sl.img ? '<button type="button" class="mn-btn" data-noimg>No picture</button>' : ""}`;
      if (sl.prayer) h += `<label class="dk-f">Date <input type="date" data-pd value="${esc(state.prayerDate)}"></label><label class="dk-f">Where <select data-pm><option value="online" ${state.prayerMode === "online" ? "selected" : ""}>Online</option><option value="face" ${state.prayerMode === "face" ? "selected" : ""}>Face to face</option></select></label>`;
      if (sl.kind === "bs") h += `<div class="dk-bs"><b>B.S. Groups</b>${sl.rows.map((r, i) => r.note !== undefined ? `<div class="r" data-i="${i}"><input data-bn value="${esc(r.note)}" placeholder="Note"><button type="button" class="mn-btn danger" data-bdel>✕</button></div>` : `<div class="r" data-i="${i}"><input data-bname value="${esc(r.name)}" placeholder="Group"><input data-bwhen value="${esc(r.when)}" placeholder="Day and time"><button type="button" class="mn-btn danger" data-bdel>✕</button></div>`).join("")}<div><button type="button" class="mn-btn" data-badd>＋ Add group</button> <button type="button" class="mn-btn" data-badd-note>＋ Add note line</button></div></div>`;
      tools.innerHTML = h;
    };
    const drawBig = () => { const sl = D.slides[sel]; big.innerHTML = ""; if (!sl) return; const k = Math.min(1, (big.clientWidth || 860) / 1280); big.appendChild(renderStage(slideOps(sl, sel, D.slides.length, D), k, true, drawFilm)); drawTools(); };
    el.onclick = async e => {
      if (e.target === el || e.target.closest("[data-cancel]")) return el.remove();
      if (e.target.closest("[data-back]")) { if (confirm("Going back rebuilds the slides and discards the edits you made here. Continue?")) { step1(); } return; }
      if (e.target.closest("[data-go]")) return download(D, e.target.closest("[data-go]"));
      const mv = e.target.closest("[data-mv]"); if (mv) { const j = sel + Number(mv.dataset.mv); if (j >= 0 && j < D.slides.length) { [D.slides[sel], D.slides[j]] = [D.slides[j], D.slides[sel]]; sel = j; drawFilm(); drawBig(); } return; }
      if (e.target.closest("[data-rm]")) { if (D.slides.length < 2) return; D.slides.splice(sel, 1); sel = Math.min(sel, D.slides.length - 1); drawFilm(); drawBig(); return; }
      const sl = D.slides[sel];
      if (e.target.closest("[data-art]")) { sl.img = art(sl.art); drawFilm(); drawBig(); return; }
      if (e.target.closest("[data-noimg]")) { sl.img = ""; drawFilm(); drawBig(); return; }
      const bi = e.target.closest(".r"); const i = bi ? Number(bi.dataset.i) : -1;
      if (e.target.closest("[data-bdel]") && i >= 0) { sl.rows.splice(i, 1); drawBig(); drawFilm(); return; }
      if (e.target.closest("[data-badd]")) { sl.rows.push({ name: "B.S. NEW GROUP", when: "EVERY DAY @ 8PM" }); drawBig(); drawFilm(); return; }
      if (e.target.closest("[data-badd-note]")) { sl.rows.push({ note: "Note" }); drawBig(); drawFilm(); }
    };
    el.onchange = async e => {
      const sl = D.slides[sel];
      if (e.target.matches("[data-img]") && e.target.files[0]) { try { sl.img = await coverCrop(e.target.files[0]); drawFilm(); drawBig(); } catch (_) { alert("Could not read that picture."); } return; }
      if (e.target.matches("[data-pd],[data-pm]")) { const pd = $("[data-pd]", el).value, pm = $("[data-pm]", el).value; if (pd) state.prayerDate = pd; state.prayerMode = pm; const dt = new Date(...state.prayerDate.split("-").map((v, i) => i === 1 ? v - 1 : +v)); sl.lines[0].text = dt.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }); sl.lines[1].text = `${dt.toLocaleDateString(undefined, { weekday: "long" }).toUpperCase()}  ·  ${pm === "face" ? "FACE TO FACE" : "ONLINE"}`; drawFilm(); drawBig(); }
    };
    el.oninput = e => { const sl = D.slides[sel]; const row = e.target.closest(".r"); if (!sl || sl.kind !== "bs" || !row) return; const r = sl.rows[Number(row.dataset.i)]; if (!r) return; if (e.target.matches("[data-bn]")) r.note = e.target.value; else if (e.target.matches("[data-bname]")) r.name = e.target.value; else if (e.target.matches("[data-bwhen]")) r.when = e.target.value; clearTimeout(step2.t); step2.t = setTimeout(() => { const keep = document.activeElement; const big2 = $(".dk-big", el); const k = Math.min(1, (big2.clientWidth || 860) / 1280); big2.innerHTML = ""; big2.appendChild(renderStage(slideOps(sl, sel, D.slides.length, D), k, true, drawFilm)); drawFilm(); }, 350); };
    drawFilm(); drawBig();
  };
  async function step1Click(e) {
    if (e.target === el || e.target.closest("[data-cancel]")) return el.remove();
    if (e.target.closest("#mnXBsBtn")) { const w = $("#mnXBsWrap", el); w.hidden = !w.hidden; return; }
    if (e.target.closest("[data-all]")) return $$(".lst input", el).forEach(i => i.checked = true);
    if (e.target.closest("[data-none]")) return $$(".lst input", el).forEach(i => i.checked = false);
    const q = e.target.closest("[data-quick]"), p = e.target.closest("[data-prev]"); if (!q && !p) return;
    gather(); if (!state.ids.length) { $(".msg", el).textContent = "Choose at least one date."; return; }
    try { c.logo = await c.imgData(roster.logo || "images/jfcm-logo.png"); D = make(); } catch (err) { $(".msg", el).textContent = err.message; return; }
    if (q) return download(D, q); sel = 0; step2();
  }
  step1();
}
