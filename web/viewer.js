// three.js preview of a wrap film. The paint is not a stock material: the shader looks up the colour that was
// measured at each angle off the mirror reflection (15/25/45/75/110 degrees), then adds a clear-coat highlight
// and flake sparkle. Expects THREE (0.149) to be loaded; without WebGL it reports false from init().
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
    'uniform vec3 uCols[5];',      // linear sRGB at 15, 25, 45, 75, 110 degrees
    'uniform vec3 uLight;',
    'uniform float uSparkle;',     // 0..1
    'uniform float uFlakes;',      // flake cells per unit length
    'uniform float uGloss;',       // 0 matte .. 1 gloss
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
    'vec3 enc(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }',
    'void main(){',
    '  vec3 N = normalize(vN);',
    '  vec3 V = normalize(cameraPosition - vW);',
    '  if (dot(N, V) < 0.0) N = -N;',
    '  vec3 L = normalize(uLight);',
    '  vec3 R = reflect(-L, N);',
    '  float asp = degrees(acos(clamp(dot(R, V), -1.0, 1.0)));',
    '  float nl = max(dot(N, L), 0.0);',
    '  vec3 base = ramp(asp) * (0.10 + 0.95 * nl) + uCols[4] * 0.10;',
    // flakes: each cell tilts its own tiny mirror; it glints only when that mirror lines up
    '  vec3 cell = floor(vO * uFlakes);',
    '  vec3 rnd = vec3(hash(cell), hash(cell + 7.3), hash(cell + 13.1)) - 0.5;',
    '  vec3 Nf = normalize(N + rnd * 0.55);',
    '  float glint = pow(max(dot(reflect(-L, Nf), V), 0.0), 90.0) * step(0.55, hash(cell + 3.7));',
    '  vec3 flake = mix(vec3(1.0), ramp(asp * 0.5), 0.5) * glint * uSparkle * 2.2 * nl;',
    '  float spec = pow(max(dot(R, V), 0.0), mix(24.0, 420.0, uGloss)) * mix(0.15, 0.9, uGloss);',
    '  float fres = pow(1.0 - max(dot(N, V), 0.0), 5.0) * 0.25 * uGloss;',
    '  gl_FragColor = vec4(enc(base + flake + vec3(spec + fres)), 1.0);',
    '}'
  ].join('\n');

  function panelGeometry(THREE) {
    // a door-skin sort of surface: gently bowed both ways with a soft crease, so one view spans many angles
    var g = new THREE.PlaneGeometry(2.6, 1.7, 96, 64), p = g.attributes.position;
    for (var i = 0; i < p.count; i++) {
      var x = p.getX(i), y = p.getY(i);
      var z = -0.22 * x * x - 0.30 * y * y + 0.16 * Math.exp(-Math.pow((y - 0.25) / 0.16, 2));
      p.setZ(i, z + 0.25);
    }
    g.computeVertexNormals();
    return g;
  }

  function init(canvas) {
    var THREE = root.THREE;
    if (!THREE) return null;
    var renderer;
    try { renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true }); } catch (e) { return null; }
    renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, 2));
    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    camera.position.set(0, 0, 4.4);
    var uniforms = {
      uCols: { value: [0, 1, 2, 3, 4].map(function () { return new THREE.Vector3(0.5, 0.5, 0.5); }) },
      uLight: { value: new THREE.Vector3(-0.5, 0.6, 1.0) },
      uSparkle: { value: 0 }, uFlakes: { value: 90 }, uGloss: { value: 1 }
    };
    var material = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide });
    var geos = { sphere: new THREE.SphereGeometry(1.05, 96, 64), panel: panelGeometry(THREE) };
    var mesh = new THREE.Mesh(geos.sphere, material);
    scene.add(mesh);
    var light = { az: -0.5, el: 0.55 }, dirty = true;

    function resize() {
      var w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      dirty = true;
    }
    function draw() {
      if (!dirty) return;
      dirty = false;
      uniforms.uLight.value.set(Math.sin(light.az) * Math.cos(light.el), Math.sin(light.el), Math.cos(light.az) * Math.cos(light.el));
      renderer.render(scene, camera);
    }
    function loop() { draw(); root.requestAnimationFrame(loop); }

    var last = null;
    canvas.addEventListener('pointerdown', function (e) { last = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', function (e) {
      if (!last) return;
      light.az = Math.max(-1.45, Math.min(1.45, light.az + (e.clientX - last.x) * 0.012));
      light.el = Math.max(-1.3, Math.min(1.3, light.el - (e.clientY - last.y) * 0.012));
      last = { x: e.clientX, y: e.clientY };
      dirty = true;
    });
    var end = function () { last = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    root.addEventListener('resize', resize);
    resize();
    loop();

    return {
      /** cols: five [r,g,b] linear colours; sparkle 0..1; flakes: cells per unit (bigger = finer); gloss 0..1 */
      set: function (o) {
        if (o.cols) o.cols.forEach(function (c, i) { uniforms.uCols.value[i].set(c[0], c[1], c[2]); });
        if (o.sparkle != null) uniforms.uSparkle.value = o.sparkle;
        if (o.flakes != null) uniforms.uFlakes.value = o.flakes;
        if (o.gloss != null) uniforms.uGloss.value = o.gloss;
        dirty = true;
      },
      shape: function (name) { if (geos[name]) { mesh.geometry = geos[name]; dirty = true; } },
      /** nudge the light, e.g. from the phone's tilt; az/el in radians */
      light: function (az, el) { light.az = az; light.el = el; dirty = true; },
      resize: resize
    };
  }

  root.WrapViewer = { init: init };
})(typeof window !== 'undefined' ? window : this);
