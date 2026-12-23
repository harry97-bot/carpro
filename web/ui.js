// Tab bar and the small film picker strip shared by the photo and live tabs.
(function (root) {
  'use strict';
  var TABS = ['car', 'live', 'photo', 'measure', 'catalog'];
  var current = null;
  function show(name) {
    if (TABS.indexOf(name) < 0) name = 'car';
    if (name === current) return;
    current = name;
    TABS.forEach(function (t) {
      document.getElementById('tab-' + t).hidden = t !== name;
      var b = document.querySelector('.tabbar [data-tab="' + t + '"]');
      if (b) b.setAttribute('aria-current', t === name ? 'page' : 'false');
    });
    try { if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name); } catch (e) { /* hash is optional */ }
    root.scrollTo(0, 0);
    root.dispatchEvent(new CustomEvent('wrap:tab', { detail: name }));
    root.dispatchEvent(new Event('resize'));
  }
  Array.prototype.forEach.call(document.querySelectorAll('.tabbar [data-tab]'), function (b) {
    b.addEventListener('click', function () { show(b.dataset.tab); });
  });
  root.addEventListener('hashchange', function () { show(location.hash.replace('#', '')); });

  /** Horizontal row of film chips; the pressed chip follows the shared selection. */
  function strip(el) {
    var F = root.WrapFilms;
    function draw() {
      el.textContent = '';
      var sel = F.key(F.selected());
      F.all().forEach(function (f) {
        var b = document.createElement('button'), sw = document.createElement('i'), nm = document.createElement('span');
        b.type = 'button';
        b.setAttribute('aria-pressed', F.key(f) === sel ? 'true' : 'false');
        sw.style.background = f.hex.length > 1 ? 'linear-gradient(100deg, ' + f.hex.join(', ') + ')' : f.hex[0];
        nm.textContent = f.code ? f.code : f.name;
        b.title = f.name;
        b.appendChild(sw); b.appendChild(nm);
        b.addEventListener('click', function () { F.select(f); });
        el.appendChild(b);
      });
    }
    F.onChange(draw);
    draw();
  }
  root.WrapUI = { show: show, strip: strip, current: function () { return current; } };
  // inside the Android app: show its version and let the owner check for a newer one
  var app = root.CarproApp, up = document.getElementById('appUpdate');
  if (app && up) { up.hidden = false; up.textContent = 'v' + app.version() + ' 업데이트'; up.addEventListener('click', function () { app.checkUpdate(); }); }
  // first paint after every script has registered its listeners
  root.addEventListener('DOMContentLoaded', function () { show(location.hash.replace('#', '') || 'car'); });
})(window);
