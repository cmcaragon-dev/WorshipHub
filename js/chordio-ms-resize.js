/* Multi-Screen: drag the dividers to resize Song list | Lyrics | Screen preview.
   Sizes are remembered in this browser. Double-click a divider (or press Home) to reset. */
(function () {
  'use strict';
  var KEY = 'chordio-ms-pane-sizes', MIN = [270, 240, 280];
  var layout, cols, handles = [];

  function load() { try { var v = JSON.parse(localStorage.getItem(KEY)); if (v && v.length === 3) return v; } catch (_) {} return null; }
  function save(v) { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch (_) {} }
  function apply(v) {
    ['1', '2', '3'].forEach(function (n, i) {
      if (v) layout.style.setProperty('--ms-f' + n, v[i] + 'fr'); else layout.style.removeProperty('--ms-f' + n);
    });
  }
  function changed(custom) { window.dispatchEvent(new Event('resize')); window.dispatchEvent(new CustomEvent('chordio-ms-layout', { detail: { custom: !!custom } })); }
  window.chordioMsLayout = { set: function (v) { if (!layout) return; apply(v); save(v); window.dispatchEvent(new Event('resize')); } };
  function widths() { return cols.map(function (c) { return c.getBoundingClientRect().width; }); }

  // move divider i (0 or 1) by dx pixels, only between its two neighbours
  function resize(i, base, dx) {
    var a = base[i], b = base[i + 1], tot = a + b;
    var na = Math.max(MIN[i], Math.min(tot - MIN[i + 1], a + dx));
    var w = base.slice(); w[i] = na; w[i + 1] = tot - na;
    apply(w.map(function (x) { return Math.round(x * 10) / 10; }));
    return w;
  }

  function makeHandle(i) {
    var h = document.createElement('div');
    h.className = 'ms-splitter'; h.tabIndex = 0;
    h.setAttribute('role', 'separator'); h.setAttribute('aria-orientation', 'vertical');
    h.title = i === 0 ? 'Drag to resize Song list / Lyrics (double-click to reset)' : 'Drag to resize Lyrics / Screen preview (double-click to reset)';
    h.addEventListener('pointerdown', function (e) {
      if (e.button) return; e.preventDefault();
      var base = widths(), x0 = e.clientX, last = null;
      h.setPointerCapture(e.pointerId); h.classList.add('dragging'); document.body.classList.add('ms-resizing');
      function mv(ev) { last = resize(i, base, ev.clientX - x0); }
      function up() {
        h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
        h.classList.remove('dragging'); document.body.classList.remove('ms-resizing');
        if (last) { save(last); changed(true); }
      }
      h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    });
    h.addEventListener('dblclick', function () { apply(null); save(null); changed(false); });
    h.addEventListener('keydown', function (e) {
      var d = e.key === 'ArrowLeft' ? -24 : e.key === 'ArrowRight' ? 24 : 0;
      if (e.key === 'Home') { apply(null); save(null); changed(false); e.preventDefault(); return; }
      if (!d) return; e.preventDefault();
      var w = resize(i, widths(), d); save(w); changed(true);
    });
    return h;
  }

  function init() {
    layout = document.querySelector('#multiScreenControl .multi-control-layout');
    if (!layout || layout.classList.contains('ms-resizable')) return;
    var kids = ['.multi-service-column', '.multi-main-panel', '.multi-screen-column'].map(function (s) { return layout.querySelector(':scope > ' + s); });
    if (kids.some(function (k) { return !k; })) return;
    cols = kids;
    handles = [makeHandle(0), makeHandle(1)];
    layout.insertBefore(handles[0], cols[1]);
    layout.insertBefore(handles[1], cols[2]);
    var saved = load(); if (saved) apply(saved);
    layout.classList.add('ms-resizable');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
