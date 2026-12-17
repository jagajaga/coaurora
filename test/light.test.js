// The `light` option: the CSS filter invert(1) hue-rotate(180deg) saturate(s), done before the dither.
// Run with `npm test` (node --test; no dependencies). WebGL and the canvas are faked: these tests check
// the colour maths and what each renderer is given, not pixels on a screen.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { aurora, DEFAULTS } from '../src/index.js';
import { runGL } from '../src/gl.js';
import { runCPU } from '../src/cpu.js';
import { FS_COMPOSE } from '../src/shaders.js';
import { curtainAt, hslRGB, lighten } from '../src/curtains.js';

// ── the CSS filter, step by step, as the Filter Effects spec defines it ──────────────────────────────

const mul = (M, c) => M.map((row) => row[0] * c[0] + row[1] * c[1] + row[2] * c[2]);
const clamp01 = (c) => c.map((v) => Math.min(1, Math.max(0, v)));
const hueRotate = (deg) => {
  const cos = Math.cos(deg * Math.PI / 180), sin = Math.sin(deg * Math.PI / 180);
  return [
    [0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928],
    [0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.140, 0.072 - cos * 0.072 - sin * 0.283],
    [0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072],
  ];
};
const saturate = (s) => [
  [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
  [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
  [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
];
// Each filter function clamps its result to [0, 1] before the next one reads it.
const cssFilter = (c, s) => clamp01(mul(saturate(s), clamp01(mul(hueRotate(180), clamp01(c.map((v) => 1 - v))))));

const close = (a, b, eps, what) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `${what}: ${a} against ${b}`));

test('lighten is the CSS filter invert(1) hue-rotate(180deg) saturate(s), on every colour', () => {
  // The curtains over their floors, across the whole hue circle and past full brightness, and the corners
  // of the colour cube, where hue-rotate leaves [0, 1] and CSS clamps before saturate reads it.
  const colours = [];
  for (const floor of [[3 / 255, 5 / 255, 3 / 255], [5 / 255, 6 / 255, 5 / 255]]) {
    for (let h = 0; h < 360; h += 5) for (let a = 0; a <= 1.2; a += 0.04) {
      const rgb = hslRGB(h / 360, 0.9, 0.6);
      colours.push(floor.map((f, i) => f + rgb[i] * a));
    }
  }
  for (const r of [0, 1]) for (const g of [0, 1]) for (const b of [0, 1]) colours.push([r, g, b]);
  for (const s of [0, 0.5, 1, 1.35, 1.6, 3]) {
    for (const c of colours) close(lighten(c, s), cssFilter(c, s), 1e-9, `saturate ${s}, colour ${c}`);
  }
});

test('greys stay grey, inverted', () => {
  for (const s of [0, 1, 1.6, 3]) for (const g of [0, 0.02, 0.5, 1]) close(lighten([g, g, g], s), [1 - g, 1 - g, 1 - g], 1e-9, `grey ${g}, saturate ${s}`);
});

test('the floor turns near-white', () => {
  const white = lighten([5 / 255, 6 / 255, 5 / 255], 1.6).map((v) => Math.round(v * 255));
  white.forEach((v) => assert.ok(v >= 248, `floor ${white}`));
});

// ── the shader: the turn, then the dither ────────────────────────────────────────────────────────────

test('the compose shader turns the colour light before it dithers, with the same steps as lighten', () => {
  const main = FS_COMPOSE.slice(FS_COMPOSE.indexOf('void main()'));
  assert.match(main, /vec3 c = blur\(px\);\s*if \(uLight > 0\.5\) c = light\(c\);\s*gl_FragColor = vec4\(dither\(px, uT, c\), 1\.0\);\s*\}$/);
  const fn = FS_COMPOSE.slice(FS_COMPOSE.indexOf('vec3 light(vec3 c)'), FS_COMPOSE.indexOf('void main()'));
  const steps = fn.split('\n').map((l) => l.replace(/\/\/.*/, '').trim()).filter((l) => l.startsWith('c =') || l.startsWith('return'));
  assert.deepEqual(steps, [
    'c = clamp(vec3(1.0) - c, 0.0, 1.0);',
    'c = clamp(2.0 * dot(LUMA, c) - c, 0.0, 1.0);',
    'return clamp(mix(vec3(dot(LUMA, c)), c, uSaturate), 0.0, 1.0);',
  ]);
  assert.match(FS_COMPOSE, /const vec3 LUMA = vec3\(0\.213, 0\.715, 0\.072\);/);
});

// ── a fake page: enough DOM for aurora(), a WebGL context that records, a 2D context that keeps floats ──

let frames;
beforeEach(() => {
  frames = [];
  Object.assign(globalThis, {
    innerWidth: 64, innerHeight: 48, devicePixelRatio: 1,
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (f) => { frames.push(f); return frames.length; },
    cancelAnimationFrame() {},
    document: {
      body: { appendChild() {} },
      querySelector: () => null,
      createElement: () => ({ style: {}, getContext: () => null, remove() {} }),
    },
  });
});

const env = { reduced: true, oversize: () => 1, hue: ([lo, hi]) => [(lo + hi) / 2, (hi - lo) / 2] };
const optsWith = (o) => ({ ...DEFAULTS, ...o, _floor: [5 / 255, 6 / 255, 5 / 255] });

// extensions: the WebGL extensions it has; draws: which texture formats a framebuffer can hold.
function recordingGL({ extensions = ['EXT_color_buffer_float'], draws = ['RGBA', 'RGBA16F'] } = {}) {
  let format;
  const calls = [];
  const gl = new Proxy({}, {
    get(_, name) {
      if (name === 'getProgramParameter') return () => true;
      if (name === 'getUniformLocation') return (_p, n) => n;
      if (name === 'getExtension') return (n) => (extensions.includes(n) ? {} : null);
      if (name === 'checkFramebufferStatus') return () => (draws.includes(format) ? 'FRAMEBUFFER_COMPLETE' : 'FRAMEBUFFER_UNSUPPORTED');
      if (name === 'texImage2D') return (...args) => { format = args[2]; calls.push([name, ...args]); };
      if (/^[A-Z_0-9]+$/.test(name)) return name;
      return (...args) => { calls.push([name, ...args]); return {}; };
    },
  });
  return { canvas: { getContext: (kind) => (kind === 'webgl2' ? gl : null) }, calls };
}

test('the GL renderer: light and saturate reach the compose shader every frame', () => {
  for (const [opts, light, sat] of [[{}, 0, 1], [{ light: true, saturate: 1.6 }, 1, 1.6]]) {
    const { canvas, calls } = recordingGL();
    assert.ok(runGL(canvas, optsWith(opts), env));
    frames.shift()(1000);
    const set = (name) => calls.filter((c) => c[0] === 'uniform1f' && c[1] === name).map((c) => c[2]);
    assert.deepEqual(set('uLight'), [light]);
    assert.deepEqual(set('uSaturate'), [sat]);
    assert.deepEqual(set('uDither'), [1.1], 'the dither stays on');
  }
});

function floatCanvas() {
  const out = {};
  const ctx = { createImageData: (w, h) => ({ data: new Float64Array(w * h * 4), width: w, height: h }), putImageData: (img) => { out.img = img; } };
  return { canvas: { getContext: (kind) => (kind === '2d' ? ctx : null) }, out };
}

test('the Canvas 2D fallback: light off draws the curtains as before; light on draws lighten of each', () => {
  const dark = floatCanvas(), light = floatCanvas();
  const opts = optsWith({ hue: [105, 185], thickness: 0.75, brightness: 0.95 });
  runCPU(dark.canvas, opts, env); frames.shift()(5000);
  runCPU(light.canvas, { ...opts, light: true, saturate: 1.6 }, env); frames.shift()(5000);
  const W = dark.out.img.width, H = dark.out.img.height;
  assert.equal(W * H, 16 * 12);
  let k = 0, lit = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++, k += 4) {
    const d = [0, 1, 2].map((i) => dark.out.img.data[k + i] / 255);
    const l = [0, 1, 2].map((i) => light.out.img.data[k + i] / 255);
    close(l, lighten(d, 1.6), 1e-12, `pixel ${x},${y}`);
    if (d[1] > 0.05) lit++;
  }
  assert.ok(lit > 0, 'the frame has curtains in it');
  // Light off: the unblurred, untouched curtain colour is what reaches the canvas (blur 0 to compare directly).
  const flat = floatCanvas();
  runCPU(flat.canvas, { ...opts, blur: 0 }, env); frames.shift()(5000);
  const T = 5000 * 0.0004 * opts.speed;
  close([0, 1, 2].map((i) => flat.out.img.data[4 * (5 * W + 7) + i] / 255), curtainAt([7 / W, 5 / H], T, opts, 145, 40), 1e-12, 'pixel 7,5');
});

// ── the page: off by default, and the CSS saturate filter only without light ───────────────────────

test('light is off by default', () => {
  assert.equal(DEFAULTS.light, false);
});

test('saturate stays a CSS filter on the canvas without light, and moves into the shader with it', () => {
  const plain = aurora(null, { saturate: 1.35 });
  assert.equal(plain.canvas.style.filter, 'saturate(1.35)');
  const page = aurora(null, { light: true, saturate: 1.6 });
  assert.equal(page.canvas.style.filter, '');
  page.set({ light: false });
  assert.equal(page.canvas.style.filter, 'saturate(1.6)');
  page.set({ light: true });
  assert.equal(page.canvas.style.filter, '');
  assert.equal(aurora(null, {}).canvas.style.filter, '');
});

test('every uniform the GL renderer sets is declared in its shader', () => {
  const declared = new Set([...FS_COMPOSE.matchAll(/uniform\s+(?:highp\s+)?\w+\s+([^;]+);/g)].flatMap((m) => m[1].split(',').map((n) => n.trim())));
  for (const name of new Set(FS_COMPOSE.match(/\bu[A-Z]\w*/g))) assert.ok(declared.has(name), name);
  assert.ok(declared.has('uLight') && declared.has('uSaturate'));
  // lowp, a sampler's default, may read a half-float Store back at 8 bits.
  assert.match(FS_COMPOSE, /uniform highp sampler2D uField;/);
});

test('set() turns a moving page light on its next frame, in both renderers', () => {
  const moving = { ...env, reduced: false };
  const { canvas, calls } = recordingGL();
  const opts = optsWith({});
  runGL(canvas, opts, moving);
  frames.shift()(1000);
  opts.light = true;
  frames.shift()(2000);
  assert.deepEqual(calls.filter((c) => c[1] === 'uLight').map((c) => c[2]), [0, 1]);

  frames.length = 0;
  const { canvas: flat, out } = floatCanvas();
  const o = optsWith({});
  runCPU(flat, o, { ...moving });
  frames.shift()(1000);
  const dark = out.img.data[1];
  o.light = true;
  frames.shift()(2000);
  assert.ok(dark < 128 && out.img.data[1] > 128, `${dark} then ${out.img.data[1]}`);
});

test('with reduced motion, set({ light }) redraws the still frame at the same instant', () => {
  const { canvas, calls } = recordingGL();
  matchMedia = () => ({ matches: true });
  document.createElement = () => ({ style: {}, remove() {}, ...canvas });
  const page = aurora(null, { saturate: 1.35 });
  page.set({ light: false });                              // before the first frame: nothing to redraw
  assert.equal(calls.filter((c) => c[0] === 'drawArrays').length, 0);
  frames.shift()(1000);
  assert.equal(frames.length, 0, 'one still frame');
  page.set({ light: true, saturate: 1.6 });
  page.set({ saturate: 2 });
  page.set({ hue: [10, 20] });                             // as before: hue waits for a moving page
  const sent = (name) => calls.filter((c) => c[0] === 'uniform1f' && c[1] === name).map((c) => c[2]);
  assert.deepEqual(sent('uLight'), [0, 1, 1]);
  assert.deepEqual(sent('uSaturate'), [1.35, 1.6, 2]);
  assert.equal(new Set(sent('uT')).size, 1, 'the same instant');
  assert.equal(frames.length, 0, 'and still no animation');
});

test('the Store between the passes: 8-bit as before, half-float with light where the GPU can draw one', () => {
  const stores = (gl) => gl.calls.filter((c) => c[0] === 'texImage2D').map((c) => [c[3], c[7], c[8]].join(' '));
  const run = (gl, opts) => { runGL(gl.canvas, optsWith(opts), env); frames.shift()(1000); return stores(gl); };
  const eight = 'RGBA RGBA UNSIGNED_BYTE', half = 'RGBA16F RGBA HALF_FLOAT';
  assert.deepEqual(run(recordingGL(), {}), [eight]);
  assert.deepEqual(run(recordingGL(), { light: true }), [half]);
  assert.deepEqual(run(recordingGL({ extensions: ['EXT_color_buffer_half_float'] }), { light: true }), [half]);
  assert.deepEqual(run(recordingGL({ extensions: [] }), { light: true }), [eight]);
  assert.deepEqual(run(recordingGL({ draws: ['RGBA'] }), { light: true }), [half, eight], 'refused, so 8-bit');

  const gl = recordingGL(), opts = optsWith({});
  runGL(gl.canvas, opts, { ...env, reduced: false });
  for (const light of [false, true, true, false]) { opts.light = light; frames.shift()(1000 * (frames.length + gl.calls.length)); }
  assert.deepEqual(stores(gl), [eight, half, eight], 'set({ light }) changes the Store, once each way');
});

test('the Canvas 2D fallback redraws its still frame for set({ light }) too, even at a frame cap under 1', () => {
  const { canvas, out } = floatCanvas();
  matchMedia = () => ({ matches: true });
  document.createElement = () => ({ style: {}, remove() {}, ...canvas });
  const page = aurora();
  frames.shift()(1000);
  const dark = [...out.img.data];
  page.set({ light: true, fps: 0.5 });
  close(out.img.data.slice(0, 3), lighten(dark.slice(0, 3).map((v) => v / 255), 1).map((v) => v * 255), 1e-9, 'light');
  page.set({ light: false });
  assert.deepEqual([...out.img.data], dark);
  assert.equal(frames.length, 0);
});

test('an undefined saturate is 1 with light, as it is without', () => {
  const { canvas, calls } = recordingGL();
  runGL(canvas, optsWith({ light: true, saturate: undefined }), env);
  frames.shift()(1000);
  assert.deepEqual(calls.filter((c) => c[1] === 'uSaturate').map((c) => c[2]), [1]);
});
