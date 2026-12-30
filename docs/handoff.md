# Rendering handoff · 31 December 2026

[Live app](https://gyng.github.io/ditherer/) · [Pages deployments](https://github.com/gyng/ditherer/actions/workflows/deploy.yml) · [CI](https://github.com/gyng/ditherer/actions/workflows/ci.yml) · [Changelog](../CHANGELOG.md)

## What changed since 58c853f4

**Median Cut** now samples video, builds the palette and maps the frame in
one WebGPU submission on eligible devices. RGB and Lab support **Mid**,
**First** and **Average**. Links, projects, defaults and exports require no
migration. The previous release covered the dither fixes, renderer explanations
and cumulative Glitch.

For a quick check, open a 720p video, add **Median Cut** and play it for
several seconds. Hover its timing for the renderer decision. Try **Lab**,
then turn WebGPU off in **Settings** and compare the same frame.

**Firefox** now reads WebGPU results without waiting for its 100 ms poll.
`mapResult` in [device.ts](../packages/ditherer-filters/src/gpu/device.ts)
submits empty command lists until the buffer maps. Use it for every readback.
On the M4 in Firefox 162 at 720p, 17 of 25 dithers chose WebGPU in a short
run, up from 3. Riemersma went from 41 to 10 ms and an Invert still from
100 to 4 ms. Timers there have 1 ms steps, so close races can go either way.

Test Firefox in a normal window. Headless Firefox on macOS exposes
`navigator.gpu` but never returns an adapter.

**Filters** were checked against independent answers ([177](plan/177-known-answers-and-cameras.md)),
and the simulations against the devices they imitate ([179](plan/179-simulation-audit.md)).
Many saved looks draw differently. The changelog lists each one.
[178](plan/178-reference-looks.md) covers the maps, prints and decades.

Known limits: **POV Bands** keeps its old memory limit above 720p, **Temporal AA** can
flicker by one level, and **Rolling Shutter** has only been tried on synthetic motion.
Not tested: Firefox on Windows and a real GPU on Linux.

## Where to investigate

- [Palette builder and limits](plan/176-webgpu-median-cut.md) covers the
  8,192-sample minimum and 128 MiB scratch ceiling. Outside that range the
  worker builds the palette. Matching can still use the GPU.
- [Renderer selection](plan/167-webgpu-coverage.md) explains the automatic
  speed and image checks. Check the timing tooltip before diagnosing a
  fallback. A device may expose WebGPU without offering a worker adapter.
- [Chain planning](../packages/ditherer-filters/src/gpu/chain.ts) limits
  earlier steps to known exact transforms. [Routing](../packages/ditherer-filters/src/gpu/route.ts)
  decides whether the frame can stay on the GPU for presentation.

## Playback measurements

On Apple M4 with Chromium 161 and Metal, the same clips ran with automatic
selection before and after the change. Each row uses 52 decoded frames.
Times are median milliseconds for the last 26, including worker transfer
and drawing, excluding decode. All 260 new results matched the WebGPU-off
control byte for byte. These timings vary by hardware and load.

| Clip and settings                       | 58c853f4 | New |
| --------------------------------------- | -------: | --: |
| Akiyo 720p, RGB                         |     10.0 | 7.3 |
| Rush Hour 720p, RGB                     |     12.7 | 7.3 |
| Rush Hour 720p, Lab                     |     16.3 | 9.0 |
| Rush Hour 1080p, RGB                    |     20.6 | 4.6 |
| Akiyo 720p, Invert then Median Cut, RGB |     12.4 | 9.4 |

## Release checks

Run these checks one at a time on a machine with WebGPU.

```sh
npm run check:quick
npm run build
npx playwright test test/e2e/gl.smoke.spec.ts test/e2e/webgpu.smoke.spec.ts --project=chromium --workers=1
WEBGPU_PALETTES=1 WEBGPU_HD=1 npm run bench:webgpu
WEBGPU_DITHERS=1 WEBGPU_HD=1 npm run bench:webgpu
```

CI uses a software adapter on Linux. Drawing to an `OffscreenCanvas` through
WebGPU crashes Chromium 161 there, even for a plain clear. The editor never
does this on a software adapter, so Median Cut checks its bitmap transfer
only on hardware. Run `WEBGPU_PALETTES=1` above to cover it.

Pushes to `main` deploy via Pages while CI runs. Check both workflows for
the same commit, then open the live app in a clean browser. Close all old
tabs if an installed app still shows an older build.

**Still to verify on hardware** — Windows Firefox playback. The readback
fix was only measured on macOS. Record the browser, GPU, working size and timing tooltip. Full
sampling at 4K passed the image checks on the M4. It can exceed a video
frame budget, so start with the default sample step of 2.
