/* CHORDIO PowerPoint (.pptx) importer: parses the file in the browser and paints every slide to an image.
   Supported: backgrounds, pictures (with crop), text (size, colour, bold/italic, alignment, bullets),
   rectangles / rounded rectangles / ellipses, groups, layout + master inheritance.
   Not supported: animations, transitions, video/audio, charts, SmartArt, most custom shapes. */
(function(){
"use strict";
const EMU=12700;
const NS_A="http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_P="http://schemas.openxmlformats.org/presentationml/2006/main";
const NS_R="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const kids=(n,name)=>n?Array.from(n.children).filter(c=>c.localName===name):[];
const kid=(n,name)=>n?Array.from(n.children).find(c=>c.localName===name)||null:null;
const path=(n,...names)=>{let c=n;for(const x of names){c=kid(c,x);if(!c)return null;}return c;};
const attr=(n,a,d)=>{if(!n)return d;const v=n.getAttribute(a);return v==null?d:v;};
const num=(n,a,d)=>{const v=parseFloat(attr(n,a,""));return Number.isFinite(v)?v:d;};
const parseXml=t=>new DOMParser().parseFromString(t,"application/xml");
function dirname(p){const i=p.lastIndexOf("/");return i<0?"":p.slice(0,i);}
function resolvePath(base,target){
  if(target.startsWith("/"))return target.slice(1);
  const parts=dirname(base).split("/").filter(Boolean);
  target.split("/").forEach(seg=>{if(seg==="..")parts.pop();else if(seg&&seg!==".")parts.push(seg);});
  return parts.join("/");
}
async function readXml(zip,p){const f=zip.file(p);return f?parseXml(await f.async("string")):null;}
async function readRels(zip,p){
  const relPath=dirname(p)+"/_rels/"+p.split("/").pop()+".rels";
  const doc=await readXml(zip,relPath);const map={};
  if(doc)Array.from(doc.getElementsByTagName("Relationship")).forEach(r=>{map[r.getAttribute("Id")]={type:r.getAttribute("Type")||"",target:resolvePath(p,r.getAttribute("Target")||""),mode:r.getAttribute("TargetMode")};});
  return map;
}
function relOfType(rels,t){return Object.values(rels).find(r=>r.type.endsWith("/"+t));}

/* ---------- colours ---------- */
function hex2rgb(h){h=h.replace("#","");return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)];}
function rgb2hsl(r,g,b){r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b);let h=0,s=0;const l=(mx+mn)/2;if(mx!==mn){const d=mx-mn;s=l>.5?d/(2-mx-mn):d/(mx+mn);h=mx===r?(g-b)/d+(g<b?6:0):mx===g?(b-r)/d+2:(r-g)/d+4;h/=6;}return [h,s,l];}
function hsl2rgb(h,s,l){if(s===0){const v=Math.round(l*255);return [v,v,v];}const f=(p,q,t)=>{if(t<0)t+=1;if(t>1)t-=1;if(t<1/6)return p+(q-p)*6*t;if(t<1/2)return q;if(t<2/3)return p+(q-p)*(2/3-t)*6;return p;};const q=l<.5?l*(1+s):l+s-l*s,p=2*l-q;return [f(p,q,h+1/3),f(p,q,h),f(p,q,h-1/3)].map(v=>Math.round(v*255));}
function colorOf(node,ctx){
  if(!node)return null;
  const c=Array.from(node.children).find(x=>["srgbClr","schemeClr","sysClr","prstClr","scrgbClr","hslClr"].includes(x.localName));
  if(!c)return null;
  let rgb=null,alpha=1;
  if(c.localName==="srgbClr")rgb=hex2rgb(attr(c,"val","000000"));
  else if(c.localName==="sysClr")rgb=hex2rgb(attr(c,"lastClr","000000"));
  else if(c.localName==="prstClr"){const m={black:"000000",white:"FFFFFF",red:"FF0000",green:"00FF00",blue:"0000FF",yellow:"FFFF00",gray:"808080"};rgb=hex2rgb(m[attr(c,"val","black")]||"000000");}
  else if(c.localName==="schemeClr"){
    let v=attr(c,"val","tx1");const map=ctx.clrMap||{};if(map[v])v=map[v];
    const th=ctx.theme||{};const h=th[v]||th[{tx1:"dk1",bg1:"lt1",tx2:"dk2",bg2:"lt2"}[v]||v];
    if(v==="phClr"&&ctx.phClr)rgb=ctx.phClr.slice();else rgb=hex2rgb(h||"000000");
  }else return null;
  Array.from(c.children).forEach(m=>{
    const v=num(m,"val",100000)/100000;
    if(m.localName==="alpha")alpha=v;
    else if(m.localName==="lumMod"||m.localName==="lumOff"||m.localName==="tint"||m.localName==="shade"||m.localName==="satMod"){
      if(m.localName==="tint"){rgb=rgb.map(x=>Math.round(x+(255-x)*(1-v)));}
      else if(m.localName==="shade"){rgb=rgb.map(x=>Math.round(x*v));}
      else{let [h,s,l]=rgb2hsl(...rgb);if(m.localName==="lumMod")l=Math.min(1,l*v);else if(m.localName==="lumOff")l=Math.min(1,l+v);else s=Math.min(1,s*v);rgb=hsl2rgb(h,s,l);}
    }
  });
  return {rgb,alpha};
}
const css=c=>c?`rgba(${c.rgb[0]},${c.rgb[1]},${c.rgb[2]},${c.alpha})`:null;

/* ---------- theme / master ---------- */
async function loadTheme(zip,masterPath,masterRels){
  const tr=relOfType(masterRels,"theme");const out={};
  if(!tr)return {colors:out,fonts:{}};
  const d=await readXml(zip,tr.target);if(!d)return {colors:out,fonts:{}};
  const cs=d.getElementsByTagNameNS(NS_A,"clrScheme")[0];
  if(cs)Array.from(cs.children).forEach(c=>{const f=c.firstElementChild;if(!f)return;out[c.localName]=f.localName==="sysClr"?attr(f,"lastClr","000000"):attr(f,"val","000000");});
  const fonts={};const fs=d.getElementsByTagNameNS(NS_A,"fontScheme")[0];
  if(fs){const mj=path(fs,"majorFont","latin"),mn=path(fs,"minorFont","latin");fonts.major=attr(mj,"typeface","Calibri");fonts.minor=attr(mn,"typeface","Calibri");}
  return {colors:out,fonts};
}
function clrMapOf(masterDoc){
  const m=masterDoc.getElementsByTagNameNS(NS_P,"clrMap")[0];const o={};
  if(m)Array.from(m.attributes).forEach(a=>o[a.name]=a.value);
  return o;
}

/* ---------- placeholder / style lookup ---------- */
function phInfo(sp){
  const nv=path(sp,"nvSpPr","nvPr")||path(sp,"nvPicPr","nvPr");const ph=nv?kid(nv,"ph"):null;
  if(!ph)return null;return {type:attr(ph,"type",null),idx:attr(ph,"idx",null)};
}
function findPlaceholder(tree,ph){
  if(!tree||!ph)return null;
  const shapes=kids(tree,"sp");
  let m=null;
  if(ph.idx!=null)m=shapes.find(s=>{const p=phInfo(s);return p&&p.idx===ph.idx;});
  if(!m&&ph.type)m=shapes.find(s=>{const p=phInfo(s);return p&&p.type===ph.type;});
  if(!m&&ph.type==="ctrTitle")m=shapes.find(s=>{const p=phInfo(s);return p&&p.type==="title";});
  if(!m&&(ph.type==null||ph.type==="body"||ph.type==="subTitle"))m=shapes.find(s=>{const p=phInfo(s);return p&&(p.type==="body"||p.type==null)&&p.idx!=="0";});
  return m;
}
function xfrmOf(sp){const x=path(sp,"spPr","xfrm")||kid(sp,"xfrm");if(!x)return null;const off=kid(x,"off"),ext=kid(x,"ext");if(!off||!ext)return null;
  return {x:num(off,"x",0),y:num(off,"y",0),w:num(ext,"cx",0),h:num(ext,"cy",0),rot:num(x,"rot",0)/60000,flipH:attr(x,"flipH","0")==="1",flipV:attr(x,"flipV","0")==="1"};}

/* ---------- rendering ---------- */
async function renderDeck(file,onProgress){
  if(!window.JSZip)throw new Error("The PowerPoint reader is not loaded. Refresh the page and try again.");
  const zip=await JSZip.loadAsync(file);
  const pres=await readXml(zip,"ppt/presentation.xml");
  if(!pres)throw new Error("This does not look like a .pptx file. Old .ppt files must be saved as .pptx in PowerPoint first.");
  const prels=await readRels(zip,"ppt/presentation.xml");
  const sz=pres.getElementsByTagNameNS(NS_P,"sldSz")[0];
  const SW=num(sz,"cx",12192000),SH=num(sz,"cy",6858000);
  const W=1920,H=Math.round(W*SH/SW),K=W/SW;
  const ids=Array.from(pres.getElementsByTagNameNS(NS_P,"sldId")).map(n=>n.getAttributeNS(NS_R,"id")||n.getAttribute("r:id"));
  const slidePaths=ids.map(i=>prels[i]?.target).filter(Boolean);
  const results=[];
  const themeCache={};const mediaCache={};
  for(let n=0;n<slidePaths.length;n++){
    onProgress&&onProgress(n,slidePaths.length);
    try{results.push(await renderSlide(zip,slidePaths[n],{W,H,K,SW,SH,themeCache,mediaCache}));}
    catch(e){console.warn("Slide failed",slidePaths[n],e);results.push(await blankSlide(W,H,`Slide ${n+1} could not be drawn`));}
  }
  onProgress&&onProgress(slidePaths.length,slidePaths.length);
  return results;
}
function toBlob(canvas){return new Promise(res=>canvas.toBlob(b=>res(b),"image/png"));}
async function blankSlide(W,H,text){const c=document.createElement("canvas");c.width=W;c.height=H;const g=c.getContext("2d");g.fillStyle="#000";g.fillRect(0,0,W,H);g.fillStyle="#fff";g.font="48px sans-serif";g.textAlign="center";g.fillText(text,W/2,H/2);return {blob:await toBlob(c),text:"",title:""};}

async function renderSlide(zip,slidePath,env){
  const {W,H,K}=env;
  const sdoc=await readXml(zip,slidePath);const srels=await readRels(zip,slidePath);
  const lr=relOfType(srels,"slideLayout");const ldoc=lr?await readXml(zip,lr.target):null;const lrels=lr?await readRels(zip,lr.target):{};
  const mr=relOfType(lrels,"slideMaster");const mdoc=mr?await readXml(zip,mr.target):null;const mrels=mr?await readRels(zip,mr.target):{};
  const themeKey=mr?mr.target:"none";
  if(!env.themeCache[themeKey])env.themeCache[themeKey]=mdoc?await loadTheme(zip,mr.target,mrels):{colors:{},fonts:{}};
  const th=env.themeCache[themeKey];
  const ctx={theme:th.colors,clrMap:mdoc?clrMapOf(mdoc):{},fonts:th.fonts};
  const sTree=path(sdoc.documentElement,"cSld","spTree"),lTree=ldoc?path(ldoc.documentElement,"cSld","spTree"):null,mTree=mdoc?path(mdoc.documentElement,"cSld","spTree"):null;
  const txStyles=mdoc?path(mdoc.documentElement,"txStyles"):null;
  const canvas=document.createElement("canvas");canvas.width=W;canvas.height=H;const g=canvas.getContext("2d");
  g.fillStyle="#fff";g.fillRect(0,0,W,H);
  // background: slide -> layout -> master
  const bgOf=d=>d?path(d.documentElement,"cSld","bg"):null;
  let bg=bgOf(sdoc)||bgOf(ldoc)||bgOf(mdoc);
  const bgRels=bgOf(sdoc)?srels:bgOf(ldoc)?lrels:mrels,bgBase=bgOf(sdoc)?slidePath:bgOf(ldoc)?lr?.target:mr?.target;
  if(bg){
    const bp=kid(bg,"bgPr"),bref=kid(bg,"bgRef");
    if(bp)await paintFill(g,bp,ctx,zip,bgRels,env,0,0,W,H,0);
    else if(bref){const c=colorOf(bref,ctx);if(c){g.fillStyle=css(c);g.fillRect(0,0,W,H);}}
  }
  const texts=[];
  const tools={zip,env,ctx,txStyles,lTree,mTree,rels:srels,lrels,mrels,texts,fonts:th.fonts};
  // master/layout non-placeholder shapes (logos, decorations) draw first, unless the layout hides them
  const showMaster=attr(sdoc.documentElement,"showMasterSp","1")!=="0";
  if(showMaster&&ldoc&&attr(ldoc.documentElement,"showMasterSp","1")!=="0"&&mTree)await drawTree(g,mTree,{...tools,rels:mrels,skipPlaceholders:true,silent:true},null);
  if(showMaster&&lTree)await drawTree(g,lTree,{...tools,rels:lrels,skipPlaceholders:true,silent:true},null);
  await drawTree(g,sTree,tools,null);
  const title=texts.find(t=>t.title)?.text||texts[0]?.text||"";
  return {blob:await toBlob(canvas),text:texts.map(t=>t.text).join("\n").trim(),title:title.split("\n")[0].slice(0,80)};
}

async function drawTree(g,tree,t,groupT){
  for(const node of Array.from(tree.children)){
    const ln=node.localName;
    if(ln==="sp"||ln==="cxnSp"){if(t.skipPlaceholders&&phInfo(node))continue;await drawShape(g,node,t,groupT);}
    else if(ln==="pic"){if(t.skipPlaceholders&&phInfo(node))continue;await drawPic(g,node,t,groupT);}
    else if(ln==="grpSp"){
      const gx=path(node,"grpSpPr","xfrm");if(!gx){await drawTree(g,node,t,groupT);continue;}
      const off=kid(gx,"off"),ext=kid(gx,"ext"),co=kid(gx,"chOff"),ce=kid(gx,"chExt");
      const sx=num(ext,"cx",1)/Math.max(1,num(ce,"cx",1)),sy=num(ext,"cy",1)/Math.max(1,num(ce,"cy",1));
      const m={ox:num(off,"x",0),oy:num(off,"y",0),cox:num(co,"x",0),coy:num(co,"y",0),sx,sy,parent:groupT};
      await drawTree(g,node,t,m);
    }
    else if(ln==="graphicFrame")await drawTable(g,node,t,groupT);
  }
}
function applyGroup(r,gt){
  while(gt){r={x:gt.ox+(r.x-gt.cox)*gt.sx,y:gt.oy+(r.y-gt.coy)*gt.sy,w:r.w*gt.sx,h:r.h*gt.sy,rot:r.rot,flipH:r.flipH,flipV:r.flipV};gt=gt.parent;}
  return r;
}
function rectOf(node,t,gt){
  let r=xfrmOf(node);
  if(!r){const ph=phInfo(node);if(ph){const l=findPlaceholder(t.lTree,ph);r=l&&xfrmOf(l);if(!r){const m=findPlaceholder(t.mTree,ph);r=m&&xfrmOf(m);}}}
  if(!r)return null;
  r=applyGroup(r,gt);const K=t.env.K;
  return {x:r.x*K,y:r.y*K,w:r.w*K,h:r.h*K,rot:r.rot,flipH:r.flipH,flipV:r.flipV};
}
function withTransform(g,r,fn){
  g.save();
  if(r.rot||r.flipH||r.flipV){g.translate(r.x+r.w/2,r.y+r.h/2);if(r.rot)g.rotate(r.rot*Math.PI/180);g.scale(r.flipH?-1:1,r.flipV?-1:1);g.translate(-(r.x+r.w/2),-(r.y+r.h/2));}
  fn();g.restore();
}
function shapePath(g,geom,r){
  g.beginPath();
  if(geom==="ellipse"){g.ellipse(r.x+r.w/2,r.y+r.h/2,Math.abs(r.w/2),Math.abs(r.h/2),0,0,Math.PI*2);}
  else if(geom==="roundRect"){const rad=Math.min(r.w,r.h)*.16;g.roundRect?g.roundRect(r.x,r.y,r.w,r.h,rad):g.rect(r.x,r.y,r.w,r.h);}
  else if(geom==="triangle"){g.moveTo(r.x+r.w/2,r.y);g.lineTo(r.x+r.w,r.y+r.h);g.lineTo(r.x,r.y+r.h);g.closePath();}
  else if(geom==="line"||geom==="straightConnector1"){g.moveTo(r.x,r.y);g.lineTo(r.x+r.w,r.y+r.h);}
  else g.rect(r.x,r.y,r.w,r.h);
}
async function paintFill(g,props,ctx,zip,rels,env,x,y,w,h,_,pathFn){
  const solid=kid(props,"solidFill"),grad=kid(props,"gradFill"),blip=kid(props,"blipFill");
  const fillRect=()=>{if(pathFn)g.fill();else g.fillRect(x,y,w,h);};
  if(solid){const c=colorOf(solid,ctx);if(c){g.fillStyle=css(c);fillRect();return true;}}
  else if(grad){
    const stops=kids(path(grad,"gsLst"),"gs");
    if(stops.length){
      const lin=kid(grad,"lin");const ang=(num(lin,"ang",5400000)/60000)*Math.PI/180;
      const cx=x+w/2,cy=y+h/2,len=Math.abs(w*Math.cos(ang))+Math.abs(h*Math.sin(ang));
      const gr=g.createLinearGradient(cx-Math.cos(ang)*len/2,cy-Math.sin(ang)*len/2,cx+Math.cos(ang)*len/2,cy+Math.sin(ang)*len/2);
      stops.forEach(s=>{const c=colorOf(s,ctx);if(c)gr.addColorStop(Math.max(0,Math.min(1,num(s,"pos",0)/100000)),css(c));});
      g.fillStyle=gr;fillRect();return true;
    }
  }else if(blip){
    if(pathFn)return false;
    const b=kid(blip,"blip");const rid=b&&(b.getAttributeNS(NS_R,"embed")||b.getAttribute("r:embed"));
    const img=rid&&rels[rid]?await loadImage(zip,rels[rid].target,env):null;
    if(img){
      g.save();if(pathFn){g.clip();}
      const sr=path(blip,"srcRect");drawCropped(g,img,sr,x,y,w,h,!!kid(blip,"stretch")||true);g.restore();return true;
    }
  }
  return false;
}
function drawCropped(g,img,srcRect,x,y,w,h){
  const iw=img.width,ih=img.height;
  const l=num(srcRect,"l",0)/100000,tp=num(srcRect,"t",0)/100000,rr=num(srcRect,"r",0)/100000,bb=num(srcRect,"b",0)/100000;
  g.drawImage(img,iw*l,ih*tp,iw*(1-l-rr),ih*(1-tp-bb),x,y,w,h);
}
async function loadImage(zip,p,env){
  if(env.mediaCache[p]!==undefined)return env.mediaCache[p];
  let img=null;
  try{
    const f=zip.file(p);
    if(f&&!/\.(emf|wmf)$/i.test(p)){
      const ext=(p.split(".").pop()||"png").toLowerCase();
      const mime={jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",gif:"image/gif",svg:"image/svg+xml",bmp:"image/bmp",webp:"image/webp"}[ext]||"image/png";
      const blob=new Blob([await f.async("uint8array")],{type:mime});
      img=await createImageBitmap(blob);
    }
  }catch(e){console.warn("Image skipped",p,e);}
  env.mediaCache[p]=img;return img;
}
async function drawPic(g,node,t,gt){
  const r=rectOf(node,t,gt);if(!r)return;
  const bf=kid(node,"blipFill");const b=bf&&kid(bf,"blip");const rid=b&&(b.getAttributeNS(NS_R,"embed")||b.getAttribute("r:embed"));
  const rel=rid&&t.rels[rid];if(!rel)return;
  const img=await loadImage(t.zip,rel.target,t.env);if(!img)return;
  withTransform(g,r,()=>drawCropped(g,img,kid(bf,"srcRect"),r.x,r.y,r.w,r.h));
}
async function drawShape(g,node,t,gt){
  const r=rectOf(node,t,gt);
  const sp=kid(node,"spPr");
  const ph=phInfo(node);
  if(r&&sp){
    const geom=attr(path(sp,"prstGeom"),"prst","rect");
    const lnN=kid(sp,"ln");
    let hasFill=kid(sp,"solidFill")||kid(sp,"gradFill")||kid(sp,"blipFill");
    if(!hasFill&&!kid(sp,"noFill")&&ph){ /* placeholders inherit fill from layout/master */
      const l=findPlaceholder(t.lTree,ph)||findPlaceholder(t.mTree,ph);const lsp=l&&kid(l,"spPr");
      if(lsp&&(kid(lsp,"solidFill")||kid(lsp,"gradFill")))hasFill=kid(lsp,"solidFill")||kid(lsp,"gradFill");
    }
    if(hasFill||lnN){
      withTransform(g,r,()=>{
        if(hasFill&&!kid(sp,"noFill")){const holder=hasFill.parentNode===sp?sp:hasFill.parentNode;shapePath(g,geom,r);paintFill(g,holder,t.ctx,t.zip,t.rels,t.env,r.x,r.y,r.w,r.h,0,true);}
        if(lnN&&!kid(lnN,"noFill")){const c=colorOf(kid(lnN,"solidFill"),t.ctx);if(c){g.strokeStyle=css(c);g.lineWidth=Math.max(1,num(lnN,"w",12700)*t.env.K);shapePath(g,geom,r);g.stroke();}}
      });
    }
  }
  // fills are async-capable; make sure image fills finished before text
  const tx=kid(node,"txBody");
  if(tx&&r){const fr=path(node,"style","fontRef");const dc=fr?colorOf(fr,t.ctx):null;await drawText(g,node,tx,r,dc?{...t,defColor:dc}:t,ph);}
}
/* ---------- text ---------- */
function lvlProps(listStyle,lvl){return listStyle?kid(listStyle,`lvl${lvl+1}pPr`):null;}
function styleChain(node,t,ph,lvl){
  const chain=[];
  const tx=kid(node,"txBody");chain.push(lvlProps(kid(tx,"lstStyle"),lvl));
  if(ph){
    const l=findPlaceholder(t.lTree,ph);if(l)chain.push(lvlProps(path(l,"txBody","lstStyle"),lvl));
    const m=findPlaceholder(t.mTree,ph);if(m)chain.push(lvlProps(path(m,"txBody","lstStyle"),lvl));
    const isTitle=ph.type==="title"||ph.type==="ctrTitle";
    const st=t.txStyles?kid(t.txStyles,isTitle?"titleStyle":"bodyStyle"):null;chain.push(lvlProps(st,lvl));
  }else{chain.push(lvlProps(t.txStyles?kid(t.txStyles,"otherStyle"):null,lvl));}
  return chain.filter(Boolean);
}
function pick(chainProps,getter){for(const p of chainProps){const v=getter(p);if(v!==undefined&&v!==null)return v;}return undefined;}
async function drawText(g,node,tx,r,t,ph){
  const paras=kids(tx,"p");if(!paras.length)return;
  const bp=kid(tx,"bodyPr");
  let bpL=bp;if(ph){const l=findPlaceholder(t.lTree,ph)||findPlaceholder(t.mTree,ph);if(l&&!bp?.hasAttribute("anchor")){/* inherit anchor */const lb=path(l,"txBody","bodyPr");if(lb&&lb.hasAttribute("anchor"))bpL=lb;}}
  const K=t.env.K;
  const lIns=(num(bp,"lIns",91440))*K,rIns=(num(bp,"rIns",91440))*K,tIns=(num(bp,"tIns",45720))*K,bIns=(num(bp,"bIns",45720))*K;
  const anchor=attr(bpL,"anchor","t");
  const na=bp?kid(bp,"normAutofit"):null;const fscale=na?num(na,"fontScale",100000)/100000:1;
  const lnSpcRed=na?num(na,"lnSpcReduction",0)/100000:0;
  const wrapOn=attr(bp,"wrap","square")!=="none";
  const boxW=Math.max(10,r.w-lIns-rIns);
  const defSize=ph&&(ph.type==="title"||ph.type==="ctrTitle")?4400:1800;
  const lines=[];let plain="";let isTitle=ph&&(ph.type==="title"||ph.type==="ctrTitle");
  for(const p of paras){
    const ppr=kid(p,"pPr");const lvl=num(ppr,"lvl",0);
    const chain=[ppr,...styleChain(node,t,ph,lvl)].filter(Boolean);
    const algn=pick(chain,x=>x.getAttribute("algn"))||"l";
    const marL=(pick(chain,x=>x.hasAttribute("marL")?num(x,"marL",0):undefined)||0)*K;
    const indent=(pick(chain,x=>x.hasAttribute("indent")?num(x,"indent",0):undefined)||0)*K;
    const noBullet=!!(ppr&&kid(ppr,"buNone"));
    let bullet=null;
    const buChar=pick(chain,x=>kid(x,"buChar"));if(buChar&&!noBullet&&!pick(chain,x=>kid(x,"buNone")?true:undefined))bullet=attr(buChar,"char","•");
    if(pick(chain,x=>kid(x,"buAutoNum"))&&!noBullet&&!bullet)bullet="•";
    const spcPct=pick(chain,x=>{const s=path(x,"lnSpc","spcPct");return s?num(s,"val",100000)/100000:undefined;})||1;
    const spcBef=pick(chain,x=>{const s=path(x,"spcBef","spcPts");return s?num(s,"val",0)/100:undefined;})||0;
    const runs=[];
    const addRun=(rn,text)=>{
      const rpr=kid(rn,"rPr");const rchain=[rpr,...chain.map(c=>kid(c,"defRPr"))].filter(Boolean);
      const sz=(pick(rchain,x=>x.hasAttribute("sz")?num(x,"sz",1800):undefined)||defSize)/100*fscale;
      const bold=pick(rchain,x=>x.hasAttribute("b")?x.getAttribute("b")==="1":undefined)||false;
      const ital=pick(rchain,x=>x.hasAttribute("i")?x.getAttribute("i")==="1":undefined)||false;
      const und=pick(rchain,x=>x.hasAttribute("u")?x.getAttribute("u")!=="none":undefined)||false;
      let color=null;for(const x of (t.defColor?[rpr].filter(Boolean):rchain)){const sf=kid(x,"solidFill");if(sf){color=colorOf(sf,t.ctx);if(color)break;}}
      if(!color)color=t.defColor||{rgb:[0,0,0],alpha:1};
      let face=pick(rchain,x=>{const l=kid(x,"latin");return l?attr(l,"typeface",undefined):undefined;});
      if(face==="+mj-lt")face=t.fonts.major;else if(face==="+mn-lt"||!face)face=t.fonts.minor||"Calibri";
      runs.push({text,sz:sz*t.env.W/(t.env.SW/EMU),bold,ital,und,color:css(color),face});
    };
    for(const rn of Array.from(p.children)){
      if(rn.localName==="r"||rn.localName==="fld"){const tt=kid(rn,"t");if(tt&&tt.textContent!=="")addRun(rn,tt.textContent);}
      else if(rn.localName==="br")runs.push({br:true});
    }
    const ptext=runs.filter(x=>!x.br).map(x=>x.text).join("");plain+=(plain?"\n":"")+ptext;
    lines.push({runs,algn,marL,indent,bullet,spcPct:Math.max(.5,spcPct-lnSpcRed),spcBef:spcBef*t.env.W/(t.env.SW/EMU),defSize:defSize/100*fscale});
  }
  if(plain.trim())t.texts.push({text:plain,title:!!isTitle});
  if(t.silent||!plain.trim()&&!lines.some(l=>l.bullet))return;
  // layout: wrap into visual lines
  const px=r.w; void px;
  const scalePt=t.env.W/(t.env.SW/EMU); // canvas px per point
  const vis=[];
  for(const L of lines){
    const avail=Math.max(20,boxW-L.marL-(L.indent<0?0:L.indent));
    let cur=[],curW=0,first=true;
    const fontOf=s=>`${s.ital?"italic ":""}${s.bold?"bold ":""}${Math.max(4,s.size)}px "${s.face}",Calibri,Arial,sans-serif`;
    const flush=()=>{vis.push({segs:cur,width:curW,L,first});cur=[];curW=0;first=false;};
    const baseSz=(L.runs.find(x=>!x.br)?.sz)||L.defSize*scalePt;
    if(!L.runs.length){vis.push({segs:[],width:0,L,first:true,empty:baseSz});continue;}
    for(const run of L.runs){
      if(run.br){flush();continue;}
      const size=run.sz;const seg={...run,size};g.font=fontOf(seg);
      const tokens=run.text.split(/(\s+)/).filter(x=>x!=="");
      for(const tk of tokens){
        const w=g.measureText(tk).width;
        if(wrapOn&&curW+w>avail&&cur.length&&!/^\s+$/.test(tk)){flush();}
        if(!cur.length&&/^\s+$/.test(tk))continue;
        cur.push({...seg,text:tk,w});curW+=w;
      }
    }
    flush();
  }
  const lineH=v=>{const s=v.segs.length?Math.max(...v.segs.map(x=>x.size)):(v.empty||24);return s*1.2*v.L.spcPct;};
  const totalH=vis.reduce((a,v)=>a+lineH(v)+(v.first?v.L.spcBef:0),0);
  const innerH=r.h-tIns-bIns;
  let y=r.y+tIns;
  if(anchor==="ctr")y=r.y+tIns+(innerH-totalH)/2;else if(anchor==="b")y=r.y+r.h-bIns-totalH;
  withTransform(g,r,()=>{
    g.textBaseline="alphabetic";
    for(const v of vis){
      const lh=lineH(v);y+=(v.first?v.L.spcBef:0);
      const maxSize=v.segs.length?Math.max(...v.segs.map(x=>x.size)):0;
      const base=y+maxSize*1.0+(lh-maxSize*1.2*v.L.spcPct)/2;
      const bw=v.width;
      const left=r.x+lIns+v.L.marL;
      let x0;
      if(v.L.algn==="ctr")x0=r.x+lIns+(boxW-bw)/2;else if(v.L.algn==="r")x0=r.x+r.w-rIns-bw;else x0=left+(v.first&&v.L.indent>0&&!v.L.bullet?v.L.indent:0);
      if(v.first&&v.L.bullet&&v.segs.length){g.font=`${v.segs[0].size}px Arial`;g.fillStyle=v.segs[0].color;g.fillText(v.L.bullet,left+(v.L.indent<0?v.L.indent:0),base);}
      let x=x0;
      for(const s of v.segs){
        g.font=`${s.ital?"italic ":""}${s.bold?"bold ":""}${s.size}px "${s.face}",Calibri,Arial,sans-serif`;g.fillStyle=s.color;g.fillText(s.text,x,base);
        if(s.und){g.fillRect(x,base+s.size*.1,s.w,Math.max(1,s.size*.06));}
        x+=s.w;
      }
      y+=lh;
    }
  });
}
async function drawTable(g,node,t,gt){
  const frame=kid(node,"xfrm");if(!frame)return;
  const off=kid(frame,"off"),ext=kid(frame,"ext");
  let r=applyGroup({x:num(off,"x",0),y:num(off,"y",0),w:num(ext,"cx",0),h:num(ext,"cy",0),rot:0},gt);const K=t.env.K;
  const tbl=node.getElementsByTagNameNS(NS_A,"tbl")[0];if(!tbl)return;
  const cols=kids(kid(tbl,"tblGrid"),"gridCol").map(c=>num(c,"w",0)*K);
  let y=r.y*K;const x0=r.x*K;
  for(const tr of kids(tbl,"tr")){
    const h=num(tr,"h",370840)*K;let x=x0;let ci=0;
    for(const tc of kids(tr,"tc")){
      const w=(cols[ci]||100);const tcpr=kid(tc,"tcPr");
      const c=colorOf(kid(tcpr,"solidFill")?tcpr:null,t.ctx);if(c){g.fillStyle=css(c);g.fillRect(x,y,w,h);}
      g.strokeStyle="rgba(128,128,128,.6)";g.lineWidth=1;g.strokeRect(x,y,w,h);
      const tb=kid(tc,"txBody");if(tb){await drawText(g,{children:[],localName:"sp",getElementsByTagNameNS:()=>[]},tb,{x,y,w,h,rot:0},{...t},null);}
      x+=w;ci++;
    }
    y+=h;
  }
}
window.chordioPptx={render:renderDeck};
})();
