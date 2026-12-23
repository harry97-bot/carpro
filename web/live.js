// Camera tab: finds the car and its parts in the picture, names the model, and lays the chosen film over the body only.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var F = window.WrapFilms, AI = window.WrapAI, cv = $('lvCanvas'), ov = $('lvMarks'), video = $('lvVideo'), stage = $('lvStage');
  var st = { on: false, stream: null, orig: false, marks: true, crop: [0, 0, 1, 1], roi: null, out: null, parts: null, vec: null, seen: 0, lost: 0, tone: null, gloss: 1, name: '' };

  var VERT = 'attribute vec2 p; varying vec2 v; void main(){ v = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }';
  var FRAG = [
    'precision highp float;',
    'uniform sampler2D uV; uniform sampler2D uM; uniform vec4 uCrop; uniform vec4 uRoi; uniform vec3 uC[5]; uniform vec4 uTone; uniform vec2 uR;',
    'uniform float uOn; uniform float uSp; uniform float uFl; uniform float uG;',
    'varying vec2 v;',
    'const vec3 LW = vec3(0.2126, 0.7152, 0.0722);',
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
    'void main(){',
    '  vec2 uv = uCrop.xy + v * uCrop.zw;',
    '  vec3 src = texture2D(uV, uv).rgb;',
    '  vec2 p = (uv - uRoi.xy) / uRoi.zw;',
    '  float m = 0.0, big = 0.0;',
    '  if (uOn > 0.5 && p.x > 0.0 && p.y > 0.0 && p.x < 1.0 && p.y < 1.0) {',
    // the part map is coarse: weigh its cells by how alike their colour is to this pixel, so edges follow the picture
    '    vec2 g = p * 64.0 - 0.5, b = floor(g + 0.5); float sw = 1e-5, sp = 0.0, sl = 0.0, sg = 1e-5;',
    '    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {',
    '      vec2 q = b + vec2(float(i), float(j)); vec4 k = texture2D(uM, (q + 0.5) / 64.0);',
    '      vec2 d = q - g; float w = exp(-dot(d, d) * 0.9); vec3 e = k.rgb - src; float wc = w * exp(-dot(e, e) * 28.0);',
    '      sw += wc; sp += wc * k.a; sg += w; sl += w * dot(lin(k.rgb), LW);',
    '    }',
    '    m = smoothstep(0.38, 0.62, sp / sw); big = sl / sg;',
    '  }',
    '  if (m < 0.004) { gl_FragColor = vec4(src, 1.0); return; }',
    '  vec3 l = lin(src); float Y = dot(l, LW);',
    // uTone: low, high and exponent that bring this car\'s own paint, white or black, to a common range of shading
    '  float s = pow(clamp(Y / uTone.y, 0.0, 1.25), uTone.z);',
    '  float f = clamp((0.65 * big + 0.35 * Y - uTone.x) / max(uTone.y - uTone.x, 0.004), 0.0, 1.0);',
    '  vec3 film = ramp(mix(108.0, 13.0, smoothstep(0.02, 0.98, f)));',
    '  vec3 col = film * (0.16 + 1.02 * pow(min(s, 1.0), 1.2));',
    '  vec2 c1 = floor(v * uR / uFl); float gl = step(0.92, hash(c1)) * (1.0 - smoothstep(0.0, 0.3, abs(hash(c1 + 17.0) - f)));',
    '  col += (film * 1.5 + 0.1) * gl * uSp * (0.2 + 0.8 * f);',
    '  col += vec3(smoothstep(1.02, 1.25, s)) * mix(0.12, 0.65, uG);',
    '  gl_FragColor = vec4(enc(mix(l, col, m)), 1.0);',
    '}'
  ].join('\n');
  var gl = null, U = {}, tV, tM;
  function setup() {
    try { gl = cv.getContext('webgl', { antialias: false, alpha: false }); } catch (e) { gl = null; }
    if (!gl) return false;
    function sh(k, s) { var x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; }
    var pr = gl.createProgram();
    try { gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); } catch (e) { console.error(e); return false; }
    gl.linkProgram(pr); gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var l = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
    function tx(u, f) { var t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t); [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]].forEach(function (q) { gl.texParameteri(gl.TEXTURE_2D, q[0], q[1]); }); return t; }
    tV = tx(0, gl.LINEAR); tM = tx(1, gl.NEAREST);
    ['uV', 'uM', 'uCrop', 'uRoi', 'uC', 'uTone', 'uR', 'uOn', 'uSp', 'uFl', 'uG'].forEach(function (n) { U[n] = gl.getUniformLocation(pr, n); });
    gl.uniform1i(U.uV, 0); gl.uniform1i(U.uM, 1);
    return true;
  }
  function msg(t) { $('lvMsg').textContent = t; }

  // ---- screen and camera size ----
  function specs() {
    var d = window.devicePixelRatio || 1, a = Math.round(screen.width * d), b = Math.round(screen.height * d), t = st.stream && st.stream.getVideoTracks()[0], s = t ? t.getSettings() : {};
    $('lvSpec').textContent = '화면 ' + a + '×' + b + (video.videoWidth ? ' · 카메라 ' + video.videoWidth + '×' + video.videoHeight + (s.frameRate ? ' · ' + Math.round(s.frameRate) + 'fps' : '') : '');
  }
  function fit() {
    var w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    var d = Math.min(window.devicePixelRatio || 1, 1440 / Math.max(w, h));
    cv.width = Math.round(w * d); cv.height = Math.round(h * d);
    ov.width = Math.round(w * Math.min(window.devicePixelRatio || 1, 2)); ov.height = Math.round(h * Math.min(window.devicePixelRatio || 1, 2));
    if (video.videoWidth) {                              // fill the screen like a camera app; trim what does not fit
      var va = video.videoWidth / video.videoHeight, sa = w / h;
      st.crop = va > sa ? [(1 - sa / va) / 2, 0, sa / va, 1] : [0, (1 - va / sa) / 2, 1, va / sa];
    }
    st.roi = null; specs();
  }
  /** Ask for the camera mode whose shape is closest to this screen, at a size the screen can show. */
  function wanted() {
    var d = window.devicePixelRatio || 1, L = Math.max(stage.clientWidth, stage.clientHeight) * d, long = L > 1500 ? 1920 : 1280;
    return { facingMode: { ideal: 'environment' }, width: { ideal: long }, height: { ideal: Math.round(long * 9 / 16) }, frameRate: { ideal: 30 } };
  }

  // ---- finding the car ----
  function tone(o) {
    var v = [], i, lin = function (c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    for (i = 0; i < o.cls.length; i++) if (o.body[i] > 150) v.push(0.2126 * lin(o.small[i * 4]) + 0.7152 * lin(o.small[i * 4 + 1]) + 0.0722 * lin(o.small[i * 4 + 2]));
    if (v.length < 20) return;
    v.sort(function (a, b) { return a - b; });
    var q = function (p) { return v[Math.floor(p * (v.length - 1))]; }, hi = Math.max(q(0.96), 0.006), md = Math.max(q(0.5), 0.002) / hi;
    var t = [q(0.05), hi, Math.min(2.2, Math.max(0.35, Math.log(0.62) / Math.log(Math.min(0.97, md)))), 0];
    st.tone = st.tone ? st.tone.map(function (a, k) { return a * 0.6 + t[k] * 0.4; }) : t;
  }
  function wide() {
    var W = video.videoWidth, H = video.videoHeight, w = st.crop[2] * W, h = st.crop[3] * H, s = Math.max(w, h) > Math.min(w, h) * 1.35 ? Math.min(w, h) * 1.35 : Math.max(w, h);
    return { x: (st.crop[0] + st.crop[2] / 2) * W - s / 2, y: (st.crop[1] + st.crop[3] / 2) * H - s / 2, s: s };
  }
  async function look() {
    var n = 0;
    while (st.on) {
      if (video.readyState < 2 || document.hidden) { await new Promise(function (r) { setTimeout(r, 120); }); continue; }
      var r = st.roi || wide(), o;
      try { o = await AI.run(video, r.x, r.y, r.s); } catch (e) { msg('인식 엔진이 응답하지 않습니다. 카메라를 껐다가 다시 켜 주세요.'); return; }
      if (!st.on) return;
      var p = AI.parts(o), ok = p.body > 0.035 && p.box;
      if (ok) {
        st.lost = 0; tone(o); st.out = o; st.parts = p.list;
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tM); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, o.small);
        var s = Math.max(p.box.w, p.box.h) * 1.22, t = { x: p.box.x + p.box.w / 2 - s / 2, y: p.box.y + p.box.h / 2 - s / 2, s: s };
        st.roi = st.roi ? { x: st.roi.x * 0.45 + t.x * 0.55, y: st.roi.y * 0.45 + t.y * 0.55, s: st.roi.s * 0.45 + t.s * 0.55 } : t;
        if (++n > 1) name(o.vec);
      } else if (++st.lost >= 3) { st.out = null; st.parts = null; st.roi = null; st.vec = null; st.seen = 0; n = 0; st.name = ''; card(null); msg('차량을 찾는 중입니다. 차 전체가 화면에 들어오게 비춰 주세요.'); }
      else st.roi = null;
      $('lvMs').textContent = Math.round(o.ms) + 'ms';
      marks();
      await new Promise(function (q) { setTimeout(q, 0); });
    }
  }
  function name(v) {
    st.vec = st.vec ? st.vec.map(function (a, i) { return a * 0.8 + v[i] * 0.2; }) : Array.prototype.slice.call(v);
    if (++st.seen % 3) return;
    card(AI.identify(st.vec));
  }
  function title(r) { var c = r.cars; return c.length ? c[0].b + ' ' + c.map(function (x) { return x.m; }).join(' / ') : ''; }
  function card(r) {
    var box = $('lvCard');
    if (!r || !r.length) { box.hidden = true; return; }
    box.hidden = false;
    var sure = AI.sure(r) && st.seen >= 6, alt = $('lvAlt'), key = sure + '|' + r.slice(0, sure ? 1 : 3).map(title).join('|');
    $('lvConf').textContent = sure ? '모델 인식' : '모델 후보 · 맞는 차를 누르세요';
    msg(sure ? '차체에만 랩핑을 입히고 있습니다.' : '차체에 랩핑을 입혔습니다. 모델은 아직 확실하지 않습니다.');
    if (alt.dataset.key === key) return;                  // keep the buttons still while a finger is on them
    alt.dataset.key = key; alt.scrollLeft = 0;
    $('lvName').textContent = sure ? title(r[0]) : ''; $('lvName').hidden = !sure;
    alt.textContent = '';
    r.slice(0, sure ? 1 : 3).forEach(function (q) {
      if (!q.cars.length) return;
      var b = document.createElement('button'); b.type = 'button';
      b.textContent = sure ? '이 차량으로 상세 보기' : title(q);
      b.addEventListener('click', function () { window.WrapVehicles.choose(q.cars[0].n); window.WrapUI.show('car'); });
      alt.appendChild(b);
    });
  }
  function marks() {
    var c = ov.getContext('2d'), W = ov.width, H = ov.height, k = W / Math.max(1, stage.clientWidth);
    c.clearRect(0, 0, W, H);
    if (!st.marks || !st.parts || st.orig) return;
    c.font = '600 ' + 11 * k + 'px Pretendard, sans-serif'; c.textBaseline = 'middle';
    st.parts.forEach(function (p) {
      var x = (p.x / video.videoWidth - st.crop[0]) / st.crop[2] * W, y = (p.y / video.videoHeight - st.crop[1]) / st.crop[3] * H;
      if (x < 0 || y < 0 || x > W || y > H) return;
      c.strokeStyle = '#fff'; c.lineWidth = 1.5 * k; c.beginPath(); c.arc(x, y, 5 * k, 0, 7); c.stroke();
      c.fillStyle = '#1552E0'; c.beginPath(); c.arc(x, y, 3 * k, 0, 7); c.fill();
      var w = c.measureText(p.name).width + 10 * k, lx = Math.min(W - w - 2 * k, x + 9 * k);
      c.fillStyle = 'rgba(11,27,52,.82)'; c.fillRect(lx, y - 9 * k, w, 18 * k); c.fillStyle = '#fff'; c.fillText(p.name, lx + 5 * k, y + 0.5 * k);
    });
  }

  // ---- drawing ----
  function frame() {
    if (!st.on) return;
    if (video.readyState >= 2) {
      gl.viewport(0, 0, cv.width, cv.height);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tV); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
      var f = F.selected(), flat = [], o = st.out, W = video.videoWidth, H = video.videoHeight, d = window.devicePixelRatio || 1;
      F.five(f.hex).forEach(function (c) { flat.push(c[0], c[1], c[2]); });
      gl.uniform4fv(U.uCrop, st.crop); gl.uniform3fv(U.uC, new Float32Array(flat)); gl.uniform2f(U.uR, cv.width, cv.height);
      gl.uniform1f(U.uOn, o && st.tone && !st.orig ? 1 : 0);
      if (o) gl.uniform4f(U.uRoi, o.x / W, o.y / H, o.side / W, o.side / H);
      if (st.tone) gl.uniform4fv(U.uTone, st.tone);
      gl.uniform1f(U.uSp, f.sparkle || 0); gl.uniform1f(U.uFl, Math.max(1.5, d * 0.9)); gl.uniform1f(U.uG, st.gloss);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    window.requestAnimationFrame(frame);
  }
  function stop() {
    st.on = false;
    if (st.stream) st.stream.getTracks().forEach(function (t) { t.stop(); });
    st.stream = null; video.srcObject = null; st.out = st.parts = st.roi = st.vec = st.tone = null; st.seen = 0; st.name = '';
    $('lvStart').textContent = '카메라 켜기'; $('lvHint').hidden = false; card(null); marks(); cv.style.visibility = 'hidden';
  }
  async function start() {
    if (st.on) { stop(); msg('카메라를 껐습니다.'); return; }
    if (!gl && !setup()) { msg('이 기기에서는 그래픽 가속(WebGL)을 쓸 수 없어 카메라 랩핑이 동작하지 않습니다.'); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg('이 브라우저는 카메라를 지원하지 않습니다.'); return; }
    $('lvStart').disabled = true;
    try { st.stream = await navigator.mediaDevices.getUserMedia({ video: wanted(), audio: false }); }
    catch (e) { $('lvStart').disabled = false; msg(e && e.name === 'NotFoundError' ? '카메라를 찾지 못했습니다.' : '카메라를 쓸 수 없습니다. 권한을 허용한 뒤 카메라 켜기를 다시 눌러 주세요.'); return; }
    video.srcObject = st.stream;
    try { await video.play(); } catch (e) { /* frames may still arrive */ }
    for (var i = 0; i < 40 && !video.videoWidth; i++) await new Promise(function (r) { setTimeout(r, 50); });
    st.on = true; $('lvStart').disabled = false; $('lvStart').textContent = '카메라 끄기'; $('lvHint').hidden = true; cv.style.visibility = 'visible';
    fit(); frame();
    msg('인식 엔진을 준비하는 중입니다. 처음 한 번은 몇 초 걸립니다.');
    try { await AI.start(); } catch (e) { msg('인식 엔진을 불러오지 못했습니다. 연결을 확인하고 다시 켜 주세요.'); return; }
    if (st.on) { msg('차 전체가 화면에 들어오게 비춰 주세요.'); look(); }
  }
  $('lvStart').addEventListener('click', start);
  $('lvMarkBtn').addEventListener('click', function () { st.marks = !st.marks; $('lvMarkBtn').setAttribute('aria-pressed', st.marks ? 'true' : 'false'); marks(); });
  var cmp = $('lvCompare'), orig = function (v) { return function () { st.orig = v; marks(); }; };
  cmp.addEventListener('pointerdown', orig(true));
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (n) { cmp.addEventListener(n, orig(false)); });
  $('lvGloss').addEventListener('change', function () { st.gloss = parseFloat($('lvGloss').value); });
  window.WrapUI.strip($('lvStrip'));
  window.addEventListener('resize', function () { if (window.WrapUI.current() === 'live') fit(); });
  video.addEventListener('resize', fit);
  window.addEventListener('wrap:tab', function (e) { if (e.detail !== 'live' && st.on) { stop(); msg('카메라 켜기를 누르면 시작합니다.'); } });
  window.addEventListener('pagehide', stop);
  window.WrapLive = { _st: st };
})();
