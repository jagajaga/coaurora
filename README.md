<div align="center">

# coaurora

**A WebGL aurora background that is, internally, a Store comonad.**

Zero dependencies · ~6 KB · WebGL2 two-pass renderer with a Canvas-2D fallback · band-free on any display.

[**Live demo →**](https://jagajaga.me/coaurora/)

<a href="https://jagajaga.me/coaurora/"><img src="demo.png" alt="coaurora — drifting green aurora curtains" width="415"></a>

</div>

---

## Install

```bash
npm i coaurora
```

```js
import { aurora } from 'coaurora';

const bg = aurora();              // full-page green aurora behind your content
bg.set({ speed: 0.8, tilt: 30 }); // live-tweak
bg.stop();                        // tear down
```

Or straight from a CDN, no build step:

```html
<script type="module">
  import { aurora } from 'https://esm.sh/coaurora';
  aurora();
</script>
```

## Options

```js
aurora('#bg', {
  curtains: 16,          // number of curtain bands
  hue:      [85, 165],   // colour band [low, high] in degrees — green → teal
  thickness:0.6,
  brightness:1,          // line brightness — scales the curtains; the floor is untouched
  speed:    1,
  blur:     1.5,         // the comonadic 3×3 neighbourhood radius (0 = off)
  tilt:     22,          // degrees
  floor:    '#030503',   // lifted black floor
  dither:   true,        // TPDF blue-noise temporal dithering (kills banding)
  light:    false,       // a light page: near-white floor, pale curtains (below)
  fps:      30,
  reducedMotion: 'auto',
});
```

Presets: `aurora('#bg', { ...presets.ice })` — `jagajaga` (green), `ice`, `ember`, `violet`.

### Light pages

```js
aurora('#bg', { light: true, saturate: 1.6 });
```

`light: true` draws the aurora for a light page: the CSS filter `invert(1) hue-rotate(180deg) saturate(s)`
applied to the picture, so the floor turns near-white and each curtain becomes a pale tint of its own hue
(`hue` still names the hues you see). `saturate` is that filter's `s`.

Don't put that filter on the canvas yourself. A CSS filter runs after the shader, on the 8-bit colour it
has already dithered, and re-quantises it: several levels land on one, the dither's steps merge and the
bands come back. `light` does the same steps in the shader, after the blur and before the dither, so the
dither is still the last thing to touch the colour. The turn also spreads the levels apart, so with `light`
the Store between the two passes is half-float where the GPU can draw one. Devices that can't (no WebGL2, or
no float colour buffer) fall back to 8 bits, and faint rings can remain there. Off by default.

---

## The background is a comonad

A **`Store s a`** is a pair: a function `peek : s → a` and a focused position `pos : s` — *a value of type `a` living in a space `s`, with one position singled out*. Here `s = Coord` (a pixel) and `a = Colour`, so the aurora is a `Store Coord Colour`: the whole green field, plus the pixel we're looking at.

```
extract w    = w.peek(w.pos)                      -- the colour under the focus
extend  f w  = Store(p => f(seek(p, w)), w.pos)   -- recompute the WHOLE field,
                                                     each point free to consult
                                                     its neighbourhood
seek  p w    = Store(w.peek, p)                    -- move the focus
```

`extend` is the dual of monadic `bind`: instead of *sequencing* effects it *spreads* a local computation across every position. The whole picture is a pipeline of `extend`s, read off at each pixel:

```
picture = extract . extend dither . extend blur . extend curtains $ positions
```

(With `light: true`, `extend light` sits between the blur and the dither.)

1. `extend curtains` — light the 16 Gaussian curtain bands at every position.
2. `extend blur` — average each point's **3×3 neighbourhood** (`peeks`). This is the canonical comonadic op — genuine neighbourhood work, not just `fmap`.
3. `extend dither` — add blue-noise (below).
4. `extract` — read the colour out at each pixel.

### A fragment shader *is* this comonad

| comonad | GLSL |
|---|---|
| `peek` | the shader body |
| focus | `gl_FragCoord` |
| `extract` | evaluating one fragment |
| `extend f` | the GPU dispatching `f` over **all** fragments |

So the GPU renderer is the comonad, compiled — as a **two-pass pipeline**:

- **pass 1** renders `extend curtains` into an off-screen **texture** — the `Store`, *materialised*;
- **pass 2** is `extract . extend dither . extend blur`, where the **texture sampler is `peek`**, a **neighbour tap is `peeks`**, and the **3×3 average is `extend`**.

The `src/cpu.js` fallback spells the same thing out in plain JS with `Store` / `extract` / `extend` / `seek`. Read [`src/store.js`](src/store.js) and [`src/shaders.js`](src/shaders.js).

---

## Why it never bands

Smooth dark gradients band on 8-bit displays. coaurora fixes it the way signal theory says to:

- **TPDF dither, 2 LSB.** Triangular-PDF noise (two summed uniforms) makes the quantization error's *mean and variance* independent of the signal — the formal condition for no contouring.
- **Applied last,** right before the 8-bit write (no blur after it to average it away; with `light`, the colour change comes before it too).
- **Blue noise** (interleaved-gradient), so the residual noise sits above the eye's sensitivity peak — invisible grain.
- **Temporal:** the pattern shifts each frame by a golden-ratio offset; your eye integrates ~3–4 frames toward the true value → ~1–2 extra effective bits.

---

## Bonus: the screensaver

The aurora turned out to be a pretty good screensaver — so it's also one. Native
**macOS** (Swift + Metal, rendering at 16-bit float with an extended-sRGB
colorspace: a true 10-bit+ path no browser allows) and **Windows** (`.scr`,
C + OpenGL, running the web shader near-verbatim). It lives on the
[`screensaver` branch](https://github.com/jagajaga/coaurora/tree/screensaver),
with prebuilt binaries on the
[releases page](https://github.com/jagajaga/coaurora/releases).

## Notes

- The canvas sits at `z-index:-1`, so keep your page's backdrop on `html` (or leave `body` transparent) — an opaque `body` background would paint over it.
- Honours `prefers-reduced-motion` (renders one static frame).
- Render resolution tracks device pixels, capped at `resolutionCap` to keep the GPU honest.
- The curtains are analytic, so the GPU path is one curtain evaluation per pixel plus a cheap blur pass.

## License

MIT © [Arseniy Seroka (jagajaga)](https://jagajaga.me)
