// Vehicle tab: pick a model by category or brand, pick a film, and the film is laid over the body as its own layer.
// Each car file is one tall picture made of four panels: photo, body mask, light direction, shading. The mask leaves
// out glass, wheels, emblems, lamps, grilles and number plates, so the layer never covers them.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var F = window.WrapFilms, CARS = window.WRAP_CARS || [], PREF = 'wrapviz.car.v1';
  var CATS = ['경차', '세단', '쿠페', 'SUV', 'RV', '밴', '픽업트럭'];
  var st = { car: null, brand: '전체', cat: '전체', q: '', gloss: 1, light: 0.32, mode: 2 };

  // ---- the layer ----
  var VERT = 'attribute vec2 p; varying vec2 v; void main(){ v = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }';
  var FRAG = [
    'precision highp float;',
    'uniform sampler2D uT; uniform vec3 uC[5]; uniform vec2 uR; uniform float uSp; uniform float uFl; uniform float uG; uniform float uLx; uniform float uMode;',
    'varying vec2 v;',
    'float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }',
    'vec3 lin(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }',
    'vec3 enc(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }',
    'vec3 ramp(float a){',
    '  if (a <= 15.0) return uC[0];',
    '  if (a <= 25.0) return mix(uC[0], uC[1], (a - 15.0) / 10.0);',
    '  if (a <= 45.0) return mix(uC[1], uC[2], (a - 25.0) / 20.0);',
    '  if (a <= 75.0) return mix(uC[2], uC[3], (a - 45.0) / 30.0);',
    '  if (a <= 110.0) return mix(uC[3], uC[4], (a - 75.0) / 35.0);',
    '  return uC[4];',
    '}',
    // panels are stacked top to bottom; stay half a texel inside each so neighbours do not bleed in
    'vec2 at(float k){ return vec2(v.x, (k + clamp(v.y, 0.004, 0.996)) / 4.0); }',
    'void main(){',
    '  vec4 ph = texture2D(uT, at(0.0));',
    '  float m = smoothstep(0.30, 0.70, texture2D(uT, at(1.0)).r);',
    '  float t = texture2D(uT, at(2.0)).r;',
    '  float s = texture2D(uT, at(3.0)).r;',
    '  float al = ph.a;',
    '  if (uMode < 0.5) { gl_FragColor = vec4(ph.rgb * al, al); return; }',
    '  if (uMode < 1.5) { vec3 c = mix(ph.rgb * 0.55, vec3(0.95, 0.27, 0.66) * (0.35 + 0.65 * s), m); gl_FragColor = vec4(c * al, al); return; }',
    // how squarely each spot faces the light: read from the photo, plus the light the viewer slides across
    '  float d = (v.x - uLx) / 0.30;',
    '  float f = clamp(t * 0.72 + 0.34 * exp(-d * d) * (0.35 + 0.65 * t), 0.0, 1.0);',
    '  float a = mix(108.0, 13.0, smoothstep(0.02, 0.98, f));',
    '  vec3 film = ramp(a);',
    '  vec3 col = film * (0.16 + 1.02 * pow(s, 1.25));',
    // flakes glint where the surface faces the light
    '  vec2 px = v * uR;',
    '  vec2 c1 = floor(px / uFl); float h1 = hash(c1);',
    '  vec2 c2 = floor(px / (uFl * 0.5)) + 91.0; float h2 = hash(c2);',
    '  float near = 1.0 - smoothstep(0.0, 0.28, abs(hash(c1 + 17.0) - f));',
    '  float gl = step(0.90, h1) * near * (0.4 + 0.6 * hash(c1 + 5.0));',
    '  col *= 1.0 + uSp * (h2 - 0.5) * 0.55 * f;',
    '  col += (film * 1.5 + 0.12) * gl * uSp * (0.25 + 0.9 * f) * s;',
    // clear coat: a soft bright band following the panels, plus the photo\'s own brightest reflections
    '  float band = exp(-pow((f - 0.90) / mix(0.20, 0.07, uG), 2.0));',
    '  col += vec3(band) * mix(0.02, 0.22, uG) * s;',
    '  col += vec3(smoothstep(0.93, 1.0, s)) * 0.10 * uG;',
    '  vec3 o = mix(lin(ph.rgb), col, m);',
    '  gl_FragColor = vec4(enc(o) * al, al);',
    '}'
  ].join('\n');

  var cv = $('vhCanvas'), gl = null, U = {}, tex = null, ready = false, want = 0;
  function setup() {
    try { gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true }); } catch (e) { gl = null; }
    if (!gl) return false;
    function sh(k, src) { var x = gl.createShader(k); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; }
    var pr = gl.createProgram();
    try { gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); } catch (e) { console.error(e); return false; }
    gl.linkProgram(pr); gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var l = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
    tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]].forEach(function (q) { gl.texParameteri(gl.TEXTURE_2D, q[0], q[1]); });
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    ['uC', 'uR', 'uSp', 'uFl', 'uG', 'uLx', 'uMode'].forEach(function (n) { U[n] = gl.getUniformLocation(pr, n); });
    return true;
  }
  var ok = setup();
  cv.addEventListener('webglcontextlost', function (e) { e.preventDefault(); ready = false; });
  cv.addEventListener('webglcontextrestored', function () { ok = setup(); if (st.car) loadCar(st.car); });

  function draw() {
    if (!ok || !ready) return;
    var f = F.selected(), flat = [];
    F.five(f.hex).forEach(function (c) { flat.push(c[0], c[1], c[2]); });
    gl.viewport(0, 0, cv.width, cv.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform3fv(U.uC, new Float32Array(flat));
    gl.uniform2f(U.uR, cv.width, cv.height);
    gl.uniform1f(U.uSp, (f.sparkle || 0) * (st.gloss < 0.2 ? 0.45 : 1));
    gl.uniform1f(U.uFl, Math.max(1.6, 3.4 - (f.flakes || 80) / 60));
    gl.uniform1f(U.uG, st.gloss); gl.uniform1f(U.uLx, st.light); gl.uniform1f(U.uMode, st.mode);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  var queued = false;
  function redraw() { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; draw(); }); }

  function loadCar(c) {
    var my = ++want, im = new Image();
    $('vhBusy').hidden = false;
    im.onload = function () {
      if (my !== want) return;
      cv.width = c.w * 2; cv.height = c.h * 2;
      cv.style.aspectRatio = c.w + ' / ' + c.h;
      if (ok) { gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im); ready = true; draw(); }
      $('vhBusy').hidden = true;
    };
    im.onerror = function () { if (my === want) { $('vhBusy').hidden = true; $('vhNote').textContent = '차량 이미지를 불러오지 못했습니다. 연결을 확인하고 다시 눌러 주세요.'; } };
    im.src = 'cars/' + c.img + '.webp';
  }

  // ---- list ----
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function spec(c) { return [c.y ? c.y + '년식' : '', c.f, c.t ? '트림 ' + c.t + '종' : ''].filter(Boolean).join(' · '); }
  function hit(c, brand, cat) {
    if (brand !== '전체' && c.b !== brand) return false;
    if (cat !== '전체' && c.c !== cat) return false;
    return !st.q || (c.b + ' ' + c.m).toLowerCase().replace(/\s+/g, '').indexOf(st.q) >= 0;
  }
  function chips(box, names, cur, count, pick) {
    var x = box.scrollLeft;
    box.textContent = '';
    names.forEach(function (n) {
      var b = el('button', null, n), k = el('span', 'num', String(count(n)));
      b.type = 'button'; b.appendChild(k); b.setAttribute('aria-pressed', n === cur ? 'true' : 'false');
      b.addEventListener('click', function () { pick(n); });
      box.appendChild(b);
    });
    box.scrollLeft = x;
  }
  function thumb(c) {
    var w = el('span', 'vthumb'), i = el('span', 'vcrop'), im = el('img');
    i.style.aspectRatio = c.w + ' / ' + c.h; i.style.width = 'min(92%, ' + Math.round(80 * c.w / c.h) + 'px)';
    im.loading = 'lazy'; im.decoding = 'async'; im.alt = ''; im.src = 'cars/' + c.img + '.webp';
    i.appendChild(im); w.appendChild(i);
    return w;
  }
  function renderList() {
    var brands = ['전체'];
    CARS.forEach(function (c) { if (brands.indexOf(c.b) < 0) brands.push(c.b); });
    chips($('vhCats'), ['전체'].concat(CATS), st.cat, function (n) { return CARS.filter(function (c) { return hit(c, st.brand, n); }).length; }, function (n) { st.cat = n; renderList(); });
    chips($('vhBrands'), brands, st.brand, function (n) { return CARS.filter(function (c) { return hit(c, n, st.cat); }).length; }, function (n) { st.brand = n; renderList(); });
    var box = $('vhList'), total = 0;
    box.textContent = '';
    CATS.forEach(function (cat) {
      var list = CARS.filter(function (c) { return c.c === cat && hit(c, st.brand, st.cat); });
      if (!list.length) return;
      total += list.length;
      var h = el('h3', null, cat); h.appendChild(el('span', 'num', list.length + '대'));
      var ul = el('ul');
      list.forEach(function (c) {
        var li = el('li'), b = el('button', 'vcard');
        b.type = 'button'; b.dataset.n = c.n; b.setAttribute('aria-pressed', st.car === c ? 'true' : 'false');
        b.appendChild(thumb(c)); b.appendChild(el('span', 'vb', c.b)); b.appendChild(el('span', 'vm', c.m)); b.appendChild(el('span', 'vs', spec(c)));
        b.addEventListener('click', function () { choose(c); });
        li.appendChild(b); ul.appendChild(li);
      });
      box.appendChild(h); box.appendChild(ul);
    });
    if (!total) box.appendChild(el('p', 'lead', '조건에 맞는 차량이 없습니다. 검색어나 카테고리를 바꿔 보세요.'));
  }
  function choose(c) {
    st.car = c;
    try { localStorage.setItem(PREF, String(c.n)); } catch (e) { /* only a convenience */ }
    $('vhName').textContent = c.b + ' ' + c.m;
    $('vhSpec').textContent = spec(c);
    $('vhNote').textContent = '';
    Array.prototype.forEach.call(document.querySelectorAll('.vcard'), function (b) { b.setAttribute('aria-pressed', b.dataset.n === String(c.n) ? 'true' : 'false'); });
    if (st.mode !== 2) setMode(2);
    loadCar(c);
  }
  function showFilm() {
    var f = F.selected(), box = $('vhHex');
    $('vhFilm').textContent = (f.code ? f.code + ' ' : '') + f.name;
    box.textContent = '';
    F.five(f.hex).forEach(function (c) { var hx = F.toHex(c), d = el('span'), s = el('i'); s.style.background = hx; d.appendChild(s); d.appendChild(el('code', null, hx)); box.appendChild(d); });
    if (st.mode !== 2) setMode(2);
    redraw();
  }
  function setMode(m) {
    st.mode = m;
    [['vhOrig', 0], ['vhMask', 1], ['vhWrap', 2]].forEach(function (p) { $(p[0]).setAttribute('aria-pressed', p[1] === m ? 'true' : 'false'); });
    redraw();
  }
  [['vhOrig', 0], ['vhMask', 1], ['vhWrap', 2]].forEach(function (p) { $(p[0]).addEventListener('click', function () { setMode(p[1]); }); });
  $('vhGloss').addEventListener('change', function () { st.gloss = parseFloat($('vhGloss').value); redraw(); });
  $('vhSearch').addEventListener('input', function () { st.q = $('vhSearch').value.trim().toLowerCase().replace(/\s+/g, ''); renderList(); });

  // slide a finger across the car to move the light
  var hold = false;
  function move(e) { var b = cv.getBoundingClientRect(); st.light = Math.max(-0.1, Math.min(1.1, (e.clientX - b.left) / b.width)); redraw(); }
  cv.addEventListener('pointerdown', function (e) { hold = true; cv.setPointerCapture(e.pointerId); move(e); });
  cv.addEventListener('pointermove', function (e) { if (hold) move(e); });
  ['pointerup', 'pointercancel'].forEach(function (n) { cv.addEventListener(n, function () { hold = false; }); });

  if (!ok) $('vhNote').textContent = '이 기기에서는 그래픽 가속(WebGL)을 쓸 수 없어 랩핑을 입힐 수 없습니다.';
  window.WrapUI.strip($('vhStrip'));
  F.onChange(showFilm);
  renderList(); showFilm();
  var first = null;
  try { var n = localStorage.getItem(PREF); first = CARS.filter(function (c) { return String(c.n) === n; })[0]; } catch (e) { /* ignore */ }
  if (CARS.length) choose(first || CARS.filter(function (c) { return c.m === 'G80'; })[0] || CARS[0]);
  window.WrapVehicles = { choose: function (n) { var c = CARS.filter(function (x) { return x.n === n; })[0]; if (c) choose(c); }, setMode: setMode };
})();
