/* Adds an admin-only "Ministry Schedule" button next to every Settings button on the dashboard. */
(function(){
  let admin=window.__chordioIsAdmin===true;
  function make(){const b=document.createElement("button");b.type="button";b.className="chordio-ministry-link";b.hidden=!admin;if(!admin)b.style.setProperty("display","none","important");b.innerHTML="📅 Ministry Schedule";b.title="Create the monthly team schedule (administrators only)";b.style.cssText="width:100%;margin-top:6px;";b.addEventListener("click",()=>window.location.assign("ministry.html"));return b;}
  function sync(){
    document.querySelectorAll("#settingsBtn").forEach(s=>{
      const next=s.nextElementSibling;
      if(!(next&&next.classList.contains("chordio-ministry-link"))){s.insertAdjacentElement("afterend",make());}
    });
    document.querySelectorAll(".chordio-ministry-link").forEach(b=>{b.hidden=!admin;if(admin)b.style.removeProperty("display");else b.style.setProperty("display","none","important");});
  }
  window.addEventListener("worshiphub:permissions-updated",e=>{admin=!!(e.detail&&e.detail.isAdmin);window.__chordioIsAdmin=admin;sync();});
  document.addEventListener("DOMContentLoaded",sync);
  let n=0;const iv=setInterval(()=>{sync();if(++n>20)clearInterval(iv);},500);
})();
