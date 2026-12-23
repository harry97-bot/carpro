// Repaints a car body inside a photo or a live camera frame with a wrap film.
// The body is found by colour (up to three tapped samples) plus an optional brushed mask. The picture's own light and
// shade are kept: bright parts take the film's near-mirror colour, dark parts its glancing colour, highlights stay.
(function (root) {
  'use strict';
  var VERT = 'attribute vec2 p; varying vec2 vUv; void main(){ vUv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }';
  var FRAG = [
    'precision highp float;',
    'uniform sampler2D uSrc; uniform sampler2D uMask;',
    'uniform vec3 uCols[5]; uniform vec3 uKey[3]; uniform float uKeyN; uniform float uTol; uniform float uYref;',
    'uniform float uSparkle; uniform float uUseMask; uniform float uOn; uniform vec2 uRes;',
    'varying vec2 vUv;',
    'const vec3 LW = vec3(0.2126, 0.7152, 0.0722);',
    'vec3 lin(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }',
    'vec3 enc(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }',
    'vec2 chroma(vec3 l){ return l.rg / (l.r + l.g + l.b + 0.02); }',
    'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
    'vec3 ramp(float a){',
    '  if (a <= 15.0) return uCols[0];',
    '  if (a <= 25.0) return mix(uCols[0], uCols[1], (a - 15.0) / 10.0);',
    '  if (a <= 45.0) return mix(uCols[1], uCols[2], (a - 25.0) / 20.0);',
    '  if (a <= 75.0) return mix(uCols[2], uCols[3], (a - 45.0) / 30.0);',
    '  if (a <= 110.0) return mix(uCols[3], uCols[4], (a - 75.0) / 35.0);',
    '  return uCols[4];',
    '}',
    'void main(){',
    '  vec3 l = lin(texture2D(uSrc, vUv).rgb);',
    '  float Y = dot(l, LW);',
    '  float m = 0.0;',
    '  vec2 c = chroma(l);',
    '  for (int i = 0; i < 3; i++) {',
    '    if (float(i) < uKeyN) m = max(m, 1.0 - smoothstep(uTol * 0.55, uTol, distance(c, chroma(uKey[i]))));',
    '  }',
    '  if (uUseMask > 0.5) { vec4 b = texture2D(uMask, vUv); m = max(m, b.r); m *= 1.0 - b.g; }',
    '  float s = Y / max(uYref, 0.002);',
    '  float t = clamp((log2(max(s, 0.001)) + 1.3) / 2.6, 0.0, 1.0);',
    '  vec3 film = ramp(mix(110.0, 15.0, t));',
    '  float fy = max(dot(film, LW), 0.002);',
    '  float target = mix(dot(uCols[2], LW) * pow(s, 0.9), fy, 0.3);',
    '  vec3 o = film / fy * target;',
    '  vec2 cell = floor(vUv * uRes / 2.0);',
    '  float glint = step(0.975, hash(cell)) * hash(cell + 9.1);',
    '  o += (film * 1.6 + 0.25) * glint * uSparkle * t * 1.4;',
    // mirror-like highlights in the picture are the room, not the paint: leave them
    '  o = mix(o, l, smoothstep(2.4, 4.5, s) * 0.85);',
    '  gl_FragColor = vec4(enc(mix(l, o, m * uOn)), 1.0);',
    '}'
  ].join('\n');

  function make(canvas) {
    var gl = null;
    try { gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false }); } catch (e) { gl = null; }
    if (!gl) return null;
    function sh(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
    var prog = gl.createProgram();
    try { gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG)); } catch (e) { return null; }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    function tex(unit) {
      var t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      return t;
    }
    var tSrc = tex(0), tMask = tex(1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    var U = {};
    ['uSrc', 'uMask', 'uCols', 'uKey', 'uKeyN', 'uTol', 'uYref', 'uSparkle', 'uUseMask', 'uOn', 'uRes'].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
    gl.uniform1i(U.uSrc, 0); gl.uniform1i(U.uMask, 1);
    var st = { keys: [], tol: 0.09, sparkle: 0.4, on: 1, useMask: 0, cols: [[.5, .5, .5], [.5, .5, .5], [.5, .5, .5], [.5, .5, .5], [.5, .5, .5]] };
    var probe = document.createElement('canvas'), pctx = probe.getContext('2d', { willReadFrequently: true });

    function lin(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    var api = {
      /** Size the canvas for a source of w x h pixels (long side capped) */
      fit: function (w, h, cap) {
        var k = Math.min(1, (cap || 1280) / Math.max(w, h));
        canvas.width = Math.max(2, Math.round(w * k)); canvas.height = Math.max(2, Math.round(h * k));
        gl.viewport(0, 0, canvas.width, canvas.height);
        probe.width = Math.max(2, Math.round(canvas.width / 4)); probe.height = Math.max(2, Math.round(canvas.height / 4));
      },
      /** Upload an image, video frame or canvas as the picture to repaint */
      source: function (el) {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tSrc);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
        api._src = el;
      },
      mask: function (maskCanvas) {
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tMask);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);
        st.useMask = 1;
      },
      clearMask: function () { st.useMask = 0; },
      /** Typical brightness of the body, when it was found without tapping a colour */
      setRef: function (y) { st.yref = y; },
      film: function (cols, sparkle) { st.cols = cols; st.sparkle = sparkle || 0; },
      /** Sample the body colour at a point given as 0..1 across and down the picture; keeps the last three */
      pick: function (u, v) {
        if (!api._src) return false;
        pctx.drawImage(api._src, 0, 0, probe.width, probe.height);
        var x = Math.max(2, Math.min(probe.width - 3, Math.round(u * probe.width))), y = Math.max(2, Math.min(probe.height - 3, Math.round(v * probe.height)));
        var d = pctx.getImageData(x - 2, y - 2, 5, 5).data, s = [0, 0, 0];
        for (var i = 0; i < 25; i++) { s[0] += lin(d[i * 4]); s[1] += lin(d[i * 4 + 1]); s[2] += lin(d[i * 4 + 2]); }
        st.keys.push([s[0] / 25, s[1] / 25, s[2] / 25]);
        if (st.keys.length > 3) st.keys.shift();
        return true;
      },
      clearKeys: function () { st.keys = []; },
      keyCount: function () { return st.keys.length; },
      setTol: function (t) { st.tol = t; },
      setOn: function (v) { st.on = v ? 1 : 0; },
      draw: function () {
        var flat = [], i;
        for (i = 0; i < 5; i++) flat.push(st.cols[i][0], st.cols[i][1], st.cols[i][2]);
        gl.uniform3fv(U.uCols, new Float32Array(flat));
        var kf = [], yref = 0;
        for (i = 0; i < 3; i++) { var k = st.keys[i] || [0, 0, 0]; kf.push(k[0], k[1], k[2]); if (st.keys[i]) yref += 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2]; }
        gl.uniform3fv(U.uKey, new Float32Array(kf));
        gl.uniform1f(U.uKeyN, st.keys.length);
        gl.uniform1f(U.uYref, st.keys.length ? yref / st.keys.length : (st.yref || 0.18));
        gl.uniform1f(U.uTol, st.tol);
        gl.uniform1f(U.uSparkle, st.sparkle);
        gl.uniform1f(U.uUseMask, st.useMask);
        gl.uniform1f(U.uOn, st.on);
        gl.uniform2f(U.uRes, canvas.width, canvas.height);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    };
    return api;
  }
  root.WrapRecolor = { make: make };
})(window);
