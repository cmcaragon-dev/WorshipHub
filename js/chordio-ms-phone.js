/* Phone layout for the Multi Screen: bottom tabs and Previous / Next / Black bar.
   Styles live in css/chordio-ms-phone.css and only apply up to 820px wide. */
(function () {
  'use strict';
  var tries = 0;
  function build() {
    var root = document.getElementById('multiScreenControl');
    var shell = root && root.querySelector('.multi-screen-shell');
    if (!shell || !root.classList.contains('ew')) { if (++tries < 120) setTimeout(build, 250); return; }
    var bar = document.createElement('div');
    bar.id = 'msPhoneBar';
    bar.innerHTML =
      '<div><button type="button" data-do="prev">◀ Prev</button><button type="button" data-do="black">Black</button>' +
      '<button type="button" data-do="show">Show</button><button type="button" data-do="next">Next ▶</button></div>' +
      '<nav aria-label="Multi Screen panels"><button type="button" data-tab="songs">Songs</button><button type="button" data-tab="lyrics">Lyrics</button>' +
      '<button type="button" data-tab="screens">Screens</button><button type="button" data-tab="library">Library</button></nav>';
    shell.appendChild(bar);
    var targets = { prev: '#msPrev', next: '#msNext', black: '#multiBlackAll', show: '[data-ms-black="off"]' };
    function show(tab) {
      root.dataset.phone = tab;
      bar.querySelectorAll('[data-tab]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.tab === tab)); });
      window.dispatchEvent(new Event('resize'));
    }
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.tab) show(b.dataset.tab);
      else { var t = document.querySelector(targets[b.dataset.do]); if (t) t.click(); }
    });
    show('lyrics');
  }
  build();
})();
