// Photo tab: load a picture of a car, mark its body, and see the selected film on it.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var F = window.WrapFilms, canvas = $('phCanvas'), rc = window.WrapRecolor.make(canvas);
  var img = new Image(), loaded = false, mode = 'tap', maskC = document.createElement('canvas'), mctx = maskC.getContext('2d'), painted = false;
  function msg(t) { $('phMsg').textContent = t; }
  if (!rc) { msg('이 기기에서는 그래픽 가속(WebGL)을 쓸 수 없어 사진 입히기가 동작하지 않습니다.'); }

  function film() { var f = F.selected(); if (rc && f) rc.film(F.five(f.hex), f.sparkle || 0); }
  function draw() { if (rc && loaded) { film(); rc.draw(); } }
  function setMode(m) {
    mode = m;
    [['phTap', 'tap'], ['phAdd', 'add'], ['phErase', 'erase']].forEach(function (p) { $(p[0]).setAttribute('aria-pressed', p[1] === m ? 'true' : 'false'); });
  }
  function reset() {
    if (!rc) return;
    rc.clearKeys(); rc.clearMask(); painted = false;
    mctx.fillStyle = '#000'; mctx.fillRect(0, 0, maskC.width, maskC.height);
    draw();
    msg('차체에서 색이 고른 곳을 한두 번 누르세요. 그늘진 곳과 밝은 곳을 하나씩 누르면 더 잘 잡힙니다.');
  }
  $('phFile').addEventListener('change', function () {
    var f = $('phFile').files && $('phFile').files[0];
    if (!f || !rc) return;
    img.onload = function () {
      rc.fit(img.naturalWidth, img.naturalHeight, 1400);
      maskC.width = Math.max(2, canvas.width >> 1); maskC.height = Math.max(2, canvas.height >> 1);
      rc.source(img);
      loaded = true;
      canvas.style.display = 'block'; $('phHint').style.display = 'none';
      reset();
      auto();
    };
    img.onerror = function () { msg('이 사진은 열 수 없습니다. JPG나 PNG로 다시 시도하세요.'); };
    img.src = URL.createObjectURL(f);
    $('phFile').value = '';
  });
  // Find the body with the car-parts model: a look at the whole picture, then a closer one at the car.
  // Red in the mask adds film, green keeps the picture; cell colours sharpen the coarse map along real edges.
  async function auto() {
    var AI = window.WrapAI, my = img.src;
    msg('차체를 찾는 중입니다. 처음 한 번은 몇 초 걸립니다.');
    try {
      var W = img.naturalWidth, H = img.naturalHeight, s = Math.max(W, H);
      var o = await AI.run(img, (W - s) / 2, (H - s) / 2, s), p = AI.parts(o);
      if (p.box) { var b = p.box, t = Math.max(b.w, b.h) * 1.12; o = await AI.run(img, b.x + b.w / 2 - t / 2, b.y + b.h / 2 - t / 2, t); p = AI.parts(o); }
      if (img.src !== my) return;
      if (p.body < 0.02) { msg('차체를 자동으로 찾지 못했습니다. 차체에서 색이 고른 곳을 한두 번 누르거나 브러시로 칠하세요.'); return; }
      var w = maskC.width, h = maskC.height, c2 = document.createElement('canvas'); c2.width = w; c2.height = h;
      var x2 = c2.getContext('2d', { willReadFrequently: true }); x2.drawImage(img, 0, 0, w, h);
      var px = x2.getImageData(0, 0, w, h).data, m = mctx.getImageData(0, 0, w, h), G = AI.G, ys = [];
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
        var gx = ((x + 0.5) / w * W - o.x) / o.side * G - 0.5, gy = ((y + 0.5) / h * H - o.y) / o.side * G - 0.5, i = (y * w + x) * 4;
        if (gx < -0.5 || gy < -0.5 || gx > G - 0.5 || gy > G - 0.5) continue;
        var bx = Math.round(gx), by = Math.round(gy), sw = 1e-6, sp = 0;
        for (var v = -1; v <= 1; v++) for (var u = -1; u <= 1; u++) {
          var q = bx + u, r = by + v;
          if (q < 0 || r < 0 || q >= G || r >= G) continue;
          var k = (r * G + q) * 4, d0 = (o.small[k] - px[i]) / 255, d1 = (o.small[k + 1] - px[i + 1]) / 255, d2 = (o.small[k + 2] - px[i + 2]) / 255;
          var e = Math.exp(-((q - gx) * (q - gx) + (r - gy) * (r - gy)) * 0.9 - (d0 * d0 + d1 * d1 + d2 * d2) * 28);
          sw += e; sp += e * o.small[k + 3];
        }
        var a = Math.max(0, Math.min(1, (sp / sw / 255 - 0.36) / 0.28));
        m.data[i] = Math.round(255 * a); m.data[i + 1] = 0;
        if (a > 0.9 && (x + y) % 7 === 0) { var l = function (z) { z /= 255; return z <= 0.04045 ? z / 12.92 : Math.pow((z + 0.055) / 1.055, 2.4); }; ys.push(0.2126 * l(px[i]) + 0.7152 * l(px[i + 1]) + 0.0722 * l(px[i + 2])); }
      }
      ys.sort(function (f, g) { return f - g; });
      if (ys.length) rc.setRef(ys[ys.length >> 1]);
      mctx.putImageData(m, 0, 0); rc.mask(maskC); painted = true; draw();
      var r1 = AI.identify(o.vec)[0], nm = r1 && r1.p > 0.55 && r1.cars.length ? r1.cars[0].b + ' ' + r1.cars[0].m + '(으)로 보입니다. ' : '';
      msg(nm + '차체를 자동으로 찾아 입혔습니다. 부족하거나 넘친 곳은 브러시로 고치세요.');
    } catch (err) { if (img.src === my) msg('자동 인식을 쓸 수 없습니다. 차체에서 색이 고른 곳을 한두 번 누르거나 브러시로 칠하세요.'); }
  }
  function pos(e) { var b = canvas.getBoundingClientRect(); return { u: (e.clientX - b.left) / b.width, v: (e.clientY - b.top) / b.height }; }
  function brush(p) {
    var r = parseInt($('phBrush').value, 10) / 100 * maskC.width * 0.12 + 3;
    mctx.fillStyle = mode === 'add' ? 'rgb(255,0,0)' : 'rgb(0,255,0)';
    mctx.beginPath(); mctx.arc(p.u * maskC.width, p.v * maskC.height, r, 0, Math.PI * 2); mctx.fill();
    painted = true;
    rc.mask(maskC);
    draw();
  }
  var down = false;
  canvas.addEventListener('pointerdown', function (e) {
    if (!loaded || !rc) return;
    e.preventDefault();
    var p = pos(e);
    if (mode === 'tap') { rc.pick(p.u, p.v); draw(); msg('차체 색 ' + rc.keyCount() + '곳을 기준으로 입혔습니다. 덜 칠해졌으면 범위를 넓히거나 브러시로 더하고, 넘쳤으면 지우세요.'); return; }
    down = true; canvas.setPointerCapture(e.pointerId); brush(p);
  });
  canvas.addEventListener('pointermove', function (e) { if (down) brush(pos(e)); });
  ['pointerup', 'pointercancel'].forEach(function (n) { canvas.addEventListener(n, function () { down = false; }); });
  $('phTap').addEventListener('click', function () { setMode('tap'); });
  $('phAdd').addEventListener('click', function () { setMode('add'); });
  $('phErase').addEventListener('click', function () { setMode('erase'); });
  $('phTol').addEventListener('input', function () { if (rc) { rc.setTol(0.03 + parseInt($('phTol').value, 10) / 100 * 0.22); draw(); } });
  $('phReset').addEventListener('click', reset);
  var cmp = $('phCompare');
  function showOrig(v) { if (rc) { rc.setOn(!v); draw(); } }
  cmp.addEventListener('pointerdown', function () { showOrig(true); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (n) { cmp.addEventListener(n, function () { showOrig(false); }); });
  cmp.addEventListener('keydown', function (e) { if (e.key === ' ' || e.key === 'Enter') showOrig(true); });
  cmp.addEventListener('keyup', function () { showOrig(false); });
  if (rc) rc.setTol(0.03 + parseInt($('phTol').value, 10) / 100 * 0.22);
  window.WrapUI.strip($('phStrip'));
  F.onChange(draw);
  window.WrapPhoto = { _debug: function () { return { loaded: loaded, keys: rc ? rc.keyCount() : 0, painted: painted }; } };
})();
