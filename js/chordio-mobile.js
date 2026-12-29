/* CHORDIO mobile layer: bottom navigation (dashboard), song control bar (song page). Phones only (<=820px). */
(function(){
  var mq=window.matchMedia("(max-width:820px)");
  var doc=document.documentElement;
  var path=(location.pathname.split("/").pop()||"index.html").toLowerCase();
  var page=path.indexOf("custom-song")===0?"song":path.indexOf("ministry")===0?"ministry":path.indexOf("settings")===0?"settings":(path===""||path==="index.html")?"index":"";
  if(!page||window.parent!==window)return;
  doc.classList.add("cm-"+page);
  var built=false;
  function $(s){return document.querySelector(s)}
  function el(h){var d=document.createElement("div");d.innerHTML=h.trim();return d.firstChild}
  function click(sel){var b=$(sel);if(b)b.click();return !!b}
  function isAdmin(){return window.__chordioIsAdmin===true}
  function closeSheet(){doc.classList.remove("cm-sheet-open")}

  /* ---------- Dashboard ---------- */
  function buildIndex(){
    var nav=el('<nav class="cm-nav" aria-label="Main">'+
      '<button type="button" data-a="home" class="on"><span class="i">🏠</span>Home</button>'+
      '<button type="button" data-a="songs"><span class="i">🎵</span>Songs</button>'+
      '<button type="button" data-a="add" class="add" aria-label="Add song"><span class="i">＋</span>Add</button>'+
      '<button type="button" data-a="services"><span class="i">📅</span>Services</button>'+
      '<button type="button" data-a="more"><span class="i">☰</span>More</button></nav>');
    var back=el('<div class="cm-sheet-back"></div>');
    var sheet=el('<div class="cm-sheet" role="dialog" aria-label="More"><div class="grab"></div><div class="who">Signed in as<b id="cmWho">—</b></div><div id="cmRows"></div></div>');
    document.body.append(nav,back,sheet);
    back.addEventListener("click",closeSheet);
    nav.addEventListener("click",function(e){
      var b=e.target.closest("button");if(!b)return;var a=b.dataset.a;
      closeSheet();
      nav.querySelectorAll("button").forEach(function(x){x.classList.toggle("on",x===b&&a!=="add"&&a!=="more")});
      if(a==="home"){click(".close-all-songs");click("#closeSongEditor");window.scrollTo({top:0,behavior:"smooth"})}
      else if(a==="songs"){if(typeof window.showAllSongs==="function")window.showAllSongs()}
      else if(a==="add"){click("#addSongBtn")}
      else if(a==="services"){click("#servicePlannerBtn")}
      else if(a==="more"){fillMore();doc.classList.add("cm-sheet-open")}
    });
  }
  function row(icon,title,sub,fn,cls){
    var b=el('<button type="button" class="row'+(cls?" "+cls:"")+'"><span class="i">'+icon+'</span><span>'+title+(sub?'<small>'+sub+'</small>':'')+'</span></button>');
    b.addEventListener("click",function(){closeSheet();setTimeout(fn,60)});return b;
  }
  function fillMore(){
    var box=$("#cmRows");if(!box)return;box.textContent="";
    var n=$("#userName");var w=$("#cmWho");if(w)w.textContent=(n&&n.textContent.trim())||"—";
    box.append(
      row("📱","Phone remote","Control the Multi Screen on your laptop",function(){location.href="remote/index.html"}),
      row("🔗","Import song","From a chord page link",function(){click("#importSongBtn")}),
      row("🎚️","Musician tools","Metronome, tuner and more",function(){var l=$(".cxt-launcher");if(l){l.style.setProperty("display","inline-flex","important");l.click();l.style.removeProperty("display")}}),
      row("⚙️","Settings","Account, permissions, start page",function(){click("#settingsBtn")})
    );
    if(isAdmin())box.append(row("🗓️","Ministry Schedule","Music, Friday service, Prayer meeting",function(){location.href="ministry.html"}));
    var lo=$("#logoutBtn"),li=$("#loginAccountBtn");
    if(lo&&getComputedStyle(lo).display!=="none"||!li)box.append(row("🚪","Log out","",function(){click("#logoutBtn")},"danger"));
    else box.append(row("🔑","Log in","",function(){click("#loginAccountBtn")}));
  }

  /* ---------- Song page ---------- */
  var scrollTimer=null,speed=2;
  function stopScroll(){clearInterval(scrollTimer);scrollTimer=null;doc.classList.remove("cm-scrolling");var b=$("#cmAuto");if(b)b.classList.remove("on")}
  function startScroll(){stopScroll();doc.classList.add("cm-scrolling");var b=$("#cmAuto");if(b)b.classList.add("on");
    scrollTimer=setInterval(function(){var m=document.scrollingElement;if(m.scrollTop+innerHeight>=m.scrollHeight-2){stopScroll();return}window.scrollBy(0,speed*0.5)},30)}
  function buildSong(){
    var bar=el('<div class="cm-songbar" role="toolbar" aria-label="Song controls">'+
      '<button type="button" data-a="back" aria-label="Back">‹<small>Back</small></button>'+
      '<button type="button" data-a="dn" aria-label="Key down">−<small>Key</small></button>'+
      '<button type="button" data-a="up" aria-label="Key up">+<small>Key</small></button>'+
      '<button type="button" data-a="fs" aria-label="Smaller text">A−<small>Text</small></button>'+
      '<button type="button" data-a="fb" aria-label="Bigger text">A+<small>Text</small></button>'+
      '<button type="button" id="cmAuto" data-a="auto" aria-label="Auto scroll">▶<small>Scroll</small></button></div>');
    var sp=el('<div class="cm-speed"><span>Speed</span><input type="range" min="1" max="8" value="2" aria-label="Scroll speed"></div>');
    document.body.append(bar,sp);
    sp.querySelector("input").addEventListener("input",function(e){speed=+e.target.value});
    bar.addEventListener("click",function(e){
      var b=e.target.closest("button");if(!b)return;var a=b.dataset.a;
      if(a==="back"){stopScroll();if(history.length>1&&document.referrer&&document.referrer.indexOf(location.host)>-1)history.back();else if(typeof window.chordioGoHome==="function")window.chordioGoHome();else location.href="index.html?home=1"}
      else if(a==="dn")click("#down");else if(a==="up")click("#up");
      else if(a==="fs")click("#fontDecreaseBtn");else if(a==="fb")click("#fontIncreaseBtn");
      else if(a==="auto"){scrollTimer?stopScroll():startScroll()}
    });
    ["touchstart","wheel"].forEach(function(ev){window.addEventListener(ev,function(e){if(scrollTimer&&!(e.target.closest&&e.target.closest(".cm-songbar,.cm-speed")))stopScroll()},{passive:true})});
    /* keep the screen awake while reading/performing */
    try{if("wakeLock" in navigator){var wl=function(){navigator.wakeLock.request("screen").catch(function(){})};wl();document.addEventListener("visibilitychange",function(){if(!document.hidden)wl()})}}catch(_){}
  }

  function sync(){
    if(!mq.matches||built)return;
    built=true;
    if(page==="index")buildIndex();else if(page==="song")buildSong();
  }
  function ready(){sync();if(mq.addEventListener)mq.addEventListener("change",function(){if(mq.matches)sync()});else if(mq.addListener)mq.addListener(sync)}
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",ready);else ready();
})();
