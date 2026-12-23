// three.js stage for previewing wrap films on a car. The car is an original, generic mid-engine shape built from
// lofted cross-sections (no real model's design); swap buildCar() for a loaded GLB when a licensed model is available.
// Paint is a custom shader: it looks up the film's colour at each angle off the mirror reflection (15/25/45/75/110
// degrees), per light, then adds clear-coat reflection and flake sparkle.
(function (root) {
  'use strict';

  var VERT = [
    'varying vec3 vN; varying vec3 vW; varying vec3 vO;',
    'void main(){',
    '  vO = position;',
    '  vec4 w = modelMatrix * vec4(position, 1.0);',
    '  vW = w.xyz;',
    '  vN = normalize(mat3(modelMatrix) * normal);',
    '  gl_Position = projectionMatrix * viewMatrix * w;',
    '}'
  ].join('\n');

  var FRAG = [
    'precision highp float;',
    'uniform vec3 uCols[5];',
    'uniform vec3 uL[3];',
    'uniform float uI[3];',
    'uniform float uSparkle; uniform float uFlakes; uniform float uGloss;',
    'varying vec3 vN; varying vec3 vW; varying vec3 vO;',
    'float hash(vec3 p){ p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }',
    'vec3 ramp(float a){',
    '  if (a <= 15.0) return uCols[0];',
    '  if (a <= 25.0) return mix(uCols[0], uCols[1], (a - 15.0) / 10.0);',
    '  if (a <= 45.0) return mix(uCols[1], uCols[2], (a - 25.0) / 20.0);',
    '  if (a <= 75.0) return mix(uCols[2], uCols[3], (a - 45.0) / 30.0);',
    '  if (a <= 110.0) return mix(uCols[3], uCols[4], (a - 75.0) / 35.0);',
    '  return uCols[4];',
    '}',
    // a plain studio: dark floor, grey walls, one long soft box overhead
    'vec3 studio(vec3 r){',
    '  vec3 c = mix(vec3(0.015), vec3(0.16, 0.17, 0.19), smoothstep(-0.15, 0.35, r.y));',
    '  float box = smoothstep(0.55, 0.80, r.y) * smoothstep(0.75, 0.25, abs(r.z));',
    '  return c + vec3(1.5) * box;',
    '}',
    'vec3 enc(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }',
    'void main(){',
    '  vec3 N = normalize(vN);',
    '  vec3 V = normalize(cameraPosition - vW);',
    '  if (dot(N, V) < 0.0) N = -N;',
    '  float nv = max(dot(N, V), 0.0);',
    '  vec3 cell = floor(vO * uFlakes);',
    '  vec3 rnd = vec3(hash(cell), hash(cell + 7.3), hash(cell + 13.1)) - 0.5;',
    '  vec3 Nf = normalize(N + rnd * 0.5);',
    '  float on = step(0.5, hash(cell + 3.7));',
    // light arriving from all around the room: the film shows its face colour square-on and its flop colour at a glancing view
    '  vec3 col = ramp(min(2.0 * degrees(acos(nv)), 110.0)) * 0.50;',
    '  float spec = 0.0;',
    '  for (int i = 0; i < 3; i++) {',
    '    vec3 L = normalize(uL[i]);',
    '    float nl = max(dot(N, L), 0.0);',
    '    vec3 R = reflect(-L, N);',
    '    float asp = degrees(acos(clamp(dot(R, V), -1.0, 1.0)));',
    '    col += ramp(asp) * nl * uI[i];',
    '    float glint = pow(max(dot(reflect(-L, Nf), V), 0.0), 70.0) * on;',
    '    col += mix(vec3(1.0), ramp(asp * 0.5), 0.55) * glint * uSparkle * 1.5 * nl * uI[i];',
    '    spec += pow(max(dot(R, V), 0.0), mix(20.0, 380.0, uGloss)) * uI[i];',
    '  }',
    '  float fres = 0.045 + 0.955 * pow(1.0 - nv, 5.0);',
    '  col += studio(reflect(-V, N)) * fres * uGloss + vec3(spec) * mix(0.12, 0.7, uGloss);',
    '  gl_FragColor = vec4(enc(col), 1.0);',
    '}'
  ].join('\n');

  // ---- geometry helpers ----
  function cr(p0, p1, p2, p3, t) { // Catmull-Rom on scalars
    var t2 = t * t, t3 = t2 * t;
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  }
  function resample(keys, n) {
    var out = [], fields = ['x', 'w', 'top', 'bot', 'e'];
    for (var i = 0; i < n; i++) {
      var u = i / (n - 1) * (keys.length - 1), k = Math.min(Math.floor(u), keys.length - 2), t = u - k, s = {};
      var a = keys[Math.max(0, k - 1)], b = keys[k], c = keys[k + 1], d = keys[Math.min(keys.length - 1, k + 2)];
      fields.forEach(function (f) { s[f] = cr(a[f], b[f], c[f], d[f], t); });
      out.push(s);
    }
    return out;
  }
  function spow(v, p) { return (v < 0 ? -1 : 1) * Math.pow(Math.abs(v), p); }
  /**
   * Skin a row of super-ellipse cross-sections. x runs along the car, w is half the width, top/bot are heights.
   * pick(station, angle) -> group index, or -1 to leave the quad out; one geometry is returned per group.
   */
  function loft(THREE, st, rings, pick, groups) {
    var pos = [], idx = [], i, j, g;
    for (g = 0; g < groups; g++) idx.push([]);
    for (i = 0; i < st.length; i++) {
      var s = st[i];
      for (j = 0; j <= rings; j++) {
        var th = j / rings * Math.PI * 2, c = Math.cos(th), sn = Math.sin(th);
        var z = s.w * spow(c, 2 / s.e), y = (s.top + s.bot) / 2 + (s.top - s.bot) / 2 * spow(sn, 2 / s.e);
        pos.push(s.x, y, z);
      }
    }
    var row = rings + 1;
    for (i = 0; i < st.length - 1; i++) for (j = 0; j < rings; j++) {
      g = pick((st[i].x + st[i + 1].x) / 2, (j + 0.5) / rings * 360);
      if (g < 0) continue;
      var a = i * row + j, b = a + 1, c2 = a + row, d = c2 + 1;
      idx[g].push(a, c2, b, b, c2, d);
    }
    // close both ends with a fan so the nose and tail are solid
    [0, st.length - 1].forEach(function (e, n) {
      var s2 = st[e], centre = pos.length / 3;
      pos.push(s2.x, (s2.top + s2.bot) / 2, 0);
      for (j = 0; j < rings; j++) {
        var p = e * row + j, q = p + 1, gi = pick(s2.x, (j + 0.5) / rings * 360);
        if (gi < 0) continue;
        if (n === 0) idx[gi].push(centre, p, q); else idx[gi].push(centre, q, p);
      }
    });
    return idx.map(function (list) {
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(list);
      geo.computeVertexNormals();
      return geo;
    });
  }

  function buildCar(THREE, paint) {
    var car = new THREE.Group();
    var glass = new THREE.MeshStandardMaterial({ color: 0x06080b, roughness: 0.12, metalness: 0.6 });
    var trim = new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.65, metalness: 0.1 });
    var tyre = new THREE.MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.9 });
    var rim = new THREE.MeshStandardMaterial({ color: 0x8d9198, roughness: 0.32, metalness: 0.9 });
    var lampW = new THREE.MeshBasicMaterial({ color: 0xf4f7ff });
    var lampR = new THREE.MeshBasicMaterial({ color: 0xff2a22 });
    function add(geo, mat, x, y, z) { var m = new THREE.Mesh(geo, mat); m.position.set(x || 0, y || 0, z || 0); car.add(m); return m; }

    // lower body: nose (-x) to tail (+x)
    var body = resample([
      { x: -2.26, w: 0.50, top: 0.36, bot: 0.24, e: 2.4 },
      { x: -2.02, w: 0.84, top: 0.47, bot: 0.15, e: 3.0 },
      { x: -1.45, w: 0.975, top: 0.61, bot: 0.12, e: 3.6 },
      { x: -0.75, w: 0.955, top: 0.67, bot: 0.12, e: 4.0 },
      { x: 0.05, w: 0.95, top: 0.71, bot: 0.12, e: 4.0 },
      { x: 0.85, w: 1.005, top: 0.79, bot: 0.12, e: 4.0 },
      { x: 1.50, w: 1.025, top: 0.83, bot: 0.13, e: 3.8 },
      { x: 2.02, w: 0.985, top: 0.79, bot: 0.21, e: 3.3 },
      { x: 2.24, w: 0.90, top: 0.71, bot: 0.32, e: 3.0 }
    ], 56);
    add(loft(THREE, body, 48, function () { return 0; }, 1)[0], paint);

    // cabin: glass all round, painted roof spine and engine cover
    var cabin = resample([
      { x: -0.92, w: 0.46, top: 0.69, bot: 0.56, e: 2.4 },
      { x: -0.45, w: 0.69, top: 0.97, bot: 0.56, e: 2.6 },
      { x: 0.12, w: 0.745, top: 1.14, bot: 0.56, e: 2.8 },
      { x: 0.75, w: 0.72, top: 1.08, bot: 0.56, e: 2.8 },
      { x: 1.35, w: 0.66, top: 0.94, bot: 0.58, e: 2.7 },
      { x: 1.95, w: 0.52, top: 0.83, bot: 0.66, e: 2.5 }
    ], 40);
    var parts = loft(THREE, cabin, 40, function (x, deg) {
      if (deg > 180) return -1;                       // underside is hidden inside the body
      if (x > 0.98) return (deg > 62 && deg < 118 && x < 1.75) ? 0 : 1;  // rear deck painted, with a glass engine window
      return (deg > 66 && deg < 114 && x > -0.2) ? 1 : 0;              // roof spine painted, the rest glass
    }, 2);
    add(parts[0], glass);
    add(parts[1], paint);

    // wheels
    function wheel(x, r, zFace) {
      [1, -1].forEach(function (side) {
        var w = 0.30, z = side * (zFace - w / 2);
        var t = add(new THREE.CylinderGeometry(r, r, w, 48), tyre, x, r, z); t.rotation.x = Math.PI / 2;
        var d = add(new THREE.CylinderGeometry(r * 0.70, r * 0.70, 0.02, 40), rim, x, r, side * (zFace + 0.004)); d.rotation.x = Math.PI / 2;
        for (var k = 0; k < 5; k++) {
          var sp = add(new THREE.BoxGeometry(r * 1.30, 0.07, 0.03), trim, x, r, side * (zFace + 0.012));
          sp.rotation.z = k * Math.PI / 5 * 2 / 2 + k * Math.PI / 5;
        }
        var hub = add(new THREE.CylinderGeometry(r * 0.16, r * 0.16, 0.05, 20), rim, x, r, side * (zFace + 0.02)); hub.rotation.x = Math.PI / 2;
        var arch = add(new THREE.RingGeometry(r * 1.0, r * 1.2, 48), trim, x, r, side * (zFace - 0.006));
        arch.rotation.y = side > 0 ? 0 : Math.PI;
      });
    }
    wheel(-1.42, 0.335, 0.992);
    wheel(1.40, 0.355, 1.045);

    // dark details
    [1, -1].forEach(function (s) {
      var intake = add(new THREE.BoxGeometry(0.62, 0.20, 0.03), trim, 0.52, 0.44, s * 1.0); intake.rotation.y = s * -0.06;
      var front = add(new THREE.BoxGeometry(0.05, 0.13, 0.42), trim, -2.13, 0.27, s * 0.50); front.rotation.y = s * 0.45;
      var lamp = add(new THREE.BoxGeometry(0.24, 0.02, 0.07), lampW, -1.95, 0.468, s * 0.62); lamp.rotation.z = 0.21; lamp.rotation.y = s * 0.5;
      var mirror = add(new THREE.SphereGeometry(0.085, 16, 12), paint, -0.50, 0.80, s * 0.93); mirror.scale.set(1.3, 0.6, 0.8);
    });
    add(new THREE.BoxGeometry(0.03, 0.035, 1.50), lampR, 2.235, 0.60, 0);
    add(new THREE.BoxGeometry(0.30, 0.16, 1.45), trim, 2.12, 0.26, 0);       // diffuser
    add(new THREE.BoxGeometry(0.30, 0.03, 1.55), trim, -2.10, 0.17, 0);      // splitter
    add(new THREE.BoxGeometry(0.34, 0.03, 1.72), paint, 2.08, 0.855, 0);     // lip spoiler
    return car;
  }

  function shadowTexture(THREE) {
    var c = document.createElement('canvas'); c.width = 256; c.height = 256;
    var g = c.getContext('2d'), grd = g.createRadialGradient(128, 128, 10, 128, 128, 126);
    grd.addColorStop(0, 'rgba(0,0,0,0.75)'); grd.addColorStop(0.6, 'rgba(0,0,0,0.35)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(c);
  }

  function init(canvas) {
    var THREE = root.THREE;
    if (!THREE) return null;
    var renderer;
    try { renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true }); } catch (e) { return null; }
    renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, 2));
    renderer.outputEncoding = THREE.sRGBEncoding;
    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
    var L = [new THREE.Vector3(-0.55, 0.85, 0.55), new THREE.Vector3(0.8, 0.45, -0.3), new THREE.Vector3(0.1, 0.6, -0.95)];
    var uniforms = {
      uCols: { value: [0, 1, 2, 3, 4].map(function () { return new THREE.Vector3(0.5, 0.5, 0.5); }) },
      uL: { value: L }, uI: { value: [0.62, 0.30, 0.34] },
      uSparkle: { value: 0.4 }, uFlakes: { value: 70 }, uGloss: { value: 1 }
    };
    var paint = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide });
    scene.add(buildCar(THREE, paint));
    scene.add(new THREE.HemisphereLight(0xdfe6f0, 0x101014, 0.9));
    var key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.copy(L[0]).multiplyScalar(10); scene.add(key);
    var floor = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 4.2), new THREE.MeshBasicMaterial({ map: shadowTexture(THREE), transparent: true, depthWrite: false }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = 0.002; scene.add(floor);

    var orbit = { az: -0.75, el: 0.22, r: 8.6 }, dirty = true, auto = true, lastT = 0;
    function place() {
      camera.position.set(Math.cos(orbit.el) * Math.sin(orbit.az) * orbit.r, 0.5 + Math.sin(orbit.el) * orbit.r, Math.cos(orbit.el) * Math.cos(orbit.az) * orbit.r);
      camera.lookAt(0, 0.5, 0);
    }
    function resize() {
      var w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // keep the whole car in frame on narrow screens
      camera.fov = w / h < 1.2 ? 30 + (1.2 - w / h) * 22 : 30;
      camera.updateProjectionMatrix();
      dirty = true;
    }
    function frame(t) {
      if (auto) { orbit.az += Math.min(50, t - lastT) * 0.00028; dirty = true; }
      lastT = t;
      if (dirty) { dirty = false; place(); renderer.render(scene, camera); }
      root.requestAnimationFrame(frame);
    }

    var ptrs = {}, pinch = 0;
    canvas.addEventListener('pointerdown', function (e) { ptrs[e.pointerId] = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); auto = false; if (api.onUser) api.onUser(); });
    canvas.addEventListener('pointermove', function (e) {
      var p = ptrs[e.pointerId];
      if (!p) return;
      var ids = Object.keys(ptrs);
      if (ids.length === 1) {
        orbit.az -= (e.clientX - p.x) * 0.008;
        orbit.el = Math.max(0.03, Math.min(1.25, orbit.el + (e.clientY - p.y) * 0.006));
      }
      p.x = e.clientX; p.y = e.clientY;
      if (ids.length === 2) {
        var a = ptrs[ids[0]], b = ptrs[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch) orbit.r = Math.max(5.5, Math.min(13, orbit.r * pinch / d));
        pinch = d;
      }
      dirty = true;
    });
    function up(e) { delete ptrs[e.pointerId]; pinch = 0; }
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', function (e) { e.preventDefault(); orbit.r = Math.max(5.5, Math.min(13, orbit.r * (e.deltaY > 0 ? 1.08 : 0.93))); dirty = true; }, { passive: false });
    root.addEventListener('resize', resize);

    var api = {
      /** cols: five linear [r,g,b]; sparkle 0..1; flakes: cells per metre; gloss 0..1 */
      setPaint: function (o) {
        if (o.cols) o.cols.forEach(function (c, i) { uniforms.uCols.value[i].set(c[0], c[1], c[2]); });
        if (o.sparkle != null) uniforms.uSparkle.value = o.sparkle;
        if (o.flakes != null) uniforms.uFlakes.value = o.flakes;
        if (o.gloss != null) uniforms.uGloss.value = o.gloss;
        dirty = true;
      },
      setAuto: function (v) { auto = !!v; },
      rotate: function (rad) { orbit.az += rad; auto = false; dirty = true; },
      view: function (az, el) { orbit.az = az; orbit.el = el; dirty = true; },
      renderNow: function () { place(); renderer.render(scene, camera); },
      resize: resize,
      onUser: null
    };
    if (root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches) auto = false;
    resize();
    root.requestAnimationFrame(frame);
    return api;
  }

  root.WrapCar = { init: init };
})(window);
