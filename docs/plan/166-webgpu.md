# 166. WebGPU coverage and playback

See [the updated measurements and dithering limits](167-webgpu-coverage.md) for the next round of coverage.

**Settings → Performance → WebGPU acceleration** starts on and stays local to this browser. The switch affects the next render. Saved filters, looks, links and projects work with either setting. The library requires `webgpu: true` on the worker request.

## What can run

Run `npm run report:webgpu` to check the current catalog and bundled looks. `node scripts/report-webgpu-presets.mjs --json` lists the settings that qualify, mixed groups and remaining blockers. The report uses the editor’s preset resolver and the worker planner for opaque 640 × 360 frames. No adapter is needed.

| Coverage at the time of this change                                  |      Count |
| -------------------------------------------------------------------- | ---------: |
| Distinct filter implementations with at least one compute path       |        109 |
| Picker entries using those implementations, including named variants | 113 of 391 |
| Picker entries eligible with their default settings                  | 110 of 391 |
| Bundled looks eligible end to end                                    |  66 of 194 |
| Additional looks containing an eligible group                        |         15 |
| Individual steps eligible in isolation                               | 318 of 480 |

These counts describe which settings the planner understands. Speed, memory, input pixels and device support decide which path actually runs. To see which renderer ran, enable **Menu → View → Show filter timings**. These labels are off by default. For example, **1 ms WebGPU** means the worker reported about one millisecond for that step or group. WebGPU reports the group time on its first filter. Combined WebGL color filters report it on the last one. The other steps say **Grouped**. Hover the dot beside a filter for a quick reading, or open **Quality → Frame profile** for the breakdown. Both work with the labels off.

- **Color and dithering** include high-precision adjustments, curves, gradients, LUTs, Ordered, Quantize, Halftone and Pixelate. The last four support compatible palettes of up to 256 colors using RGB, approximate RGB, HSV, Lab or OKLab. **Top N by frequency** can use an exact GPU histogram from 262,144 pixels. It excludes invisible pixels and falls back to CPU counting if the table fills.
- **Neighborhood, warp and print effects** include Gaussian Blur, Sharpen, Bloom, CLAHE, Flip, Mirror, Droste, Facet, Cross Stitch, Mezzotint, Stamp, Anime Rim Light, Oil painting, Woodcut and Lenticular. Color halftone (RGB) supports even pitches from 4 through 16 with the identity palette. Blur intermediates use half-float storage. On first use the worker draws one pixel into a WebGL half-float texture to check how the device rounds a fragment, then matches that rounding in WebGPU. The last Bloom pass combines the three scales at full precision.
- **Compositing** includes strength, masks, linear-light mixing, branch inputs from the original picture or an earlier step, and all ten branch blend modes. A branch keeps its base until the join. A preview of its last step shows the blend.
- **Motion** includes Temporal Edge, Temporal AA and Long Exposure. Blend and Running Average can follow other filters. Max and Additive require an exact prefix because of their brightness threshold. Shutter and temporal chains with branches or strength masks use the existing renderer.

The compute path uses fixed WGSL. Editable shaders, transparent filter inputs, native Display P3, painted areas, reduced-resolution entries and unsupported options keep their established paths. The worker can process a compatible group of at least two steps in a mixed chain. Only exact transforms can precede another renderer because diffusion can spread a one-byte difference. For example, Floyd-Steinberg stays sequential while a following Vignette and Pixelate can run together on WebGPU.

## Intermediate images

**Pin all previews** defaults to off. Turn it on with Alt+P or use **Preview → Pin preview** for one filter. Hold **Q** to compare a filter with its input.

| Situation                | What the editor keeps                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| Playing with no previews | The final picture and any history required by a filter                                        |
| Markers along the chain  | Up to 96 pixels on the long edge, drawn four times per second                                 |
| Hover or pinned preview  | Up to 200 pixels. Hover draws ten times per second                                            |
| Compare                  | Up to 1024 pixels for each side, using the same completed frame                               |
| Still or paused frame    | Full step results for later edits, including a final pass if pause repeats the last timestamp |

The editor shares a full-size final step with the display when both use the same pixels. During playback it returns an uncached canvas to the pool once the next frame has taken its place.

Playback requests only the relevant entry IDs. The largest request for an ID wins for that frame. WebGPU downsamples during the same submission and returns thumbnails separately from full-size history. With no worker, the editor copies only requested previews during each step and releases spent canvases. A high-precision group renders the requested prefix from its original input. Resuming a chain never uses a rounded preview. A comparison starting at the source uses the input after grayscale conversion.

When a filter needs history, the worker returns the required full-size buffers for recovery. A bounded GPU cache reuses a history only if it matches the supplied committed frame. A seek, failed draw or worker restart can safely resume from the editor’s buffers.

## How the worker chooses

1. The exact packed path handles compatible Invert, Posterize and non-linear Grayscale operations directly. Other candidates require WebGL acceleration and at least 16,384 pixels.
2. When settings repeat, the worker starts sampling on the third eligible frame. Multi-step comparisons wait for picture detail so a flat title card cannot decide how to render a moving scene. During playback it returns the existing renderer’s frame before running a comparison. Only one comparison can run at a time. Frames that arrive while it’s busy skip the trial. Of four completed WebGPU trials, the first is a warm-up. Both backends discard their first timing. The warm median must improve by more than 5%. If the worker drew another frame while waiting for the GPU, it can confirm the timing on up to three ordinary WebGPU frames after pixel checks pass. Each confirmation frame renders once.
3. The worker checks the sampled output, full step results and saved input history within one byte per channel. An intermediate group before another backend must match exactly. Thumbnails must have the same dimensions and stay within one level on average. Stateless candidates also run a small gradient, noise and edge check to catch errors hidden by a static opening frame. Two or more geometric resampling steps must match that check exactly. For a hard decision such as an Ordered threshold or a CLAHE bin, the worker also compares the preceding steps of this small test picture byte for byte. A correct final color can hide an upstream rounding difference until the scene changes. On software adapters, sampled multi-step results must match exactly. Before a hard decision, software adapters also require byte-exact transforms such as Invert or Flip.
4. Decisions are local to the worker and bounded to 128 configurations. They include dimensions, actual settings, palettes, previews, branches and color mode. A replacement device or restored graphics context triggers fresh checks. No adapter, a lost device, unsafe thresholds or excess memory use returns the frame to the existing renderer.
5. For full-size video without history, the editor can compare pixel transfers with `ImageBitmap` between 262,144 and 8,388,608 pixels. The worker signals eligibility after a successful hardware render. The editor skips bitmap trials on fallback adapters. It alternates up to six frames of each kind, discards the first of each and keeps bitmaps only for a median improvement over 5%. Two clearly slow warm transfers stop the trial early. Successful bitmap output includes no duplicate full pixel buffer. The worker can replay the same input snapshot as pixels if the adapter declines a frame. Capture and display still use a canvas.

## Reproducing the checks

With Playwright Chromium installed, set `PLAYWRIGHT_GPU=1` and choose the ANGLE backend for the machine, such as `PLAYWRIGHT_ANGLE=metal` on macOS. The WebGPU benchmark defaults to Metal on macOS and GL elsewhere. Check the adapter and renderer printed by the benchmark.

- `npm run bench:webgpu` exercises the registered implementations, extra settings, palette distances, transfers, branch joins, previews, history recovery and mixed groups.
- `WEBGPU_PLAYBACK=1 npm run bench:webgpu` measures worker round trips during startup and steady playback. It reports the median, peak and first WebGPU frame, including a chain with a 96-pixel preview.
- `WEBGPU_LOOKS=1 npm run bench:webgpu` runs the serialized looks in both gamma modes. It compares automatic output to the existing renderer, including changed inputs after calibration. Add `WEBGPU_HD=1` for a 1280 × 720 test with two distinct noise patterns, a ramp and a checkerboard.
- `WEBGPU_TRANSITIONS=1 npm run bench:webgpu` starts each eligible non-temporal filter on black and compares later ramps, noise, textures and single-pixel grids with the existing renderer. Add `WEBGPU_SOFTWARE=1` to any of these WebGPU runs to exercise Chromium’s software adapter. Use `WEBGPU_FALLBACK=1 npm run bench:webgpu` to check playback, transparency and previews without an adapter.
- `npm run bench:color` compares fused and separate operations in a worker and checks all 31 Posterize levels. `npm run test:gl` verifies the WebGL fallback.

In one Chromium run on Apple M4 with ANGLE Metal, the following medians cover five warm 640 × 360 frames after calibration. Numbers vary with load and hardware.

| Chain                                         | Existing (ms) | Automatic (ms) |
| --------------------------------------------- | ------------: | -------------: |
| Brightness/Contrast → Levels → Sepia → Curves |           2.3 |            1.4 |
| Vignette → Sharpen → Pixelate                 |           4.8 |            1.0 |
| Ordered                                       |           1.9 |            0.9 |
| CLAHE                                         |           4.0 |            3.4 |
| Temporal Edge                                 |           2.1 |            1.1 |
| Floyd-Steinberg → Vignette → Pixelate         |          23.4 |           20.1 |

Bloom alone stayed on WebGL. Calling the worker renderer directly at 1280 × 720 measured 6.4 ms on WebGL and 2.9 ms on WebGPU for Invert → Posterize → Grayscale. On two runs of the 1280 × 720 look fixture, automatic selection used WebGPU for 53 of 66 candidates in sRGB and 51–52 in linear light. All automatic results passed the pixel check. Examples that stayed on the existing renderer include Caustic Pool and Underwater, where refraction amplified an upstream rounding difference.

In three 1280 × 720 playback runs, Vignette → Sharpen → Pixelate switched to WebGPU on frames 17–20. With a 96-pixel preview of Sharpen requested on every frame, it switched on frames 11–12. The ranges below cover the three runs on the same M4. Each cell gives the range of per-run medians, except for the peak column.

| Vignette → Sharpen → Pixelate | Existing (ms) | Auto, first 16 (ms) | Peak in first 16 (ms) | Auto, last eight (ms) |
| ----------------------------- | ------------: | ------------------: | --------------------: | --------------------: |
| No preview                    |     14.8–31.3 |           16.3–34.3 |             19.2–43.7 |               3.6–6.7 |
| With preview                  |     22.1–28.3 |           20.5–28.9 |             28.6–43.1 |               5.2–6.7 |

These timings include worker messages and exclude decoding and painting to the screen. Both renderers share the GPU, so a busy device or a cold shader can still miss a frame.
