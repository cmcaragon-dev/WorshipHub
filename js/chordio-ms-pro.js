/* Multi-Screen "Pro" layer: Previous/Next bar with progress, "Next up", keyboard shortcuts,
   layout presets, Live (preview-only) mode and a shortcuts sheet. Works only through the page's own buttons. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  window.__chordioMsPro = true; // lets the older v63 shortcuts step aside while Multi-Screen is open
  var PRESET_KEY = 'chordio-ms-preset';
  var PRESETS = {
    balanced: { label: 'Balanced', hint: 'Song list, lyrics and preview in balance', v: null },
    preview:  { label: 'Preview+', hint: 'Bigger screen preview', v: [0.8, 0.85, 2.1] },
    lyrics:   { label: 'Lyrics+',  hint: 'Bigger lyrics column', v: [0.75, 1.9, 1.0] }
  };
  var navbar;

  function isOpen() { return !!$('#multiScreenControl.show'); }
  function parts() { return $$('#multiSectionButtons button'); }
  function partIdx() { return parts().findIndex(function (b) { return b.classList.contains('active'); }); }
  function songs() { return $$('#multiServiceSongList .multi-service-song'); }
  function songIdx() { return songs().findIndex(function (r) { return r.classList.contains('active'); }); }
  function songName(r) { var n = r && r.querySelector('.song-name'); return n ? n.textContent.replace(/^\s*📄\s*/, '').trim() : ''; }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ---------- navigation ---------- */
  function goSong(i, then) {
    var r = songs()[i]; if (!r) return false;
    var changed = songIdx() !== i;
    r.click();
    // A newly chosen song should always start on its first part (or the part the caller asks for).
    then = then || function () { var p = parts(); if (p.length && partIdx() !== 0) p[0].click(); };
    if (changed) { var n = 0, t = setInterval(function () { if (songIdx() === i && parts().length || ++n > 30) { clearInterval(t); if (songIdx() === i) then(); } }, 60); }
    return true;
  }
  function next() {
    var ps = parts(), pi = partIdx();
    if (pi >= 0 && pi < ps.length - 1) { ps[pi + 1].click(); return; }
    if (!goSong(songIdx() + 1)) toast('End of service');
  }
  function prev() {
    var ps = parts(), pi = partIdx();
    if (pi > 0) { ps[pi - 1].click(); return; }
    if (!goSong(songIdx() - 1, function () { var p = parts(); if (p.length) p[p.length - 1].click(); })) toast('Start of service');
  }
  function nextSong() { if (!goSong(songIdx() + 1)) toast('End of service'); }
  function prevSong() { if (!goSong(songIdx() - 1)) toast('Start of service'); }

  /* ---------- UI ---------- */
  var toastTimer;
  function toast(msg) {
    var t = $('#msToast'); if (!t) { t = document.createElement('div'); t.id = 'msToast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('on'); }, 1600);
  }

  function build() {
    var tr = $('#msTransport'); if (!tr || $('#msNavbar')) return;
    navbar = document.createElement('div'); navbar.id = 'msNavbar'; navbar.className = 'ms-navbar';
    navbar.innerHTML =
      '<div class="ms-nav-cluster">' +
        '<button type="button" id="msPrev" class="ms-nav-btn" title="Previous part (←)"><i aria-hidden="true">◀</i><span>Previous</span></button>' +
        '<div class="ms-nav-pos" aria-live="polite"><div class="ms-progress" id="msProgress"></div><b id="msPartPos">—</b><small id="msSongPos">—</small></div>' +
        '<button type="button" id="msNext" class="ms-nav-btn primary" title="Next part (→ or Space)"><span>Next</span><i aria-hidden="true">▶</i></button>' +
      '</div>' +
      '<button type="button" class="ms-nextup" id="msNextUp" title="Go to the next part"><small>Next up</small><strong id="msNextUpText">—</strong></button>' +
      '<div class="ms-view" role="group" aria-label="Layout">' +
        '<span class="ms-view-label">Layout</span>' +
        '<div class="ms-seg" id="msSeg">' +
          Object.keys(PRESETS).map(function (k) { return '<button type="button" data-preset="' + k + '" title="' + PRESETS[k].hint + '">' + PRESETS[k].label + '</button>'; }).join('') +
          '<button type="button" data-preset="live" title="Focus: screen preview only (F). Use the keyboard to move through the song">Focus</button>' +
        '</div>' +
        '<button type="button" class="ms-help-btn" id="msHelpBtn" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">?</button>' +
      '</div>';
    tr.insertAdjacentElement('afterend', navbar);

    $('#msPrev').addEventListener('click', prev);
    $('#msNext').addEventListener('click', next);
    $('#msNextUp').addEventListener('click', next);
    $('#msHelpBtn').addEventListener('click', toggleHelp);
    $('#msSeg').addEventListener('click', function (e) { var b = e.target.closest('button[data-preset]'); if (b) setPreset(b.dataset.preset); });
    sync();
  }

  function sync() {
    if (!navbar) return;
    var ps = parts(), pi = partIdx(), ss = songs(), si = songIdx();
    var pos = $('#msPartPos'), sp = $('#msSongPos'), pr = $('#msProgress'), nu = $('#msNextUpText');
    var label = pi >= 0 && ps[pi] ? ps[pi].textContent.trim() : '—';
    if (pos) pos.textContent = ps.length ? 'Part ' + (pi + 1) + ' of ' + ps.length + ' · ' + label : '—';
    if (sp) sp.textContent = ss.length ? 'Song ' + (si + 1) + ' of ' + ss.length : '—';
    if (pr) {
      var html = ps.map(function (b, i) { return '<i class="' + (i === pi ? 'on' : i < pi ? 'done' : '') + '" data-i="' + i + '" data-k="' + esc(b.dataset.part || '') + '" title="' + esc(b.textContent.trim()) + '"></i>'; }).join('');
      if (pr.dataset.h !== html) { pr.innerHTML = html; pr.dataset.h = html; }
    }
    var txt;
    if (pi >= 0 && pi < ps.length - 1) txt = ps[pi + 1].textContent.trim();
    else if (si >= 0 && si < ss.length - 1) txt = 'Song · ' + songName(ss[si + 1]);
    else txt = 'End of service';
    if (nu) nu.textContent = txt;
    var prevB = $('#msPrev'), nextB = $('#msNext');
    if (prevB) prevB.disabled = !(pi > 0 || si > 0);
    if (nextB) nextB.disabled = !(pi >= 0 && pi < ps.length - 1 || si >= 0 && si < ss.length - 1);
    var act = $('#multiServiceSongList .multi-service-song.active');
    if (act && act.scrollIntoView && !act.__seen) { act.__seen = 1; try { act.scrollIntoView({ block: 'nearest' }); } catch (_) {} }
  }

  /* ---------- layout presets & live mode ---------- */
  function markPreset(name) {
    $$('#msSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.preset === name); });
  }
  function setLive(on) {
    var p = $('#multiScreenControl'); if (!p) return;
    p.classList.toggle('ms-live', !!on);
    if (on) { markPreset('live'); toast('Focus view · press F or Esc to leave'); }
    else markPreset(currentPreset());
    window.dispatchEvent(new Event('resize'));
  }
  function currentPreset() { try { return localStorage.getItem(PRESET_KEY) || 'balanced'; } catch (_) { return 'balanced'; } }
  function setPreset(name) {
    if (name === 'live') { setLive(!$('#multiScreenControl.ms-live')); return; }
    var P = PRESETS[name]; if (!P) return;
    var p = $('#multiScreenControl'); if (p) p.classList.remove('ms-live');
    if (window.chordioMsLayout) window.chordioMsLayout.set(P.v);
    try { localStorage.setItem(PRESET_KEY, name); } catch (_) {}
    markPreset(name);
  }
  window.addEventListener('chordio-ms-layout', function (e) { if (e.detail && e.detail.custom) { markPreset(''); try { localStorage.setItem(PRESET_KEY, 'custom'); } catch (_) {} } else { markPreset('balanced'); try { localStorage.setItem(PRESET_KEY, 'balanced'); } catch (_) {} } });

  /* ---------- shortcuts sheet ---------- */
  var HELP = [
    ['→  /  Space  /  Page Down', 'Next part (moves on to the next song after the last part)'],
    ['←  /  Page Up', 'Previous part'],
    ['↑  ↓', 'Move between the song parts'],
    ['N  /  P', 'Next / previous song'],
    ['1 – 9', 'Jump to song number'],
    ['B', 'Black out all screens'],
    ['L', 'Show only the background (logo)'],
    ['R', 'Restore the words'],
    ['F', 'Focus view (screen preview only) on / off'],
    ['?', 'Show or hide this list']
  ];
  function toggleHelp(force) {
    var h = $('#msHelp');
    if (h) { if (force !== true) h.remove(); return; }
    h = document.createElement('div'); h.id = 'msHelp'; h.className = 'ms-help';
    h.innerHTML = '<div class="ms-help-back" data-x="1"></div><section role="dialog" aria-modal="true" aria-label="Keyboard shortcuts"><header><div><span>MULTI-SCREEN</span><strong>Keyboard shortcuts</strong></div><button type="button" data-x="1" aria-label="Close">✕</button></header><dl>' +
      HELP.map(function (r) { return '<div><dt>' + r[0].split(/\s{2}\/\s{2}/).map(function (k) { return '<kbd>' + esc(k.trim()) + '</kbd>'; }).join('') + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') +
      '</dl><p>Shortcuts are off while you are typing in a text box.</p></section>';
    h.addEventListener('click', function (e) { if (e.target.closest('[data-x]')) h.remove(); });
    document.body.appendChild(h);
  }

  /* ---------- keyboard ---------- */
  document.addEventListener('keydown', function (e) {
    if (!isOpen() || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (t && t.classList && t.classList.contains('ms-splitter')) return;
    if ($('.ms-svc-modal, .multi-add-song-modal.show, #multiAddSongModal.show')) return;
    var k = e.key, handled = true;
    if (k === 'Escape') { if ($('#msHelp')) toggleHelp(); else if ($('#multiScreenControl.ms-live')) setLive(false); else handled = false; }
    else if (k === '?') toggleHelp();
    else if (k === 'ArrowRight' || k === 'PageDown') next();
    else if (k === 'ArrowLeft' || k === 'PageUp') prev();
    else if (k === ' ' && !(t && t.closest && t.closest('button,a,[role=button],[tabindex]'))) next();
    else if (k === 'n' || k === 'N') nextSong();
    else if (k === 'p' || k === 'P') prevSong();
    else if (k === 'f' || k === 'F') setLive(!$('#multiScreenControl.ms-live'));
    else if (/^[1-9]$/.test(k)) { if (!goSong(Number(k) - 1)) toast('No song ' + k); }
    else handled = false;
    if (handled) e.preventDefault();
  });

  /* ---------- keep in sync ---------- */
  function watch(sel, opts) {
    var el = $(sel); if (!el) return;
    new MutationObserver(function () { sync(); }).observe(el, opts);
  }
  function init() {
    build();
    watch('#multiSectionButtons', { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    watch('#multiServiceSongList', { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    var p = $('#multiScreenControl');
    if (p) new MutationObserver(function () { if (!p.classList.contains('show')) { if (p.classList.contains('ms-live')) p.classList.remove('ms-live'); var h = $('#msHelp'); if (h) h.remove(); } else sync(); }).observe(p, { attributes: true, attributeFilter: ['class'] });
    var saved = currentPreset();
    if (PRESETS[saved]) { setTimeout(function () { if (window.chordioMsLayout && PRESETS[saved].v) window.chordioMsLayout.set(PRESETS[saved].v); markPreset(saved); }, 0); }
    else markPreset('');
    setInterval(function () { if (isOpen()) sync(); }, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
