// Page side of the car-parts model: loading, one request at a time, part coordinates and model lookup.
(function (root) {
  'use strict';
  var S = 256, G = 64, PART = { 2: '창문', 3: '바퀴', 4: '라이트', 5: '번호판', 6: '엠블럼' }, MIN = { 2: 14, 3: 12, 4: 5, 5: 4, 6: 2 };
  var worker = null, wait = {}, seq = 0, state = 'idle', ready = null;
  var cv = document.createElement('canvas'); cv.width = cv.height = S;
  var cx = cv.getContext('2d', { willReadFrequently: true });
  function start() {
    if (ready) return ready;
    ready = new Promise(function (res, rej) {
      state = 'loading';
      try { worker = new Worker('ai-worker.js', { type: 'module' }); } catch (e) { state = 'failed'; return rej(e); }
      worker.onerror = function (e) { state = 'failed'; rej(new Error(e.message || 'worker')); };
      worker.onmessage = function (e) {
        var d = e.data;
        if (d.type === 'ready') { state = 'ready'; res(); }
        else if (d.type === 'fail') { state = 'failed'; rej(new Error(d.error)); }
        else if (wait[d.id]) { var w = wait[d.id]; delete wait[d.id]; if (d.error) w[1](new Error(d.error)); else w[0](d); }
      };
    });
    ready.catch(function () { /* callers handle it */ });
    return ready;
  }
  /** Look at the square (x, y, side) of a picture, in its own pixels; parts outside the picture are grey. */
  async function run(src, x, y, side) {
    await start();
    cx.fillStyle = '#7c7c7c'; cx.fillRect(0, 0, S, S);
    var W = src.videoWidth || src.naturalWidth || src.width, H = src.videoHeight || src.naturalHeight || src.height, k = S / side;
    var x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(W, x + side), y1 = Math.min(H, y + side);
    if (x1 > x0 && y1 > y0) cx.drawImage(src, x0, y0, x1 - x0, y1 - y0, (x0 - x) * k, (y0 - y) * k, (x1 - x0) * k, (y1 - y0) * k);
    var im = cx.getImageData(0, 0, S, S), small = new Uint8Array(G * G * 4), r = S / G;
    for (var j = 0; j < G; j++) for (var i = 0; i < G; i++) for (var c = 0; c < 3; c++) {
      var sum = 0;
      for (var v = 0; v < r; v++) for (var u = 0; u < r; u++) sum += im.data[((j * r + v) * S + i * r + u) * 4 + c];
      small[(j * G + i) * 4 + c] = sum / (r * r);
    }
    var id = ++seq, p = new Promise(function (a, b) { wait[id] = [a, b]; });
    worker.postMessage({ id: id, buf: im.data.buffer }, [im.data.buffer]);
    var o = await p;
    for (i = 0; i < G * G; i++) small[i * 4 + 3] = o.body[i];
    o.small = small; o.x = x; o.y = y; o.side = side; o.W = W; o.H = H;
    return o;
  }
  /** Connected areas of each part: name and centre in picture pixels. Also the box round the whole car. */
  function parts(o) {
    var seen = new Uint8Array(G * G), list = [], a = 0, bx = [G, G, -1, -1], k = o.side / G;
    for (var s = 0; s < G * G; s++) {
      var c = o.cls[s];
      if (c === 1) a++;
      if (seen[s] || c === 0) continue;
      var st = [s], n = 0, mx = 0, my = 0, b = [G, G, -1, -1];
      seen[s] = 1;
      while (st.length) {
        var q = st.pop(), x = q % G, y = (q / G) | 0;
        n++; mx += x; my += y; b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
        [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].forEach(function (p) {
          if (p[0] < 0 || p[1] < 0 || p[0] >= G || p[1] >= G) return;
          var t = p[1] * G + p[0];
          if (!seen[t] && o.cls[t] === c) { seen[t] = 1; st.push(t); }
        });
      }
      if (n >= 10 && (c === 1 || c === 2 || c === 3)) { bx[0] = Math.min(bx[0], b[0]); bx[1] = Math.min(bx[1], b[1]); bx[2] = Math.max(bx[2], b[2]); bx[3] = Math.max(bx[3], b[3]); }
      if (PART[c] && n >= MIN[c]) list.push({ c: c, name: PART[c], n: n, x: o.x + (mx / n + 0.5) * k, y: o.y + (my / n + 0.5) * k });
    }
    // windows are above the wheels: a dark patch level with them is a shadow
    var wh = list.filter(function (p) { return p.c === 3; }), low = wh.length ? wh.reduce(function (s, p) { return s + p.y; }, 0) / wh.length : Infinity;
    list = list.filter(function (p) { return p.c !== 2 || p.y < low; });
    list.sort(function (p, q) { return q.n - p.n; });
    var big = list.filter(function (p) { return p.c === 2; })[0];
    list = list.filter(function (p) { return p.c !== 2 || p.n > big.n * 0.12; });
    var cap = { 2: 4, 3: 4, 4: 3, 5: 1, 6: 1 }, used = {};
    list = list.filter(function (p) { used[p.c] = (used[p.c] || 0) + 1; return used[p.c] <= cap[p.c]; });
    return { list: list, body: a / (G * G), box: bx[2] < 0 ? null : { x: o.x + bx[0] * k, y: o.y + bx[1] * k, w: (bx[2] - bx[0] + 1) * k, h: (bx[3] - bx[1] + 1) * k } };
  }
  /** Rank the workbook's cars against an identity vector: [{cars, p}] with the most likely first. */
  function identify(vec) {
    var g = root.WRAP_IDS;
    if (!g) return [];
    var s = g.v.map(function (v) { var d = 0, a = 0; for (var i = 0; i < v.length; i++) { d += v[i] * vec[i]; a += v[i] * v[i]; } return d / Math.sqrt(a); });
    var m = Math.max.apply(null, s), e = s.map(function (x) { return Math.exp((x - m) * g.scale); }), t = e.reduce(function (p, q) { return p + q; }, 0);
    return s.map(function (x, i) { return { sim: x, p: e[i] / t, cars: root.WRAP_CARS.filter(function (c) { return c.img === g.img[i]; }) }; }).sort(function (p, q) { return q.p - p.p; });
  }
  /** Whether the first of a ranking is close enough, and far enough ahead, to be called by name. */
  function sure(r) { var g = root.WRAP_IDS; return !!(r.length && r[0].cars.length && r[0].p > g.p && r[0].sim > g.sim); }
  root.WrapAI = { sure: sure, start: start, run: run, parts: parts, identify: identify, state: function () { return state; }, G: G };
})(window);
