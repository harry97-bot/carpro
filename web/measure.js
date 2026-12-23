// Camera control and screen for the wrap-film meter. All colour maths lives in engine.js.
(function () {
  'use strict';
  var E = window.WrapEngine;
  var icc = new E.IccLut(E.b64ToBytes(window.FOGRA39_B2A));
  var $ = function (id) { return document.getElementById(id); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦'];
  var SIZES = [0.6, 1, 1.3], SIZE_NAMES = ['소', '중', '대'];
  var STORE_KEY = 'wrapmeter.saved.v1', PREF_KEY = 'wrapmeter.prefs.v1';

  var stage = $('stage'), video = $('video'), photo = $('photo'), boxS = $('boxSample'), boxW = $('boxWhite');
  var st = {
    mode: 'none',            // none | live | photo
    stream: null, track: null, caps: {}, hasTorch: false,
    lockAdv: {}, locked: false, torchPreview: false,
    flat: null, PW: 300, PH: 400,
    nSeg: 5, vertical: false, sizeIdx: 1, useWhite: false, whiteL: 95,
    s: { cx: 0.5, cy: 0.5 }, w: { cx: 0.2, cy: 0.86 }, c: { cx: 0.5, cy: 0.5 },
    chart: null, chartMode: false, chartTall: false, sparkK: null,
    result: null, busy: false
  };
  var work = document.createElement('canvas'), wctx = null;

  // ---- preferences and saved colours (this browser only) ----
  function loadJson(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function saveJson(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* storage may be unavailable */ } }
  var saved = loadJson(STORE_KEY, []);
  if (!Array.isArray(saved)) saved = [];
  (function () {
    var p = loadJson(PREF_KEY, {});
    if ([1, 3, 5, 7].indexOf(p.nSeg) >= 0) st.nSeg = p.nSeg;
    st.vertical = !!p.vertical;
    if (p.sizeIdx === 0 || p.sizeIdx === 1 || p.sizeIdx === 2) st.sizeIdx = p.sizeIdx;
    st.useWhite = !!p.useWhite;
    if (p.whiteL >= 80 && p.whiteL <= 100) st.whiteL = p.whiteL;
  })();
  function savePrefs() { saveJson(PREF_KEY, { nSeg: st.nSeg, vertical: st.vertical, sizeIdx: st.sizeIdx, useWhite: st.useWhite, whiteL: st.whiteL }); }

  function status(msg) { $('status').textContent = msg; }
  function camMsg(msg) { $('camMsg').textContent = msg || ''; }

  // ---- measuring boxes ----
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function sampleRect() {
    var k = SIZES[st.sizeIdx];
    var w = Math.min((st.vertical ? 0.20 : 0.70) * k, 0.94), h = Math.min((st.vertical ? 0.52 : 0.14) * k, 0.94);
    var cx = clamp(st.s.cx, w / 2 + 0.02, 1 - w / 2 - 0.02), cy = clamp(st.s.cy, h / 2 + 0.02, 1 - h / 2 - 0.02);
    return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
  }
  function whiteRect() {
    var w = 0.18, h = 0.12;
    var cx = clamp(st.w.cx, w / 2 + 0.02, 1 - w / 2 - 0.02), cy = clamp(st.w.cy, h / 2 + 0.02, 1 - h / 2 - 0.02);
    return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
  }
  function place(el, r) {
    el.style.left = (r.x0 * 100) + '%'; el.style.top = (r.y0 * 100) + '%';
    el.style.width = ((r.x1 - r.x0) * 100) + '%'; el.style.height = ((r.y1 - r.y0) * 100) + '%';
  }
  function drawBoxes() {
    place(boxS, sampleRect());
    place(boxW, whiteRect());
    boxW.style.display = st.useWhite ? 'block' : 'none';
    Array.prototype.slice.call(boxS.querySelectorAll('i')).forEach(function (n) { n.remove(); });
    for (var k = 1; k < st.nSeg; k++) {
      var d = document.createElement('i'), pct = (k * 100 / st.nSeg) + '%';
      if (st.vertical) { d.style.left = '0'; d.style.right = '0'; d.style.top = pct; d.style.height = '1px'; }
      else { d.style.top = '0'; d.style.bottom = '0'; d.style.left = pct; d.style.width = '1px'; }
      boxS.appendChild(d);
    }
    $('boxSampleLabel').textContent = st.nSeg > 1 ? '랩핑지 (' + (st.vertical ? '위' : '왼쪽') + '부터 ' + st.nSeg + '구간)' : '랩핑지';
  }
  function draggable(el, pos, redraw) {
    var last = null;
    el.addEventListener('pointerdown', function (e) { last = { x: e.clientX, y: e.clientY }; el.setPointerCapture(e.pointerId); e.preventDefault(); });
    el.addEventListener('pointermove', function (e) {
      if (!last) return;
      var b = stage.getBoundingClientRect();
      pos.cx = clamp(pos.cx + (e.clientX - last.x) / b.width, 0.05, 0.95);
      pos.cy = clamp(pos.cy + (e.clientY - last.y) / b.height, 0.05, 0.95);
      last = { x: e.clientX, y: e.clientY };
      (redraw || drawBoxes)();
    });
    var end = function () { last = null; };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }
  function toPx(r) {
    // keep clear of the box border
    var mx = (r.x1 - r.x0) * 0.06, my = (r.y1 - r.y0) * 0.06;
    return { x0: (r.x0 + mx) * st.PW, y0: (r.y0 + my) * st.PH, x1: (r.x1 - mx) * st.PW, y1: (r.y1 - my) * st.PH };
  }

  // ---- camera ----
  function setWorkSize(w, h) {
    st.PW = 300; st.PH = Math.max(1, Math.round(300 * h / w));
    work.width = st.PW; work.height = st.PH;
    wctx = work.getContext('2d', { willReadFrequently: true });
    stage.style.aspectRatio = w + ' / ' + h;
  }
  function stopCamera() {
    if (st.stream) st.stream.getTracks().forEach(function (t) { t.stop(); });
    st.stream = null; st.track = null; st.flat = null; st.locked = false; st.lockAdv = {}; st.torchPreview = false;
    video.srcObject = null; video.style.display = 'none'; $('live').style.display = 'none';
  }
  async function openStream(constraints) {
    var s = await navigator.mediaDevices.getUserMedia({ video: constraints, audio: false });
    var t = s.getVideoTracks()[0];
    return { stream: s, track: t, caps: t.getCapabilities ? t.getCapabilities() : {} };
  }
  async function startCamera() {
    camMsg('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camMsg('이 브라우저는 카메라를 지원하지 않습니다. 사진으로 측정을 쓰세요.'); return; }
    stopCamera();
    var cam;
    try {
      cam = await openStream({ facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } });
      if (!cam.caps.torch) {
        // phones expose several rear lenses; only some of them drive the light
        var devs = (await navigator.mediaDevices.enumerateDevices()).filter(function (d) { return d.kind === 'videoinput'; });
        var cur = cam.track.getSettings().deviceId;
        for (var i = 0; i < devs.length; i++) {
          if (devs[i].deviceId === cur || /front|user|전면/i.test(devs[i].label)) continue;
          var alt = null;
          try { alt = await openStream({ deviceId: { exact: devs[i].deviceId }, width: { ideal: 1280 }, height: { ideal: 960 } }); } catch (e) { continue; }
          if (alt.caps.torch) { cam.stream.getTracks().forEach(function (t) { t.stop(); }); cam = alt; break; }
          alt.stream.getTracks().forEach(function (t) { t.stop(); });
        }
      }
    } catch (e) {
      if (e && e.name === 'NotFoundError') camMsg('카메라를 찾지 못했습니다. 사진으로 측정을 쓰세요.');
      else camMsg('여기서는 카메라를 쓸 수 없습니다. 방금 권한을 허용했다면 카메라 시작을 한 번 더 누르세요. Claude 모바일 앱 안에서는 카메라가 열리지 않으니 Chrome에서 이 페이지를 열거나 사진으로 측정을 쓰세요.');
      return;
    }
    st.stream = cam.stream; st.track = cam.track; st.caps = cam.caps; st.hasTorch = !!cam.caps.torch;
    video.srcObject = cam.stream;
    try { await video.play(); } catch (e) { /* autoplay refusal: the frame still updates on some browsers */ }
    for (var k = 0; k < 40 && !video.videoWidth; k++) await sleep(50);
    if (!video.videoWidth) { camMsg('카메라 화면을 받지 못했습니다. 다시 시도하세요.'); stopCamera(); return; }
    setWorkSize(video.videoWidth, video.videoHeight);
    st.mode = 'live';
    photo.style.display = 'none'; video.style.display = 'block'; $('stageHint').style.display = 'none'; $('live').style.display = 'flex';
    $('btnCam').textContent = '카메라 다시 시작';
    if (st.hasTorch) status('흰 복사지를 화면 가득 깔고 ① 흰 종이 보정을 누르세요.');
    else { st.useWhite = true; $('useWhite').checked = true; drawBoxes(); status('이 브라우저는 플래시를 켤 수 없습니다. 흰 종이를 파란 박스에 함께 넣고, 밝고 고른 조명에서 ② 측정을 누르세요.'); }
    refreshButtons();
  }
  async function apply(extra) {
    var adv = Object.assign({}, st.lockAdv, extra || {});
    await st.track.applyConstraints({ advanced: [adv] });
  }
  async function torch(on) { if (st.hasTorch) await apply({ torch: !!on }); }

  async function grab(n) {
    var N = st.PW * st.PH, acc = new Float32Array(N * 3), sat = new Uint8Array(N), i;
    for (var k = 0; k < n; k++) {
      wctx.drawImage(video, 0, 0, st.PW, st.PH);
      var r = E.linearize(wctx.getImageData(0, 0, st.PW, st.PH).data, N);
      for (i = 0; i < acc.length; i++) acc[i] += r.lin[i];
      for (i = 0; i < N; i++) sat[i] |= r.sat[i];
      await sleep(70);
    }
    for (i = 0; i < acc.length; i++) acc[i] /= n;
    return { lin: acc, sat: sat };
  }
  function centreLevel(f) {
    var x0 = Math.round(st.PW * 0.3), x1 = Math.round(st.PW * 0.7), y0 = Math.round(st.PH * 0.3), y1 = Math.round(st.PH * 0.7), m = [0, 0, 0], n = 0;
    for (var y = y0; y < y1; y++) for (var x = x0; x < x1; x++) { var i = (y * st.PW + x) * 3; m[0] += f[i]; m[1] += f[i + 1]; m[2] += f[i + 2]; n++; }
    return Math.max(m[0], m[1], m[2]) / n;
  }

  async function calibrate() {
    var caps = st.caps, has = function (k, v) { return caps[k] && caps[k].indexOf && caps[k].indexOf(v) >= 0; };
    st.lockAdv = {}; st.locked = false; st.flat = null;
    var auto = { torch: true };
    if (has('exposureMode', 'continuous')) auto.exposureMode = 'continuous';
    if (has('whiteBalanceMode', 'continuous')) auto.whiteBalanceMode = 'continuous';
    status('보정 중입니다. 흰 종이와 휴대폰을 움직이지 마세요.');
    await apply(auto);
    await sleep(1600);
    var s = st.track.getSettings(), adv = {};
    if (has('exposureMode', 'manual')) {
      adv.exposureMode = 'manual';
      if (caps.exposureTime && s.exposureTime) adv.exposureTime = s.exposureTime;
      if (caps.iso && s.iso) adv.iso = s.iso;
    }
    if (has('whiteBalanceMode', 'manual')) {
      adv.whiteBalanceMode = 'manual';
      if (caps.colorTemperature && s.colorTemperature) adv.colorTemperature = s.colorTemperature;
    }
    if (adv.exposureMode) {
      try {
        st.lockAdv = adv;
        await apply({ torch: true });
        await sleep(500);
        // auto exposure renders a white sheet as mid grey; lift it so dark films still get a clean signal
        if (adv.exposureTime) {
          for (var k = 0; k < 4; k++) {
            var lvl = centreLevel((await grab(2)).lin);
            if (lvl >= 0.42 && lvl <= 0.70) break;
            var t = clamp(adv.exposureTime * 0.56 / Math.max(lvl, 0.02), caps.exposureTime.min, caps.exposureTime.max);
            if (Math.abs(t - adv.exposureTime) < 1e-6) break;
            adv.exposureTime = t;
            await apply({ torch: true });
            await sleep(450);
          }
        }
        st.locked = true;
      } catch (e) { st.lockAdv = {}; st.locked = false; await apply(auto); await sleep(600); }
    }
    await sleep(300);
    var on = await grab(6), satN = 0, i;
    for (i = 0; i < on.sat.length; i++) satN += on.sat[i];
    var flat;
    if (st.locked) {
      await torch(false);
      await sleep(650);
      var off = await grab(6);
      flat = new Float32Array(on.lin.length);
      for (i = 0; i < flat.length; i++) flat[i] = on.lin[i] - off.lin[i];
    } else flat = on.lin;
    await torch(st.torchPreview);
    var lvl2 = centreLevel(flat);
    if (lvl2 < 0.04) { status('플래시 빛이 너무 약하게 잡혔습니다. 휴대폰을 12~18cm로 가까이 두고 다시 보정하세요.'); return; }
    st.flat = flat;
    var note = satN / on.sat.length > 0.02 ? ' 종이 일부가 하얗게 날아갔으니 조금 멀리서 다시 하면 더 정확합니다.' : '';
    if (st.locked) status('보정 완료. 노출을 고정했습니다. 같은 높이와 각도로 랩핑지를 놓고 ② 측정을 누르세요.' + note);
    else { st.useWhite = true; $('useWhite').checked = true; drawBoxes(); savePrefs(); status('보정 완료. 이 브라우저는 노출 고정을 지원하지 않아, 흰 종이를 파란 박스에 함께 넣어야 합니다. 주변 조명은 최대한 어둡게 하세요.' + note); }
  }

  function finish(segs, norm, how) {
    var bad = !norm || norm.some(function (v) { return !(v > 0.02); });
    if (bad) { status('흰 종이 박스에서 값을 읽지 못했습니다. 파란 박스 안에 흰 종이만 들어오게 맞추세요.'); return; }
    var rows = [], warn = 0;
    segs.forEach(function (sg) {
      if (!sg.used) { rows.push(null); return; }
      var rel = [sg.rgb[0] / norm[0], sg.rgb[1] / norm[1], sg.rgb[2] / norm[2]];
      var lab = toLab(rel);
      var cut = 1 - sg.used / sg.total;
      if (cut > 0.25) warn++;
      rows.push({ lab: lab, cmyk: icc.labToCmyk(lab), hex: E.labToHex(lab), cut: cut });
    });
    if (rows.every(function (r) { return !r; })) { status('박스 안이 전부 하얗게 날아갔거나 너무 어둡습니다. 반사점을 피해서 다시 측정하세요.'); return; }
    st.result = { rows: rows, example: false };
    render();
    status('측정 완료 (' + how + ').' + (warn ? ' ⚠ 표시 구간은 반사가 많이 잡혔습니다. 폰을 조금 기울여 다시 재 보세요.' : ''));
  }

  async function capturePair(n) {
    var on, off = null;
    if (st.hasTorch) { await torch(true); await sleep(750); }
    on = await grab(n);
    if (st.locked) { await torch(false); await sleep(650); off = await grab(n); }
    if (st.hasTorch) await torch(st.torchPreview);
    return { on: on, off: off };
  }
  async function measureLive() {
    if (st.hasTorch && !st.flat) { status('먼저 ① 흰 종이 보정을 하세요.'); return; }
    status('측정 중입니다. 움직이지 마세요.');
    var pair = await capturePair(6), on = pair.on, off = pair.off;
    var useW = st.useWhite || !st.locked;
    var segs = E.measure(on.lin, off ? off.lin : null, on.sat, st.flat, st.PW, st.PH, toPx(sampleRect()), st.nSeg, st.vertical);
    var norm = [1, 1, 1];
    if (useW) { var w = E.measure(on.lin, off ? off.lin : null, on.sat, st.flat, st.PW, st.PH, toPx(whiteRect()), 1, false)[0]; norm = w.used ? w.rgb : null; }
    finish(segs, norm, st.locked ? '플래시 켬/끔 차분' : '단일 화면, 흰 종이 기준');
  }
  function measurePhoto() {
    wctx.drawImage(photo, 0, 0, st.PW, st.PH);
    var f = E.linearize(wctx.getImageData(0, 0, st.PW, st.PH).data, st.PW * st.PH);
    var segs = E.measure(f.lin, null, f.sat, null, st.PW, st.PH, toPx(sampleRect()), st.nSeg, st.vertical);
    var w = E.measure(f.lin, null, f.sat, null, st.PW, st.PH, toPx(whiteRect()), 1, false)[0];
    finish(segs, w.used ? w.rgb : null, '사진, 흰 종이 기준');
  }


  // ---- colour chart calibration ----
  var CHART_KEY = 'wrapviz.chart.v1', SPARK_KEY = 'wrapviz.sparkscale.v1', boxC = $('boxChart');
  (function () {
    var c = loadJson(CHART_KEY, null);
    if (c && Array.isArray(c.tx) && Array.isArray(c.ty) && Array.isArray(c.M) && c.M.length === 9 && c.tx.length === c.ty.length && c.tx.length >= 3) st.chart = c;
    var k = loadJson(SPARK_KEY, null);
    if (typeof k === 'number' && k > 0 && isFinite(k)) st.sparkK = k;
  })();
  function toLab(rel) { return st.chart ? E.applyChart(st.chart, rel) : E.relToLab(rel, [st.whiteL, 0, 0]); }
  function chartRect() {
    // a 6 x 4 chart (or 4 x 6 when it stands upright), kept in proportion on the camera picture
    var aspect = st.PW / st.PH, w = st.chartTall ? 0.56 : 0.86, h = w * (st.chartTall ? 1.5 : 2 / 3) * aspect;
    if (h > 0.9) { w *= 0.9 / h; h = 0.9; }
    var cx = clamp(st.c.cx, w / 2 + 0.02, 1 - w / 2 - 0.02), cy = clamp(st.c.cy, h / 2 + 0.02, 1 - h / 2 - 0.02);
    return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
  }
  function drawChartBox() {
    boxC.style.display = st.chartMode ? 'block' : 'none';
    if (!st.chartMode) return;
    place(boxC, chartRect());
    Array.prototype.slice.call(boxC.querySelectorAll('i')).forEach(function (n) { n.remove(); });
    var cols = st.chartTall ? 4 : 6, rows = st.chartTall ? 6 : 4, k, d;
    for (k = 1; k < cols; k++) { d = document.createElement('i'); d.style.top = '0'; d.style.bottom = '0'; d.style.left = (k * 100 / cols) + '%'; d.style.width = '1px'; boxC.appendChild(d); }
    for (k = 1; k < rows; k++) { d = document.createElement('i'); d.style.left = '0'; d.style.right = '0'; d.style.top = (k * 100 / rows) + '%'; d.style.height = '1px'; boxC.appendChild(d); }
  }
  function chartStatus() {
    $('chartInfo').textContent = st.chart
      ? '차트 보정 적용 중 · 차트 24색 재현 오차 평균 ΔE ' + st.chart.mean.toFixed(1) + ', 최대 ' + st.chart.max.toFixed(1)
      : '차트 보정 없음 · 흰 종이 기준으로만 계산합니다.';
    $('btnChart').textContent = st.chartMode ? '차트 촬영' : (st.chart ? '컬러차트 다시 보정' : '컬러차트 보정');
    $('btnChartTall').style.display = st.chartMode ? '' : 'none';
    $('btnChartClear').style.display = st.chart && !st.chartMode ? '' : 'none';
  }
  async function chartStep() {
    if (st.mode !== 'live') { status('컬러차트 보정은 카메라 모드에서 합니다. 카메라 시작을 누르세요.'); return; }
    if (st.hasTorch && !st.flat) { status('먼저 ① 흰 종이 보정을 하세요. 차트 보정은 그다음입니다.'); return; }
    if (!st.chartMode) {
      st.chartMode = true; drawChartBox(); chartStatus();
      status('24색 컬러차트를 흰 종이를 찍던 자리에 놓고, 초록 격자 한 칸에 색 한 칸이 들어오게 맞춘 뒤 차트 촬영을 누르세요.');
      return;
    }
    status('차트를 읽는 중입니다. 움직이지 마세요.');
    var pair = await capturePair(6), off = pair.off ? pair.off.lin : null, r = chartRect();
    var cols = st.chartTall ? 4 : 6, rows = st.chartTall ? 6 : 4, cw = (r.x1 - r.x0) / cols, ch = (r.y1 - r.y0) / rows, cells = [], bad = 0;
    for (var row = 0; row < rows; row++) for (var col = 0; col < cols; col++) {
      // the middle of each cell only, so a slightly loose fit of the grid does not mix neighbours
      var roi = { x0: (r.x0 + (col + 0.3) * cw) * st.PW, y0: (r.y0 + (row + 0.3) * ch) * st.PH, x1: (r.x0 + (col + 0.7) * cw) * st.PW, y1: (r.y0 + (row + 0.7) * ch) * st.PH };
      var sg = E.measure(pair.on.lin, off, pair.on.sat, st.flat, st.PW, st.PH, roi, 1, false)[0];
      if (!sg.used) bad++;
      cells.push({ col: col, row: row, rgb: sg.rgb });
    }
    if (bad > 2) { status('차트 칸 ' + bad + '곳이 하얗게 날아갔거나 읽히지 않았습니다. 반사가 없게 각도를 바꿔 다시 촬영하세요.'); return; }
    var best = null;
    (st.chartTall ? [1, 3] : [0, 2]).forEach(function (rot) {
      var rels = new Array(24);
      cells.forEach(function (c) { rels[E.chartIndex(c.col, c.row, rot)] = c.rgb; });
      var cal = E.fitChart(rels);
      if (cal && (!best || cal.mean < best.mean)) best = cal;
    });
    if (!best) { status('차트를 알아보지 못했습니다. 회색 줄 여섯 칸이 격자에 정확히 들어왔는지, 가로세로가 맞는지 확인하세요.'); return; }
    if (best.mean > 6) { status('차트가 격자와 어긋난 것 같습니다(재현 오차 평균 ΔE ' + best.mean.toFixed(1) + '). 다시 맞춰 촬영하세요. 보정은 저장하지 않았습니다.'); return; }
    st.chart = best; st.chartMode = false;
    saveJson(CHART_KEY, { tx: best.tx, ty: best.ty, M: best.M, mean: best.mean, max: best.max });
    drawChartBox(); chartStatus();
    status('차트 보정을 저장했습니다. 차트 24색을 평균 ΔE ' + best.mean.toFixed(1) + '로 재현합니다. 같은 흰 종이와 같은 높이를 유지하는 동안 유효합니다.');
  }

  // ---- results ----
  function fmt(v, d) { var s = v.toFixed(d); return s === '-0.0' ? '0.0' : s; }
  function resultText() {
    var out = [];
    st.result.rows.forEach(function (r, k) {
      if (!r) { out.push((k + 1) + '\t측정 실패'); return; }
      out.push((r.label || (k + 1)) + '\t' + r.hex + '\tL ' + fmt(r.lab[0], 1) + ' a ' + fmt(r.lab[1], 1) + ' b ' + fmt(r.lab[2], 1) +
        '\tC ' + Math.round(r.cmyk[0]) + ' M ' + Math.round(r.cmyk[1]) + ' Y ' + Math.round(r.cmyk[2]) + ' K ' + Math.round(r.cmyk[3]));
    });
    return out.join('\n');
  }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function labsOf(rows) { return rows.filter(Boolean).map(function (r) { return r.lab; }); }
  function render() {
    var list = $('results');
    list.textContent = '';
    st.result.rows.forEach(function (r, k) {
      var li = el('li'), sw = el('div', 'sw'), body = el('div');
      if (!r) { body.appendChild(el('div', 'cmyk flag', CIRCLED[k] + ' 읽지 못함 (반사 또는 빛 부족)')); li.appendChild(sw); li.appendChild(body); list.appendChild(li); return; }
      sw.style.background = r.hex;
      body.appendChild(el('div', 'cmyk num', (r.label || CIRCLED[k]) + '  ' + r.hex));
      var sub = el('div', 'sub num', 'L ' + fmt(r.lab[0], 1) + '  a ' + fmt(r.lab[1], 1) + '  b ' + fmt(r.lab[2], 1) + '  ·  C ' + Math.round(r.cmyk[0]) + ' M ' + Math.round(r.cmyk[1]) + ' Y ' + Math.round(r.cmyk[2]) + ' K ' + Math.round(r.cmyk[3]));
      if (r.cut > 0.25) sub.appendChild(el('span', 'flag', '  ⚠ 반사 ' + Math.round(r.cut * 100) + '%'));
      body.appendChild(sub);
      li.appendChild(sw); li.appendChild(body); list.appendChild(li);
    });
    $('resTag').textContent = st.result.example ? '예시 데이터' : 'HEX는 sRGB, CMYK는 FOGRA39 기준';
    $('btnSave').disabled = st.result.example || !labsOf(st.result.rows).length;
    renderSaved();
  }
  function renderSaved() {
    var ul = $('saved'), mine = st.result && !st.result.example ? labsOf(st.result.rows) : null;
    ul.textContent = '';
    var items = saved.map(function (s, idx) { return { s: s, idx: idx, d: mine && mine.length ? E.gradientDistance(mine, s.labs) : null }; });
    if (mine && mine.length) items.sort(function (a, b) { return a.d - b.d; });
    items.forEach(function (it) {
      var li = el('li'), strip = el('div', 'strip');
      it.s.labs.forEach(function (l) { var b = el('b'); b.style.background = E.labToHex(l); strip.appendChild(b); });
      li.appendChild(strip);
      li.appendChild(el('span', 'nm', it.s.name));
      if (it.d != null) li.appendChild(el('span', 'num sub', 'ΔE ' + it.d.toFixed(1)));
      var del = el('button', null, '삭제');
      del.type = 'button';
      del.addEventListener('click', function () { saved.splice(it.idx, 1); saveJson(STORE_KEY, saved); renderSaved(); });
      li.appendChild(del);
      ul.appendChild(li);
    });
    $('savedEmpty').style.display = saved.length ? 'none' : 'block';
    var line = '';
    if (items.length && items[0].d != null) {
      var d = items[0].d;
      line = '가장 가까운 저장 색: ' + items[0].s.name + ' (ΔE ' + d.toFixed(1) + (d < 2 ? ', 같은 색으로 볼 수 있는 수준' : d < 5 ? ', 비슷한 색' : ', 다른 색') + ')';
    }
    $('matchLine').textContent = line;
  }

  function refreshButtons() {
    var live = st.mode === 'live', ph = st.mode === 'photo';
    $('btnCal').disabled = st.busy || !(live && st.hasTorch);
    $('btnMeasure').disabled = st.busy || !(live || ph);
    $('btnTorch').disabled = st.busy || !(live && st.hasTorch);
    $('btnTorch').textContent = '조명 미리보기: ' + (st.torchPreview ? '켬' : '끔');
    $('btnDir').textContent = '방향: ' + (st.vertical ? '세로' : '가로');
    $('btnSize').textContent = '박스 크기: ' + SIZE_NAMES[st.sizeIdx];
    $('useWhite').disabled = ph || (live && (!st.hasTorch || (st.flat && !st.locked)));
  }
  async function guarded(fn) {
    if (st.busy) return;
    st.busy = true; refreshButtons();
    try { await fn(); }
    catch (e) { status('카메라 제어에 실패했습니다: ' + (e && e.message ? e.message : e) + ' 카메라를 다시 시작해 보세요.'); }
    st.busy = false; refreshButtons();
  }

  // ---- wiring ----
  $('btnCam').addEventListener('click', function () { guarded(startCamera); });
  $('btnCal').addEventListener('click', function () { guarded(calibrate); });
  $('btnMeasure').addEventListener('click', function () { guarded(async function () { if (st.mode === 'photo') measurePhoto(); else await measureLive(); }); });
  $('btnTorch').addEventListener('click', function () { guarded(async function () { st.torchPreview = !st.torchPreview; await torch(st.torchPreview); }); });
  $('btnDir').addEventListener('click', function () { st.vertical = !st.vertical; savePrefs(); drawBoxes(); refreshButtons(); });
  $('btnSize').addEventListener('click', function () { st.sizeIdx = (st.sizeIdx + 1) % 3; savePrefs(); drawBoxes(); refreshButtons(); });
  $('segCount').addEventListener('change', function () { st.nSeg = parseInt($('segCount').value, 10) || 5; savePrefs(); drawBoxes(); });
  $('useWhite').addEventListener('change', function () { st.useWhite = $('useWhite').checked; savePrefs(); drawBoxes(); });
  $('whiteL').addEventListener('change', function () { var v = parseFloat($('whiteL').value); st.whiteL = v >= 80 && v <= 100 ? v : 95; $('whiteL').value = st.whiteL; savePrefs(); });
  $('btnCopy').addEventListener('click', function () {
    var b = $('btnCopy');
    navigator.clipboard.writeText(resultText()).then(function () { b.textContent = '복사했습니다'; }, function () { b.textContent = '복사하지 못했습니다'; })
      .then(function () { setTimeout(function () { b.textContent = '결과 복사'; }, 1600); });
  });
  $('btnSave').addEventListener('click', function () {
    if (!st.result || st.result.example) return;
    var labs = labsOf(st.result.rows);
    if (!labs.length) return;
    var name = $('saveName').value.trim() || ('색 ' + (saved.length + 1));
    saved.push({ name: name.slice(0, 60), labs: labs.map(function (l) { return l.map(function (v) { return Math.round(v * 100) / 100; }); }), t: Date.now() });
    saveJson(STORE_KEY, saved);
    if (window.WrapFilms) {
      var isSweep = !sweep.example && st.result.rows.length > 0 && !!st.result.rows[0] && !!st.result.rows[0].label;
      var mm = isSweep ? sweepMetrics() : null;
      window.WrapFilms.add({
        name: name.slice(0, 40), type: isSweep && mm.type ? mm.type : '측정 색',
        hex: st.result.rows.filter(Boolean).slice(0, 5).map(function (r) { return r.hex; }),
        sparkle: isSweep ? parseInt($('sparkAdj').value, 10) / 100 : 0,
        flakes: isSweep ? Math.round(40 + 0.9 * parseInt($('grainAdj').value, 10)) : 80
      });
    }
    $('saveName').value = '';
    renderSaved();
  });
  $('fileIn').addEventListener('change', function () {
    var f = $('fileIn').files && $('fileIn').files[0];
    if (!f) return;
    var url = URL.createObjectURL(f);
    photo.onload = function () {
      stopCamera();
      setWorkSize(photo.naturalWidth, photo.naturalHeight);
      st.mode = 'photo'; st.useWhite = true; $('useWhite').checked = true;
      photo.style.display = 'block'; $('stageHint').style.display = 'none';
      drawBoxes(); refreshButtons();
      status('사진 모드입니다. 분홍 박스를 랩핑지에, 파란 박스를 같은 사진 속 흰 종이에 맞추고 ② 측정을 누르세요.');
    };
    photo.onerror = function () { camMsg('이 사진은 열 수 없습니다. JPG나 PNG로 다시 시도하세요.'); };
    photo.src = url;
    $('fileIn').value = '';
  });
  window.addEventListener('pagehide', stopCamera);
  window.addEventListener('wrap:tab', function (e) {
    if (e.detail !== 'measure' && st.mode === 'live') {
      stopCamera(); st.mode = 'none'; st.chartMode = false; drawChartBox(); chartStatus(); refreshButtons();
      $('stageHint').style.display = 'flex'; $('btnCam').textContent = '카메라 시작';
      status('다른 탭으로 이동해 카메라를 껐습니다. 다시 측정하려면 카메라 시작을 누르세요.');
    }
  });
  $('btnChart').addEventListener('click', function () { guarded(chartStep); });
  $('btnChartTall').addEventListener('click', function () { st.chartTall = !st.chartTall; $('btnChartTall').textContent = st.chartTall ? '차트 방향: 세로' : '차트 방향: 가로'; drawChartBox(); });
  $('btnChartClear').addEventListener('click', function () { st.chart = null; try { localStorage.removeItem(CHART_KEY); } catch (e) { /* ignore */ } chartStatus(); status('차트 보정을 지웠습니다.'); });
  draggable(boxC, st.c, drawChartBox);
  $('btnSparkCal').addEventListener('click', function () {
    var known = parseFloat($('sparkRef').value), m = sweepMetrics();
    if (!(known > 0)) { status('기준 필름의 계측기 반짝임 값을 숫자로 넣으세요.'); return; }
    if (!(m.spark > 0.01) || sweep.example) { status('먼저 그 기준 필름을 각도별로 측정하세요. 반짝임이 읽혀야 환산 기준을 잡을 수 있습니다.'); return; }
    st.sparkK = known / m.spark; saveJson(SPARK_KEY, st.sparkK);
    renderSweep();
    status('반짝임 환산 기준을 저장했습니다. 이제부터 기준 필름 대비 값으로 표시합니다.');
  });

  draggable(boxS, st.s);
  draggable(boxW, st.w);
  $('segCount').value = String(st.nSeg);
  $('useWhite').checked = st.useWhite;
  $('whiteL').value = st.whiteL;
  drawBoxes();
  drawChartBox();
  chartStatus();
  refreshButtons();


  // ---- angle sweep for colour-shift films ----
  // The light sits next to the lens, so tilting the phone by t looks at the film 2t away from its mirror
  // reflection: the 15/25/45/75/110 degree set that multi-angle instruments report.
  var ASPEC = [15, 25, 45, 75, 110], PHONE = [8, 12, 22, 38, 55];
  var sweep = { rows: [null, null, null, null, null], idx: 0, example: true, g: null, ref: null, lastEvt: 0, listening: false };
  var viewer = window.WrapViewer ? window.WrapViewer.init($('view3d')) : null;
  var box2 = document.createElement('canvas');
  if (!viewer) { $('view3d').style.display = 'none'; $('viewMsg').textContent = '이 브라우저에서는 3D 미리보기를 그릴 수 없습니다. 아래 색 띠로 확인하세요.'; }

  /** Luminance of the film box at close to camera resolution, for the sparkle analysis. */
  function grabBoxLum() {
    var r = sampleRect(), vw = video.videoWidth, vh = video.videoHeight;
    var sx = r.x0 * vw, sy = r.y0 * vh, sw = (r.x1 - r.x0) * vw, sh = (r.y1 - r.y0) * vh;
    var bw = Math.max(16, Math.min(420, Math.round(sw))), bh = Math.max(16, Math.round(bw * sh / sw));
    box2.width = bw; box2.height = bh;
    var c = box2.getContext('2d', { willReadFrequently: true });
    c.drawImage(video, sx, sy, sw, sh, 0, 0, bw, bh);
    var d = c.getImageData(0, 0, bw, bh).data, lum = new Float32Array(bw * bh);
    for (var i = 0; i < lum.length; i++) lum[i] = 0.2126 * E.LIN[d[i * 4]] + 0.7152 * E.LIN[d[i * 4 + 1]] + 0.0722 * E.LIN[d[i * 4 + 2]];
    return E.sparkle(lum, bw, bh);
  }
  /** Flop, hue travel and sparkle of what has been recorded so far, and what kind of film that suggests. */
  function sweepMetrics() {
    var r = sweep.rows, m = { flop: null, hue: null, spark: 0, density: 0, type: '' };
    if (r[0] && r[2] && r[4]) {
      m.flop = E.flopIndex(r[0].lab[0], r[2].lab[0], r[4].lab[0]);
      m.hue = Math.hypot(r[0].lab[1] - r[4].lab[1], r[0].lab[2] - r[4].lab[2]);
    }
    r.forEach(function (x) { if (x && x.spark && x.spark.index > m.spark) { m.spark = x.spark.index; m.density = x.spark.density; } });
    if (m.flop != null) {
      if (m.hue > 20) m.type = '컬러시프트';
      else if (m.flop > 8) m.type = '메탈릭';
      else if (m.flop > 2.5 || m.spark > 0.08) m.type = '펄 또는 약한 메탈릭';
      else m.type = '솔리드';
    }
    return m;
  }
  function sparkWord(v) { return v < 0.05 ? '없음' : v < 0.15 ? '약' : v < 0.35 ? '중' : '강'; }
  function fiveStops(rows) {
    var labs = rows.map(function (x) { return x.lab; }), out = [];
    for (var i = 0; i < 5; i++) {
      if (labs.length === 1) { out.push(labs[0]); continue; }
      var pos = i / 4 * (labs.length - 1), k = Math.min(Math.floor(pos), labs.length - 2), f = pos - k;
      out.push([0, 1, 2].map(function (c) { return labs[k][c] + (labs[k + 1][c] - labs[k][c]) * f; }));
    }
    return out;
  }
  function viewerParams() { return { sparkle: parseInt($('sparkAdj').value, 10) / 100, flakes: 40 + 1.8 * parseInt($('grainAdj').value, 10) }; }
  function pushViewer() {
    var rows = sweepRows();
    if (!viewer || !rows.length) return;
    var v = viewerParams();
    viewer.set({ cols: fiveStops(rows).map(E.labToLinear), sparkle: v.sparkle, flakes: v.flakes, gloss: 1 });
  }
  function tiltNow() {
    if (!sweep.g || Date.now() - sweep.lastEvt > 1200) return null;
    var g = sweep.g, n = Math.hypot(g[0], g[1], g[2]);
    if (!n) return null;
    if (!sweep.ref) return Math.acos(clamp(Math.abs(g[2]) / n, -1, 1)) * 180 / Math.PI;
    var r = sweep.ref, d = (g[0] * r[0] + g[1] * r[1] + g[2] * r[2]) / (n * Math.hypot(r[0], r[1], r[2]));
    return Math.acos(clamp(d, -1, 1)) * 180 / Math.PI;
  }
  async function startMotion() {
    if (sweep.listening) return;
    sweep.listening = true;
    try { if (window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === 'function') await DeviceMotionEvent.requestPermission(); } catch (e) { /* refused: fall back to judging the angle by eye */ }
    try {
      var perm = window.claude && window.claude.use ? await Promise.race([window.claude.use('permissions'), sleep(1500).then(function () { return null; })]) : null;
      if (perm && perm.request) await perm.request(['motion']);
    } catch (e) { /* same fallback */ }
    window.addEventListener('devicemotion', function (e) {
      var a = e.accelerationIncludingGravity;
      if (!a || a.x == null) return;
      var v = [a.x, a.y, a.z];
      if (!sweep.g) sweep.g = v; else for (var k = 0; k < 3; k++) sweep.g[k] += 0.2 * (v[k] - sweep.g[k]);
      sweep.lastEvt = Date.now();
    });
  }
  function sweepRows() { return sweep.rows.filter(Boolean); }
  function sweepCode() {
    var rows = sweepRows();
    if (!rows.length) return '';
    var hexes = rows.map(function (r) { return r.hex; });
    var stops = hexes.map(function (h, i) { return h + ' ' + (hexes.length === 1 ? 0 : Math.round(i * 100 / (hexes.length - 1))) + '%'; });
    var css = hexes.length === 1 ? 'background: ' + hexes[0] + ';' : 'background: linear-gradient(100deg, ' + stops.join(', ') + ');';
    var m = sweepMetrics(), v = viewerParams();
    var data = { angles: rows.map(function (r) { return parseInt(r.label, 10); }), hex: hexes, sparkle: Math.round(v.sparkle * 100) / 100, flakes: Math.round(v.flakes) };
    if (m.flop != null) { data.flop = Math.round(m.flop * 10) / 10; data.type = m.type; }
    return '/* 정반사 기준 ' + rows.map(function (r) { return r.label; }).join(' / ') + ' */\n' + css + '\n\n' + JSON.stringify(data);
  }
  function setChipShift(f) { $('chipPreview').style.backgroundPosition = (clamp(f, 0, 1) * 100) + '% 0'; }
  function renderSweep() {
    var wrap = $('sweepSteps');
    wrap.textContent = '';
    for (var i = 0; i < 5; i++) {
      var r = sweep.rows[i], c = el('div', 'stepchip' + (i === sweep.idx && !sweep.example ? ' cur' : ''));
      var dot = el('b');
      if (r) dot.style.background = r.hex;
      c.appendChild(dot);
      c.appendChild(el('span', 'num', ASPEC[i] + '°'));
      c.appendChild(el('small', null, '폰 ' + PHONE[i] + '°'));
      wrap.appendChild(c);
    }
    var rows = sweepRows(), hexes = rows.map(function (x) { return x.hex; });
    $('chipPreview').style.backgroundImage = hexes.length > 1 ? 'linear-gradient(100deg, ' + hexes.join(', ') + ')' : 'none';
    $('chipPreview').style.backgroundColor = hexes.length ? hexes[0] : 'transparent';
    var m = sweepMetrics(), bits = [];
    if (m.flop != null) bits.push('플롭 지수 ' + m.flop.toFixed(1), '추정 종류: ' + m.type);
    if (rows.length) bits.push('반짝임 ' + (st.sparkK ? (m.spark * st.sparkK).toFixed(1) + ' (기준 필름 환산)' : sparkWord(m.spark) + ' (보정 전 상대값)') + (m.spark >= 0.05 ? (m.density > 60 ? ' · 입자 고움' : m.density > 20 ? ' · 입자 보통' : ' · 입자 굵음') : ''));
    $('sweepMetrics').textContent = bits.join('  ·  ') || '15°, 45°, 110°를 기록하면 플롭 지수가 나옵니다.';
    pushViewer();
    $('sweepCode').textContent = sweepCode();
    $('sweepTag').textContent = sweep.example ? '예시 데이터' : rows.length + ' / 5 각도 기록';
    $('btnSweepCopy').disabled = sweep.example || !rows.length;
  }
  function resetSweep() { sweep.rows = [null, null, null, null, null]; sweep.idx = 0; sweep.example = false; renderSweep(); }
  async function recordStep() {
    if (st.mode !== 'live') { status('각도별 측정은 카메라 모드에서만 됩니다. 카메라 시작을 누르세요.'); return; }
    if (st.hasTorch && !st.flat) { status('먼저 ① 흰 종이 보정을 하세요.'); return; }
    startMotion();
    if (!st.useWhite) {
      st.useWhite = true; $('useWhite').checked = true; savePrefs(); drawBoxes();
      status('기울이면 닿는 빛의 양이 달라져서 흰 종이가 기준이 됩니다. 필름 바로 옆에 흰 종이를 붙이고 파란 박스를 맞춘 뒤 다시 누르세요.');
      return;
    }
    if (sweep.example) resetSweep();
    if (sweep.idx >= 5) { status('다섯 각도를 모두 기록했습니다. 다시 하려면 처음부터를 누르세요.'); return; }
    status('기록 중입니다. 그 각도 그대로 유지하세요.');
    var tilt = tiltNow();
    st.torchPreview = st.hasTorch;      // keep the light on between steps so the film can be aimed
    if (st.hasTorch) { await torch(true); await sleep(600); }
    var spark = grabBoxLum();
    var pair = await capturePair(4), off = pair.off ? pair.off.lin : null;
    var sg = E.measure(pair.on.lin, off, pair.on.sat, st.flat, st.PW, st.PH, toPx(sampleRect()), 1, false)[0];
    var w = E.measure(pair.on.lin, off, pair.on.sat, st.flat, st.PW, st.PH, toPx(whiteRect()), 1, false)[0];
    if (!w.used || !(Math.min(w.rgb[0], w.rgb[1], w.rgb[2]) > 0.02)) { status('흰 종이 박스에서 빛을 읽지 못했습니다. 너무 기울었거나 흰 종이가 박스를 벗어났습니다.'); return; }
    if (!sg.used) { status('필름 박스가 하얗게 날아갔거나 너무 어둡습니다. 각도를 조금 바꿔 다시 기록하세요.'); return; }
    var lab = toLab([sg.rgb[0] / w.rgb[0], sg.rgb[1] / w.rgb[1], sg.rgb[2] / w.rgb[2]]);
    sweep.rows[sweep.idx] = { lab: lab, cmyk: icc.labToCmyk(lab), hex: E.labToHex(lab), cut: 1 - sg.used / sg.total, label: ASPEC[sweep.idx] + '°', tilt: tilt, spark: spark };
    sweep.idx++;
    var mm = sweepMetrics();
    $('sparkAdj').value = Math.round(clamp(mm.spark / 0.6, 0, 1) * 100);
    $('grainAdj').value = Math.round(clamp((mm.density - 5) / 120, 0, 1) * 100);
    st.result = { rows: sweepRows(), example: false };
    render(); renderSweep();
    status(sweep.idx < 5 ? ASPEC[sweep.idx - 1] + '° 기록 완료. 다음은 폰을 약 ' + PHONE[sweep.idx] + '° 기울여 기록하세요.' : '다섯 각도를 모두 기록했습니다. 아래 코드를 복사하거나 이름을 붙여 저장하세요.');
  }
  setInterval(function () {
    var t = tiltNow(), out = $('tiltNow');
    if (t == null) { out.textContent = sweep.listening ? '기울기 센서를 쓸 수 없습니다. 눈대중으로 목표 각도에 맞추세요.' : '정면 맞춤을 누르면 기울기를 읽기 시작합니다.'; return; }
    var target = sweep.example || sweep.idx >= 5 ? null : PHONE[sweep.idx];
    out.textContent = '지금 기울기 ' + Math.round(t) + '°' + (target == null ? '' : ' · 목표 ' + target + '°' + (Math.abs(t - target) <= 3 ? ' · 지금 기록하세요' : ''));
    setChipShift(t / 60);
    if (viewer) viewer.light(clamp((t - 25) / 40, -1.2, 1.2), 0.45);
  }, 150);
  $('btnZero').addEventListener('click', function () {
    startMotion().then(function () {
      setTimeout(function () {
        if (sweep.g && Date.now() - sweep.lastEvt < 1200) { sweep.ref = sweep.g.slice(); status('지금 자세를 0°로 잡았습니다. 여기서부터 폰을 기울이세요.'); }
        else status('기울기 센서가 응답하지 않습니다. 눈대중으로 각도를 맞춰 기록해도 됩니다.');
      }, 700);
    });
  });
  $('btnRec').addEventListener('click', function () { guarded(recordStep); });
  $('btnSweepReset').addEventListener('click', function () { resetSweep(); status('각도 기록을 비웠습니다. 폰을 약 ' + PHONE[0] + '° 기울여 첫 각도부터 기록하세요.'); });
  $('btnSweepCopy').addEventListener('click', function () {
    var b = $('btnSweepCopy');
    navigator.clipboard.writeText(sweepCode()).then(function () { b.textContent = '복사했습니다'; }, function () { b.textContent = '복사하지 못했습니다'; })
      .then(function () { setTimeout(function () { b.textContent = '코드 복사'; }, 1600); });
  });
  ['sparkAdj', 'grainAdj'].forEach(function (id) { $(id).addEventListener('input', function () { pushViewer(); $('sweepCode').textContent = sweepCode(); }); });
  $('btnShape').addEventListener('click', function () {
    var panel = $('btnShape').dataset.shape !== 'panel';
    $('btnShape').dataset.shape = panel ? 'panel' : 'sphere';
    $('btnShape').textContent = panel ? '모양: 패널' : '모양: 구';
    if (viewer) viewer.shape(panel ? 'panel' : 'sphere');
  });
  $('chipPreview').addEventListener('pointermove', function (e) { var b = $('chipPreview').getBoundingClientRect(); setChipShift((e.clientX - b.left) / b.width); });
  (function () {
    [[40, 48, -58], [37, 30, -60], [42, 4, -46], [52, -22, -28], [58, -34, -10]].forEach(function (lab, i) {
      sweep.rows[i] = { lab: lab, cmyk: icc.labToCmyk(lab), hex: E.labToHex(lab), cut: 0, label: ASPEC[i] + '°', tilt: null, spark: { index: 0.3, density: 70, noise: 0 } };
    });
    renderSweep();
  })();

  // example readings so the list shows what a measurement looks like before the first one
  (function () {
    var a = [52, 68, -8], b = [38, 22, -52], n = st.nSeg, rows = [];
    for (var k = 0; k < n; k++) {
      var t = n === 1 ? 0.5 : k / (n - 1), lab = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      rows.push({ lab: lab, cmyk: icc.labToCmyk(lab), hex: E.labToHex(lab), cut: 0 });
    }
    st.result = { rows: rows, example: true };
    render();
  })();
})();
