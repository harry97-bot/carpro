// Colour engine for the wrap-film meter. Pure functions, no DOM: the same file runs in the page and in Node tests.
(function (root) {
  'use strict';

  var D50 = [0.9642, 1.0, 0.8249];
  var D65 = [0.95047, 1.0, 1.08883];
  var EPS = 216 / 24389, KAPPA = 24389 / 27;

  function mul(m, v) {
    return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  }
  function mulM(a, b) {
    var r = new Array(9);
    for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++) {
      var s = 0;
      for (var k = 0; k < 3; k++) s += a[i * 3 + k] * b[k * 3 + j];
      r[i * 3 + j] = s;
    }
    return r;
  }
  function inv(m) {
    var a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
    var A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    var s = 1 / (a * A + b * B + c * C);
    return [A * s, (c * h - b * i) * s, (b * f - c * e) * s, B * s, (a * i - c * g) * s, (c * d - a * f) * s, C * s, (b * g - a * h) * s, (a * e - b * d) * s];
  }
  var BRAD = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
  function bradford(src, dst) {
    var s = mul(BRAD, src), d = mul(BRAD, dst);
    return mulM(inv(BRAD), mulM([d[0] / s[0], 0, 0, 0, d[1] / s[1], 0, 0, 0, d[2] / s[2]], BRAD));
  }
  var SRGB_TO_XYZ65 = [0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.0721750, 0.0193339, 0.1191920, 0.9503041];
  var XYZ65_TO_SRGB = [3.2404542, -1.5371385, -0.4985314, -0.9692660, 1.8760108, 0.0415560, 0.0556434, -0.2040259, 1.0572252];
  var D50_TO_D65 = bradford(D50, D65);

  // linear RGB where the white sheet is (1,1,1)  ->  XYZ with that white sitting exactly on D50
  var REL_TO_XYZ50 = (function () {
    var m = mulM(bradford(D65, D50), SRGB_TO_XYZ65);
    var w = mul(m, [1, 1, 1]);
    return mulM([D50[0] / w[0], 0, 0, 0, D50[1] / w[1], 0, 0, 0, D50[2] / w[2]], m);
  })();

  function f(t) { return t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116; }
  function finv(t) { var t3 = t * t * t; return t3 > EPS ? t3 : (116 * t - 16) / KAPPA; }
  function xyzToLab(x) {
    var fx = f(x[0] / D50[0]), fy = f(x[1] / D50[1]), fz = f(x[2] / D50[2]);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }
  function labToXyz(l) {
    var fy = (l[0] + 16) / 116, fx = fy + l[1] / 500, fz = fy - l[2] / 200;
    return [finv(fx) * D50[0], finv(fy) * D50[1], finv(fz) * D50[2]];
  }
  function enc(v) {
    v = v < 0 ? 0 : (v > 1 ? 1 : v);
    return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
  }
  function labToHex(lab) {
    var rgb = mul(XYZ65_TO_SRGB, mul(D50_TO_D65, labToXyz(lab)));
    var s = ((enc(rgb[0]) << 16) | (enc(rgb[1]) << 8) | enc(rgb[2])).toString(16).toUpperCase();
    while (s.length < 6) s = '0' + s;
    return '#' + s;
  }
  var LIN = new Float32Array(256);
  for (var i = 0; i < 256; i++) { var c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }

  /** rel = signal relative to the white sheet per channel; whiteLab = what the sheet really measures. */
  function relToLab(rel, whiteLab) {
    var xyz = mul(REL_TO_XYZ50, rel), wx = labToXyz(whiteLab);
    for (var k = 0; k < 3; k++) { xyz[k] = xyz[k] * wx[k] / D50[k]; if (xyz[k] < 0) xyz[k] = 0; }
    return xyzToLab(xyz);
  }

  function rad(d) { return d * Math.PI / 180; }
  function hp(b, a) { if (b === 0 && a === 0) return 0; var h = Math.atan2(b, a) * 180 / Math.PI; return h < 0 ? h + 360 : h; }
  function deltaE2000(p, q) {
    var l1 = p[0], a1 = p[1], b1 = p[2], l2 = q[0], a2 = q[1], b2 = q[2];
    var c1 = Math.hypot(a1, b1), c2 = Math.hypot(a2, b2), cm7 = Math.pow((c1 + c2) / 2, 7);
    var g = 0.5 * (1 - Math.sqrt(cm7 / (cm7 + 6103515625)));
    var a1p = (1 + g) * a1, a2p = (1 + g) * a2, c1p = Math.hypot(a1p, b1), c2p = Math.hypot(a2p, b2);
    var h1 = hp(b1, a1p), h2 = hp(b2, a2p), dh = 0;
    if (c1p * c2p !== 0) { dh = h2 - h1; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360; }
    var dL = l2 - l1, dC = c2p - c1p, dH = 2 * Math.sqrt(c1p * c2p) * Math.sin(rad(dh / 2));
    var lm = (l1 + l2) / 2, cpm = (c1p + c2p) / 2, hm;
    if (c1p * c2p === 0) hm = h1 + h2;
    else if (Math.abs(h1 - h2) <= 180) hm = (h1 + h2) / 2;
    else if (h1 + h2 < 360) hm = (h1 + h2 + 360) / 2;
    else hm = (h1 + h2 - 360) / 2;
    var t = 1 - 0.17 * Math.cos(rad(hm - 30)) + 0.24 * Math.cos(rad(2 * hm)) + 0.32 * Math.cos(rad(3 * hm + 6)) - 0.20 * Math.cos(rad(4 * hm - 63));
    var dTh = 30 * Math.exp(-Math.pow((hm - 275) / 25, 2)), cpm7 = Math.pow(cpm, 7);
    var rc = 2 * Math.sqrt(cpm7 / (cpm7 + 6103515625));
    var sl = 1 + 0.015 * (lm - 50) * (lm - 50) / Math.sqrt(20 + (lm - 50) * (lm - 50)), sc = 1 + 0.045 * cpm, sh = 1 + 0.015 * cpm * t;
    var rt = -Math.sin(rad(2 * dTh)) * rc, x = dL / sl, y = dC / sc, z = dH / sh;
    return Math.sqrt(x * x + y * y + z * z + rt * y * z);
  }

  /** Lab -> CMYK through an ICC lut16 (mft2) B2A tag, given as raw tag bytes. */
  function IccLut(bytes) {
    function u16(o) { return (bytes[o] << 8) | bytes[o + 1]; }
    var type = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (type !== 'mft2' || bytes[8] !== 3 || bytes[9] !== 4) throw new Error('unsupported LUT');
    var g = bytes[10], nin = u16(48), nout = u16(50), p = 52, k, n;
    var inT = [], outT = [];
    for (k = 0; k < 3; k++) { var a = new Float32Array(nin); for (n = 0; n < nin; n++, p += 2) a[n] = u16(p) / 65535; inT.push(a); }
    var clut = new Float32Array(g * g * g * 4);
    for (n = 0; n < clut.length; n++, p += 2) clut[n] = u16(p) / 65535;
    for (k = 0; k < 4; k++) { var b = new Float32Array(nout); for (n = 0; n < nout; n++, p += 2) b[n] = u16(p) / 65535; outT.push(b); }
    function curve(t, x) {
      if (x <= 0) return t[0];
      if (x >= 1) return t[t.length - 1];
      var pos = x * (t.length - 1), i = Math.floor(pos);
      if (i >= t.length - 1) return t[t.length - 1];
      return t[i] + (t[i + 1] - t[i]) * (pos - i);
    }
    function c01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
    this.labToCmyk = function (lab) {
      // legacy 16-bit Lab encoding of lut16: L 100 -> 0xFF00, a/b 0 -> 0x8000
      var x = curve(inT[0], lab[0] * 652.8 / 65535), y = curve(inT[1], (lab[1] + 128) * 256 / 65535), z = curve(inT[2], (lab[2] + 128) * 256 / 65535);
      var px = c01(x) * (g - 1), py = c01(y) * (g - 1), pz = c01(z) * (g - 1);
      var x0 = Math.min(Math.floor(px), g - 2), y0 = Math.min(Math.floor(py), g - 2), z0 = Math.min(Math.floor(pz), g - 2);
      var rx = px - x0, ry = py - y0, rz = pz - z0, sx = g * g * 4, sy = g * 4, sz = 4, base = x0 * sx + y0 * sy + z0 * sz, out = [];
      for (var c = 0; c < 4; c++) {
        var c000 = clut[base + c], c100 = clut[base + sx + c], c010 = clut[base + sy + c], c001 = clut[base + sz + c];
        var c110 = clut[base + sx + sy + c], c101 = clut[base + sx + sz + c], c011 = clut[base + sy + sz + c], c111 = clut[base + sx + sy + sz + c];
        var c1, c2, c3;
        if (rx >= ry && ry >= rz) { c1 = c100 - c000; c2 = c110 - c100; c3 = c111 - c110; }
        else if (rx >= rz && rz >= ry) { c1 = c100 - c000; c2 = c111 - c101; c3 = c101 - c100; }
        else if (rz >= rx && rx >= ry) { c1 = c101 - c001; c2 = c111 - c101; c3 = c001 - c000; }
        else if (ry >= rx && rx >= rz) { c1 = c110 - c010; c2 = c010 - c000; c3 = c111 - c110; }
        else if (ry >= rz && rz >= rx) { c1 = c111 - c011; c2 = c010 - c000; c3 = c011 - c010; }
        else { c1 = c111 - c011; c2 = c011 - c001; c3 = c001 - c000; }
        out.push(100 * c01(curve(outT[c], c000 + c1 * rx + c2 * ry + c3 * rz)));
      }
      return out;
    };
  }

  /** 8-bit RGBA pixels -> linear RGB floats, plus a mask of clipped pixels. */
  function linearize(rgba, n) {
    var lin = new Float32Array(n * 3), sat = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      var r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
      lin[i * 3] = LIN[r]; lin[i * 3 + 1] = LIN[g]; lin[i * 3 + 2] = LIN[b];
      if (r >= 250 || g >= 250 || b >= 250) sat[i] = 1;
    }
    return { lin: lin, sat: sat };
  }

  /**
   * Splits a region into bands and returns the light-only signal of each, relative to the white sheet.
   * on/off: linear RGB with the phone light on and off (off may be null), flat: light-only image of a
   * white sheet (may be null), roi in pixels. Glare is trimmed: it only ever adds light.
   */
  function measure(on, off, sat, flat, W, H, roi, nSeg, vertical) {
    var x0 = Math.max(0, Math.floor(roi.x0)), y0 = Math.max(0, Math.floor(roi.y0));
    var x1 = Math.min(W, Math.ceil(roi.x1)), y1 = Math.min(H, Math.ceil(roi.y1));
    var segs = [], lists = [], s, c;
    for (s = 0; s < nSeg; s++) { segs.push({ rgb: [0, 0, 0], total: 0, used: 0, saturated: 0 }); lists.push([]); }
    var maxFlat = 0, i;
    if (flat) for (i = 1; i < flat.length; i += 3) if (flat[i] > maxFlat) maxFlat = flat[i];
    for (var y = y0; y < y1; y++) for (var x = x0; x < x1; x++) {
      var t = vertical ? (y - y0 + 0.5) / (y1 - y0) : (x - x0 + 0.5) / (x1 - x0);
      s = Math.min(nSeg - 1, Math.floor(t * nSeg));
      i = y * W + x;
      segs[s].total++;
      if (sat && sat[i]) { segs[s].saturated++; continue; }
      var v = [0, 0, 0], ok = true;
      for (c = 0; c < 3; c++) {
        var d = on[i * 3 + c] - (off ? off[i * 3 + c] : 0);
        if (flat) { var fl = flat[i * 3 + c]; if (flat[i * 3 + 1] < maxFlat * 0.05 || fl <= 0) { ok = false; break; } d /= fl; }
        v[c] = d;
      }
      if (ok) lists[s].push(v);
    }
    for (s = 0; s < nSeg; s++) {
      var l = lists[s];
      if (!l.length) continue;
      var lum = l.map(function (p) { return p[0] + p[1] + p[2]; }).sort(function (a, b) { return a - b; });
      var med = lum[lum.length >> 1];
      var dev = lum.map(function (q) { return Math.abs(q - med); }).sort(function (a, b) { return a - b; });
      var sigma = 1.4826 * dev[dev.length >> 1], eps = 0.02 * Math.abs(med);
      var hi = med + 3 * sigma + eps, lo = med - 4 * sigma - eps, sum = [0, 0, 0], n = 0;
      for (i = 0; i < l.length; i++) {
        var L = l[i][0] + l[i][1] + l[i][2];
        if (L > hi || L < lo) continue;
        sum[0] += l[i][0]; sum[1] += l[i][1]; sum[2] += l[i][2]; n++;
      }
      segs[s].used = n;
      if (n) segs[s].rgb = [sum[0] / n, sum[1] / n, sum[2] / n];
    }
    return segs;
  }

  function at(stops, t) {
    if (stops.length === 1) return stops[0];
    var pos = t * (stops.length - 1), i = Math.min(Math.floor(pos), stops.length - 2), fr = pos - i;
    return [0, 1, 2].map(function (k) { return stops[i][k] + (stops[i + 1][k] - stops[i][k]) * fr; });
  }
  /** Mean CIEDE2000 along two gradients, whichever way round the strip was held. */
  function gradientDistance(a, b) {
    function run(flip) {
      var s = 0;
      for (var k = 0; k < 5; k++) { var t = k / 4; s += deltaE2000(at(a, t), at(b, flip ? 1 - t : t)); }
      return s / 5;
    }
    return Math.min(run(false), run(true));
  }

  function dec(v) { v = v < 0 ? 0 : (v > 1 ? 1 : v); return v; }
  /** Lab -> linear sRGB in 0..1 (clipped), for shaders. */
  function labToLinear(lab) {
    var rgb = mul(XYZ65_TO_SRGB, mul(D50_TO_D65, labToXyz(lab)));
    return [dec(rgb[0]), dec(rgb[1]), dec(rgb[2])];
  }
  /** Flop index from lightness at 15, 45 and 110 degrees off the mirror angle: 0 for a solid colour, 15+ for strong metallics. */
  function flopIndex(l15, l45, l110) {
    var d = l15 - l110;
    if (!(l45 > 0)) return 0;
    return (d < 0 ? -1 : 1) * 2.69 * Math.pow(Math.abs(d), 1.11) / Math.pow(l45, 0.86);
  }
  /**
   * Sparkle of a lit patch from its luminance image: how far the brightest specks stand above the
   * local average, with the camera's own noise taken out, and how many specks there are per 10,000 px.
   */
  function sparkle(lum, w, h) {
    var r = 5, W1 = w + 1, integ = new Float64Array(W1 * (h + 1)), x, y, i;
    for (y = 0; y < h; y++) { var row = 0; for (x = 0; x < w; x++) { row += lum[y * w + x]; integ[(y + 1) * W1 + x + 1] = integ[y * W1 + x + 1] + row; } }
    var hp = new Float32Array(w * h), mean = integ[h * W1 + w] / (w * h);
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      var sum = integ[y1 * W1 + x1] - integ[y0 * W1 + x1] - integ[y1 * W1 + x0] + integ[y0 * W1 + x0];
      hp[y * w + x] = lum[y * w + x] - sum / ((x1 - x0) * (y1 - y0));
    }
    if (!(mean > 1e-4)) return { index: 0, density: 0, noise: 0 };
    var sorted = Float32Array.from(hp).sort();
    var p995 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.995))];
    var med = sorted[sorted.length >> 1];
    var dev = Float32Array.from(hp, function (v) { return Math.abs(v - med); }).sort();
    var sigma = 1.4826 * dev[dev.length >> 1];
    var thr = Math.max(0.5 * p995, 4 * sigma), specks = 0;
    for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
      i = y * w + x;
      var v = hp[i];
      if (v <= thr) continue;
      if (v >= hp[i - 1] && v > hp[i + 1] && v >= hp[i - w] && v > hp[i + w]) specks++;
    }
    return { index: Math.max(0, p995 / mean - 3 * sigma / mean), density: specks * 1e4 / (w * h), noise: sigma / mean };
  }

  // Nominal Lab (D50) of the 24 patches of a ColorChecker Classic made from November 2014 on, row by row from "dark skin".
  var CC24 = [[37.54, 14.37, 14.92], [64.66, 19.27, 17.50], [49.32, -3.82, -22.54], [43.46, -12.74, 22.72], [54.94, 9.61, -24.79], [70.48, -32.26, -0.37],
    [62.73, 35.83, 56.50], [39.43, 10.75, -45.17], [50.57, 48.64, 16.67], [30.10, 22.54, -20.87], [71.77, -24.13, 58.19], [71.51, 18.24, 67.37],
    [28.37, 15.42, -49.80], [54.38, -39.72, 32.27], [42.43, 51.05, 28.62], [81.80, 2.67, 80.41], [50.63, 51.28, -14.12], [49.57, -29.71, -28.32],
    [95.19, -1.03, 2.93], [81.29, -0.57, 0.44], [66.89, -0.75, -0.06], [50.76, -0.13, 0.14], [35.63, -0.46, -0.48], [20.64, 0.07, -0.46]];

  function toneAt(cal, x) {
    var tx = cal.tx, ty = cal.ty, n = tx.length;
    if (x <= tx[0]) return ty[0] + (x - tx[0]) * (ty[1] - ty[0]) / (tx[1] - tx[0]);
    for (var i = 1; i < n; i++) if (x <= tx[i]) return ty[i - 1] + (x - tx[i - 1]) * (ty[i] - ty[i - 1]) / (tx[i] - tx[i - 1]);
    return ty[n - 1] + (x - tx[n - 1]) * (ty[n - 1] - ty[n - 2]) / (tx[n - 1] - tx[n - 2]);
  }
  /** Signal relative to the white sheet -> Lab, through a chart calibration from fitChart. */
  function applyChart(cal, rel) {
    var t = [toneAt(cal, rel[0]), toneAt(cal, rel[1]), toneAt(cal, rel[2])];
    var xyz = mul(cal.M, t);
    for (var k = 0; k < 3; k++) if (xyz[k] < 0) xyz[k] = 0;
    return xyzToLab(xyz);
  }
  /**
   * Calibrate against a 24-patch chart shot with the same light and exposure. rels: the 24 measured signals in
   * chart order. The six greys undo the camera's tone curve; a least-squares 3x3 then maps camera colour to XYZ.
   * Returns the calibration with the colour error (CIEDE2000) it leaves on the chart itself.
   */
  function fitChart(rels, refLabs) {
    refLabs = refLabs || CC24;
    var pts = [], i, k;
    for (i = 18; i < 24; i++) pts.push([(rels[i][0] + rels[i][1] + rels[i][2]) / 3, labToXyz(refLabs[i])[1]]);
    pts.sort(function (a, b) { return a[0] - b[0]; });
    for (i = 1; i < pts.length; i++) if (!(pts[i][0] > pts[i - 1][0] * 1.02) || !(pts[i - 1][0] > 0)) return null; // greys not in order: chart misplaced
    var cal = { tx: [0].concat(pts.map(function (p) { return p[0]; })), ty: [0].concat(pts.map(function (p) { return p[1]; })) };
    var ata = [0, 0, 0, 0, 0, 0, 0, 0, 0], atb = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    var toned = rels.map(function (r) { return [toneAt(cal, r[0]), toneAt(cal, r[1]), toneAt(cal, r[2])]; });
    for (i = 0; i < 24; i++) {
      var xyz = labToXyz(refLabs[i]);
      for (k = 0; k < 3; k++) for (var j = 0; j < 3; j++) { ata[k * 3 + j] += toned[i][k] * toned[i][j]; atb[k * 3 + j] += xyz[k] * toned[i][j]; }
    }
    var det = ata[0] * (ata[4] * ata[8] - ata[5] * ata[7]) - ata[1] * (ata[3] * ata[8] - ata[5] * ata[6]) + ata[2] * (ata[3] * ata[7] - ata[4] * ata[6]);
    if (!(Math.abs(det) > 1e-12)) return null;
    cal.M = mulM(atb, inv(ata));
    var sum = 0, max = 0;
    for (i = 0; i < 24; i++) { var d = deltaE2000(applyChart(cal, rels[i]), refLabs[i]); sum += d; if (d > max) max = d; }
    cal.mean = sum / 24; cal.max = max;
    return cal;
  }
  /** Patch index shown in grid cell (col,row) when the chart is turned by rot quarter-turns clockwise. */
  function chartIndex(col, row, rot) {
    var c, r;
    if (rot === 0) { c = col; r = row; } else if (rot === 1) { c = row; r = 3 - col; } else if (rot === 2) { c = 5 - col; r = 3 - row; } else { c = 5 - row; r = col; }
    return r * 6 + c;
  }

  function b64ToBytes(b64) {
    if (typeof atob === 'function') { var s = atob(b64), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }

  var api = { xyzToLab: xyzToLab, labToXyz: labToXyz, labToHex: labToHex, relToLab: relToLab, deltaE2000: deltaE2000, IccLut: IccLut,
    linearize: linearize, measure: measure, labToLinear: labToLinear, flopIndex: flopIndex, sparkle: sparkle, CC24: CC24, fitChart: fitChart, applyChart: applyChart, chartIndex: chartIndex, gradientDistance: gradientDistance, b64ToBytes: b64ToBytes, LIN: LIN };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WrapEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
