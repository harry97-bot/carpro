// Runs the car-parts model off the main thread. In: 256x256 RGBA. Out: class map, body probability, identity vector.
import * as ort from './model/ort.js';
const S = 256, G = 64, C = 8, LEAN = [0, 0, 0, 0, 0, 1.5, 1.5, 0], /* when unsure, leave a plate or badge bare */ MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
let session = null;
const boot = (async () => {
  const [w, m] = await Promise.all(['./model/ort.wasm', './model/carparts.onnx'].map(async (u) => {
    const r = await fetch(new URL(u, import.meta.url));
    if (!r.ok) throw new Error(u + ' ' + r.status);
    return r.arrayBuffer();
  }));
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = w;
  session = await ort.InferenceSession.create(m, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  postMessage({ type: 'ready' });
})().catch((e) => postMessage({ type: 'fail', error: String(e && e.message || e) }));
const x = new Float32Array(3 * S * S);
onmessage = async (ev) => {
  await boot;
  if (!session) return;
  const { id, buf } = ev.data, d = new Uint8ClampedArray(buf), t0 = performance.now();
  try {
    for (let c = 0; c < 3; c++) { const o = c * S * S, k = 1 / 255 / STD[c], b = MEAN[c] / STD[c]; for (let i = 0; i < S * S; i++) x[o + i] = d[i * 4 + c] * k - b; }
    const out = await session.run({ image: new ort.Tensor('float32', x, [1, 3, S, S]) });
    const l = out.parts.data, n = G * G, cls = new Uint8Array(n), body = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let best = 0, bv = -1e9, sum = 0;
      for (let c = 0; c < C; c++) { const v = l[c * n + i] + LEAN[c]; if (v > bv) { bv = v; best = c; } }
      for (let c = 0; c < C; c++) sum += Math.exp(l[c * n + i] + LEAN[c] - bv);
      cls[i] = best; body[i] = Math.round(255 * Math.exp(l[n + i] - bv) / sum);
    }
    const vec = new Float32Array(out.identity.data);
    postMessage({ type: 'out', id, cls, body, vec, ms: performance.now() - t0 }, [cls.buffer, body.buffer, vec.buffer]);
  } catch (e) { postMessage({ type: 'out', id, error: String(e && e.message || e) }); }
};
