# 167. WebGPU playback and filter coverage

**Settings → Performance → WebGPU acceleration** is on by default. It allows the worker to use WebGPU when the current settings, output and timings qualify. Turning it off applies to the next render. The preference stays in this browser. Saved looks, projects and shared links keep the same filter settings.

To see which renderer drew a frame, turn on **View → Show filter timings** or open **Quality → Frame profile**. A chain can use more than one renderer. A group submitted together has one total time. Its remaining steps are marked as fused. The adaptive resolution and Live budgets use the most expensive step from the reference measurements to decide where to reduce work.

A single filter’s worker time includes waiting for its finished pixels. In a longer chain the worker can submit several WebGL draws before it reads the result. Those individual times can exclude a shared wait. Use the total in **Frame profile** to judge whether the full chain fits the frame budget. Renderer comparisons include readback either way.

## Coverage on 31 December 2026

The [planning report](../../scripts/report-webgpu-presets.mjs) uses an opaque 640 × 360 video frame, the editor's preset resolver and the worker planner. It can run without a GPU. A supported step may still use the original renderer at another size, with a different palette or when the measured speed or pixels do not qualify.

| What the planner can run                                                   |      Count |
| -------------------------------------------------------------------------- | ---------: |
| Distinct filter implementations with WebGPU code                           |        385 |
| Picker entries with at least one eligible configuration, including aliases | 389 of 391 |
| New video picks at their default settings                                  | 388 of 391 |
| Dithering defaults                                                         |   25 of 25 |
| Complete looks                                                             | 185 of 194 |
| Additional looks with a group the worker can accelerate                    |          6 |
| Individual preset steps that qualify in isolation                          | 475 of 480 |

A WebGPU path can include CPU work. For example, K-means starts from the same seeded samples as the reference filter. Delaunay reuses the same triangles. The vectorscopes compute their traces on the GPU and keep the shared Canvas drawing for text and scales. The worker times the whole operation, including CPU preparation, uploads, readback and requested previews.

### Cases that use the existing renderer

- **Program** and **Custom shader** run user code through their existing execution paths. The compute renderer uses built-in code only.
- **Glitch** defaults to browser JPEG corruption for library calls and stills. New video picks use seeded BMP shifts at four changes per second, which can run on WebGPU. **Cumulative** can use the same path with up to 64 combined hits. Larger stacks use the byte encoder.
- **CRT Degauss** is idle until triggered in its default manual mode. A manual pulse can use WebGPU with an identity palette. Automatic triggers keep WebGL. Motion and Flow use the previous input, while Scene Cut and Luma Spike use the running average.
- **Mavica FD7** can run alone on WebGPU. It shares the original white balance and JPEG settings, and restores the picture from the 640 × 480 sensor when the source exceeds that size. Selecting **Native resolution ceiling** keeps the existing renderer.
- **Motion Vectors** can run a 12-pixel **Luma** grid with a 6-pixel search radius on WebGPU during playback. The first frame establishes a reference. Later frames can use a compute pass to find the best displacement for each block. The original drawing code still handles smoothing and glyphs. Split channels, other grid sizes and other search radii use the original path.
- **Anime Cel**, **Anime Background**, **Golden Hour Anime** and **Neon City Anime** keep their opening grades or sky on the original renderer. A one-level change there can move an outline or change which region a later filter selects. The worker can accelerate the remaining steps. In **Lantern Dungeon**, Relight keeps the original depth samples and the worker times Stable Dither separately.
- **Vaporwave Dither** and **Synthwave Dither** keep their original Floyd-Steinberg scan with Oklab color matching. The worker can still accelerate Bloom and Chromatic aberration in Vaporwave Dither. **Mavica Photo** combines a camera that runs alone with more filters. **Dropped Packets** uses JPEG corruption in Glitch. Neither chain has a suitable group to accelerate.
- A supported filter can require the original source, a particular palette, opaque pixels or a fixed working size. Pixel art upscale currently runs alone. Unsupported combinations retain their original order and settings. A mask, branch, temporal dependency or selected resolution cannot be dropped to make a chain fit.

## What can look different

Parallel error diffusion divides a moving video frame into overlapping sections. Riemersma follows shorter sections of its curve. Individual dots can move. The worker checks alpha and legal output colors throughout the picture for direct diffusion, then checks local tone and contrast. Once a later effect mixes colors, the final check compares the picture after that effect. A changing dot pattern is unsuitable as input to another hard threshold.

For [direct diffusion](../../packages/ditherer-filters/src/gpu/diffusionQuality.ts), the check starts from the actual input at the filter's working resolution. It runs a scalar scan with the selected kernel, direction, palette, distance and transfer function. Neighboring pixels prime the row scan. Riemersma starts from the preceding part of the full Hilbert curve. An input made entirely of exact inks must remain unchanged.

The worker samples 4,096 pixels on a typical trial and can check up to 8,192 before rejecting a result. It compares 16 × 16 blocks, allowing up to 5 bytes of mean absolute difference in block colors, with at most 4% of the checked area above 14. It checks the change in horizontal and vertical edge contrast for each channel separately. Sampling is an estimate. [Kernel checks](../../scripts/gpu-diffusion-kernels.mjs) cover scan order, weights and known signals separately. A speed comparison still times the normal implementation, including readback, but matching its exact dots earns no advantage.

On 20 frames of the bundled Akiyo clip, Floyd-Steinberg with the CGA NTSC palette could turn a brown patch on the subject’s shoulder teal. At 5.5 seconds the patch averaged RGB (175, 149, 138) in the source and (33, 150, 140) in the old sequential scan. Limiting how far an out-of-gamut color can carry error brought it to (174, 148, 138) in WASM and (175, 148, 138) in WebGPU.

Across those frames, mean absolute channel error against the source fell from 7.81 to 4.31 for WASM and measured 4.20 for WebGPU. This diagnostic averages 16 × 16 blocks in linear light, converts the means to sRGB bytes and weights partial blocks by area. It measures broad color drift on that clip. It cannot establish whether a particular diffusion kernel is correct.

- Both `isAnimating` and `hasVideoInput` are required. Still images and frame-by-frame exports keep the original scan sequence. Saving or copying the playing frame, recording in real time or capturing a live source takes the displayed result. To keep the original sequence in those captures too, disable WebGPU before playback.
- The parallel path handles the default horizontal scan, vertical scans and alternate row patterns. It declines perceptual error diffusion and nonzero temporal feedback. Supported fixed-direction binary scans use an ordered wavefront.
- Custom palettes have limits on color count and frame size. Floyd-Steinberg accepts opaque RGB palettes containing black and white, including **WPLACE_SIMPLE** and **WPLACE_COMPLETE**, with **RGB** or **RGB (perceptual approx.)** matching. A guard checks accumulated error so a saturated field that drifts too far falls back.
- Atkinson and Riemersma have separate feedback limits. Riemersma keeps the original scan for feedback above 1 and for custom palettes with a memory length above 32. With a custom palette and falloff above 0.125, it keeps the original scan above 16.
- The worker waits for detail before timing a parallel scan. Solid title cards do not count against an existing timing decision. Jarvis falls back on solid fields near one-third coverage, where the scan can settle into a different texture. Software adapters skip automatic Stable Dither motion searches.

For ordinary color passes, the worker checks exact alpha and permits small RGB rounding differences. At threshold or palette boundaries it checks the inputs as well as the result. A dot of ink, a nearest-color decision or a moving average has different failure modes from a smooth gradient. [Precision checks](../../packages/ditherer-filters/src/gpu/precision.ts) select the test and [visual checks](../../packages/ditherer-filters/src/gpu/visual.ts) set the limits for textures, ink edges and clusters. K-means, for example, must keep the same swatches even when a few pixels are equidistant.

Two inputs need extra checks. In **Pen and Wash**, the worker checks the unblended ink separately from the watercolor texture. A partial **FFT Dephase**, used by **Ghost Self-Portrait**, also tests a repeating pattern. Opposite rounding at a half turn can reverse that pattern. If the renderers disagree, the worker keeps the existing implementation.

On an active CRT Degauss pulse, a distorted channel can land on an adjacent pixel at a sharp edge. The worker bounds how often this happens and checks the overall color error. Mavica FD7 can round highlights differently within a JPEG block, especially with flash. Both checks require identical alpha. These allowances apply only to a single filter’s finished picture.

## How a worker chooses

Hover a timing in the filter list or **Quality → Frame profile** for the decision behind the current draw. Worker clients can read `stepTimes[].webgpuReason`. A browser may expose the API without granting an adapter to the worker. That case has a separate reason from WebGPU being off, a device error, or the filter missing the speed target.

1. Start with the current WebGL, WASM or JavaScript implementation while the optional WebGPU code loads. For video diffusion at or above 262,144 working pixels, a cold worker gives WASM up to 80 ms to load once when enabled. This avoids blocking later frames behind a long initial JavaScript scan. The wait is outside the timing comparison. The library requires `webgpu: true`. The editor retains its local preference. Small, exact transforms also have a packed byte path.
2. For a repeated eligible workload, keep warm reference timings and discard cold startup timings. During playback, send the frame to the editor before running the comparison and keep at most one comparison in flight. An outstanding trial never adds another pending trial. The GPU and reference renderer can still contend for the same device.
3. Verify the output, intermediate pictures and history, and test a change of scene for eligible stateless chains. The timing key includes resolution, filter settings, device generation and output requirements. Closely related animated settings can share a measurement when they preserve the same computation and precision checks.
4. A clear win can switch after the comparisons. A close or noisy result needs three ordinary frames with a median at least 5% faster. After five sustained slow draws, the worker checks four reference frames and up to three ordinary GPU frames. If a win depends on a slower reference, the worker checks it once more. A rejected segment can be folded back into the normal chain so a failed attempt does not keep causing extra readbacks.
5. Handle missing adapters, failed submissions, a stalled driver or a lost device by using the original path. A new device has to qualify again. History is committed from completed frames, with separate input, output and moving-average buffers. A failed comparison cannot advance a simulation. A transparent frame or incompatible history falls back where opacity is required.

The editor gives calibration up to 20 sampled frames or half a second at each working size. Two frames averaging over three target frame intervals can still prompt an early reduction. During calibration the editor counts the estimated copy cost once per frame. If a full-size WebGPU frame was already in flight and finishes within budget, Auto keeps full size. Manually chosen filter resolutions remain in force.

A single parallel diffusion filter, Cluster Quantize, Palette Optimizer, N-Candidate or Fax machine can also qualify when **Auto** or a manual setting lowers its working resolution. Each working size has its own timing decision. The worker measures both resizes, draws any thumbnail from the restored picture and compares local tone over the same number of dither dots. A mask, branch, layer or active history keeps the original reduced renderer. To estimate the cost at another size, Auto scales the processing time by pixel count. It adds the measured cost of shrinking and restoring the picture only for sizes below 100%. It uses the whole measured time to decide if a change paid off.

Live can bypass a filter before the worker finishes comparing the renderers. When a comparison is still pending and the filter took less than two frame budgets, Live retries it up to four times at half-second intervals. A slow retry stays off the audience display and leaves feedback unchanged. A timeout, a more expensive draw or an unresolved slowdown uses the regular retry delays. Automatic rehearsals keep their separate time limit.

Playback omits intermediate images by default. A pinned preview uses that entry's requested size and stays separate from full-size history. Live keeps input, output and running averages by step when a slow filter is bypassed. A new look gets separate history. A filter with feedback uses its own result before strength or branch mixing. The editor and Live can time bitmap transfers after a compatible hardware draw. They remeasure when eligibility changes or new settings settle, so a costly earlier look cannot hide a slow transfer. A returned bitmap replaces the final byte buffer. See the [worker API](../../packages/ditherer-filters/README.md#worker-rendering-and-previews) and [original playback design](166-webgpu.md).

## Median Cut during playback

For eligible opaque frames the GPU builds and applies the palette in one submission. It counts repeated colors on the sample grid and preserves their first occurrence for ties. It then splits buckets by weighted population and range. RGB and Lab both support Mid, Average and First. The [implementation notes](176-webgpu-median-cut.md) cover limits and validation.

The worker still builds palettes for small sample grids and for grids that exceed the scratch limit. WebGPU can still match pixels to those palettes. The same speed and quality checks apply to both routes.

## Measurements on Apple M4

### 31 December 2026, before GPU palette construction for Median Cut

In Chromium 161.0.8219.4 with ANGLE Metal, the moving photo test accepted 388 fresh video defaults at each size. All 6,596 frame comparisons per size passed. The table averages each filter’s median over seven frames after ten warm-up frames. The count includes a filter if it used WebGPU on at least four of those seven frames.

| Input      | WebGPU on most frames | WebGPU off |    Auto |
| ---------- | --------------------: | ---------: | ------: |
| 640 × 360  |            228 of 388 |    3.17 ms | 2.43 ms |
| 1280 × 720 |            333 of 388 |   16.32 ms | 9.24 ms |

At 720p, Floyd-Steinberg went from 15.2 to 8.3 ms and Glitch from 21.3 to 10.6 ms. At 360p both stayed on their original paths. At 720p, 24 of 25 dithers switched in the catalog run. Two separate dither runs selected 25 and 23. In the latter, Median Cut and Stucki stayed on their original paths. These measurements include readback and vary with system load. They exclude presentation. See [how to reproduce the checks](#reproducing-the-checks).

### Earlier measurements

These results were collected on 30 December 2026 in Chromium 151.0.7922.34 using ANGLE Metal and a hardware WebGPU adapter. They describe one machine. The worker makes its own choice in each browser.

| Bundled looks | Passed full-chain comparison | Selected WebGPU in sRGB | Selected WebGPU in linear light |
| ------------- | ---------------------------: | ----------------------: | ------------------------------: |
| 195 × 129     |                   185 of 185 |                 169–175 |                         171–173 |
| 1280 × 720    |                   185 of 185 |                 174–177 |                         175–177 |

The ranges show how selections varied across two runs of each size and color mode on this device. The selected looks also passed cuts to gradients, alternating pixels and new textures. The six partially accelerated looks are outside these counts.

A moving photo exercised all 387 eligible picker defaults for 17 frames each. All 6,579 frames per size passed the dimension and visual checks. For each default, the benchmark discards ten startup frames and takes the median time for the remaining seven. The table averages those medians, giving each picker entry equal weight. It includes aliases. Individual results depend on the device and its current load.

| Picture size | WebGPU drew most frames | Faster than reference among those selected | Reference | Automatic |
| ------------ | ----------------------: | -----------------------------------------: | --------: | --------: |
| 640 × 360    |              328 of 387 |                                 324 of 328 |   6.81 ms |   3.39 ms |
| 1280 × 720   |              365 of 387 |                                 365 of 365 |  22.19 ms |  10.49 ms |

At 640 × 360, four selections were slower over the seven measured frames. SDF Stylize, Suminagashi Marbling, Displace (smooth) and Mode 7 took 0.3 to 2.5 ms longer. All four were faster at 720p. A separate 91-frame run at 640 × 360 used WebGPU for SDF Stylize, Suminagashi Marbling and Mode 7. All three ran faster across the last 27 frames. Displace (smooth) stayed on the original path and tied at 3.1 ms. Bokeh switched back to the original path after a slowdown. In another 91-frame run, all four of the earlier slow selections ran faster on WebGPU. Displace (smooth) took 1.2 ms against 1.6 ms on the original path. These worker measurements exclude presenting the result on the screen. The playback checks below include separate editor measurements.

The default dithering suite pans a photo at 1280 × 720. For each filter it alternates the automatic and existing paths on the same input, keeps independent histories, discards ten startup frames and takes the median of the remaining nine. The times include processing and readback inside the worker API. They exclude the benchmark's comparison of the two resulting pictures and the editor's display work.

| Dither            | Original path | Automatic |
| ----------------- | ------------: | --------: |
| Floyd-Steinberg   |       10.4 ms |    3.4 ms |
| Atkinson          |       10.4 ms |    3.8 ms |
| Riemersma         |       34.2 ms |    3.4 ms |
| Ordered           |        4.7 ms |    2.2 ms |
| Stable Dither     |       15.2 ms |    6.8 ms |
| Cluster Quantize  |       67.4 ms |   11.8 ms |
| Palette Optimizer |      145.8 ms |    9.6 ms |

All 25 defaults selected WebGPU in this 720p run. In a repeat, 24 switched. N-Candidate stayed on its original path, taking 20.0 ms with Auto and 20.3 ms with WebGPU off. Only 14 switched on the smaller 193 × 127 input. A small picture often finishes faster on the existing path. Frame size, settings, startup and competing GPU work all affect the result.

N-Candidate searches palettes of 17 to 64 colors in groups of eight. A partial group overlaps the previous one. Since only a lower score can win, a repeated color cannot change a tie. Checks at every size across four algorithms and three color spaces matched the previous search in all 576 cases on both Metal and SwiftShader. A separate 720p run used 32 candidates and both Wplace palettes on a moving photo. Over 27 measured frames after ten startup frames, the median went from 33.6 to 27.6 ms for the 31-color palette and from 63.0 to 52.1 ms for the 64-color palette. In a repeat the medians went from 33.1 to 27.6 ms and from 62.2 to 51.9 ms respectively.

For Floyd-Steinberg with Wplace palettes, a separate sweep on the same device accepted 34 of 80 HD photo cases, up from 9 before allowing for rounding across scan sections. The guard stays stricter with non-linear perceptual RGB, where saturated reds can shift. A separate 620-frame test of dark gradients, wipes and shadow fills accepted 408 cases. All accepted results passed the tone and palette checks.

The playback benchmark sends frames to a real worker. It measures six frames with WebGPU off before and after each run, discarding three warm-up frames each time. This checks whether changes in load skew the comparison. The table gives median round-trip times with the size and input held constant. Frame numbers start when WebGPU is enabled.

| Filter and size        | Off before | First 16 on | Last 8 on | Off after | First WebGPU frame |
| ---------------------- | ---------: | ----------: | --------: | --------: | -----------------: |
| Floyd-Steinberg, 1080p |    23.9 ms |     24.8 ms |    9.4 ms |   24.9 ms |                 10 |
| Riemersma, 1080p       |    77.6 ms |     79.8 ms |   10.0 ms |   77.3 ms |                 13 |
| Floyd-Steinberg, 4K    |   115.1 ms |    118.6 ms |   41.7 ms |  241.7 ms |                 13 |
| Riemersma, 4K          |   340.6 ms |    344.7 ms |   30.6 ms |  349.5 ms |                 13 |

At 4K the first frames can still take hundreds of milliseconds. The two control runs for Floyd-Steinberg differed considerably, so the size of the gain is less certain. Bloom kept WebGL at both sizes. The editor's **Auto** quality setting can adjust the working size during playback.

At 720p, Vignette → Sharpen → Pixelate took 13.2 ms per frame before enabling WebGPU and 5.4 ms over the last eight frames. A separate run with a pinned 96-pixel preview took 7.2 ms over the last eight frames. In Live, the same chain on changing frames took 15.1 to 42.2 ms before enabling WebGPU and 3.6 to 8.1 ms over the last eight frames across five runs, including the draw to the audience canvas.

The editor playback test uses Invert → Posterize → Grayscale on changing frames with a 96-pixel preview of Posterize. It includes taking a canvas snapshot, processing it in the worker and drawing to the output canvas. It excludes video decoding and browser compositing. Each range covers the median times from two runs. The worker and display can still share GPU time during calibration.

| Editor output |    Off before |    Last 8 on |      Off after |
| ------------- | ------------: | -----------: | -------------: |
| 1280 × 720    |  14.0–14.6 ms |   4.4–4.5 ms |   14.5–15.3 ms |
| 1920 × 1080   |  23.5–24.1 ms |  9.8–10.0 ms |   22.1–24.5 ms |
| 3840 × 2160   | 98.9–102.7 ms | 17.2–17.3 ms | 101.8–111.1 ms |

All five Motion Vectors styles passed the 720p field and image comparisons. On this machine, Overlay went from 8.3 to 6.8 ms and Trails from 14.3 to 11.6 ms. Both timings include the shared drawing code.

The camera benchmark checked idle frames, a complete 45-frame pulse and pinned previews. At 720p the median of the last nine active frames went from 6.2 to 3.0 ms for CRT Degauss and 11.0 to 8.1 ms for Mavica FD7. Separate checks on 656 camera frames included frame jitter, smear, lighting, scenes, flash and picture effects. Five strong highlight cases needed the extra rounding allowance for flash. In the largest observed peak, one channel differed by 15 levels and 126 of 921,600 pixels differed by more than three.

A longer Stained Glass check compared 364 moving frames at three sizes and two pane widths. Both renderers built identical pane tables. Up to three of 921,600 pixels differed by more than one level near the lead, with a peak of 46 and identical alpha. A standalone result permits a difference of up to 48 at one pixel per 100,000. Mixing, branches and downstream filters keep the tighter check.

The hardware suite also exercised discarded trials, history, device loss and recovery. The WebGL sweep passed 3,622 checks each on Metal and SwiftShader, with 39 inapplicable cases skipped in each run. Headless Firefox 162 and WebKit 26.4 exposed no WebGPU adapter here. Both returned matching fallback frames and previews across nine representative workloads.

## Reproducing the checks

Use a secure origin or localhost and a browser with hardware acceleration. Run one benchmark at a time. Each browser benchmark prints its adapter. A missing or software adapter should be tested separately. On this Mac, use `PLAYWRIGHT_GPU=1 PLAYWRIGHT_ANGLE=metal` before `npm run bench:color` or `npm run test:gl` to measure hardware. The color benchmark defaults to SwiftShader. Set `PLAYWRIGHT_ANGLE=swiftshader` to run the WebGL sweep on software explicitly.

| Command                                               | What to check                                                                                                         |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `npx playwright test test/e2e/webgpu.smoke.spec.ts`   | Browser CI checks dithering, color, geometry, simulation, video history and device recovery on SwiftShader            |
| `npm run report:webgpu`                               | Picker defaults, aliases, whole looks and groups in mixed chains                                                      |
| `npm run bench:webgpu`                                | Pixel comparisons, previews, motion history and recovery after device loss                                            |
| `WEBGPU_LOOKS=1 npm run bench:webgpu`                 | Small, odd-sized frames in sRGB and linear light. Add `WEBGPU_HD=1` for 720p                                          |
| `WEBGPU_TRANSITIONS=1 npm run bench:webgpu`           | Switch between flat, textured and high-contrast scenes                                                                |
| `WEBGPU_CATALOG=1 npm run bench:webgpu`               | Moving photo across eligible picker defaults. Add `WEBGPU_HD=1` for 720p                                              |
| `WEBGPU_DITHERS=1 WEBGPU_HD=1 npm run bench:webgpu`   | All 25 default dithers, plus reduced sizes and pinned previews                                                        |
| `WEBGPU_DIFFUSION=1 WEBGPU_HD=1 npm run bench:webgpu` | Dot colors, local tone, repeating patterns, gradients and palette limits                                              |
| `WEBGPU_PLAYBACK=1 npm run bench:webgpu`              | Startup, steady delivery and bitmap transfers. Add `WEBGPU_UHD=1` for 1080p and 4K                                    |
| `WEBGPU_CAMERAS=1 npm run bench:webgpu`               | Active and idle CRT pulses, Mavica sensor resize and previews. Add `WEBGPU_HD=1` for 720p and 1080p                   |
| `WEBGPU_MOTION=1 npm run bench:webgpu`                | Motion Vectors, including ties, clipped blocks, trails, previews and a delayed comparison. Add `WEBGPU_HD=1` for 720p |
| `WEBGPU_LIVE=1 npm run bench:webgpu`                  | Live output with changing frames, transitions and concurrent preview                                                  |
| `WEBGPU_SOFTWARE=1 npm run bench:webgpu`              | Software adapter and guarded effects                                                                                  |
| `WEBGPU_FALLBACK=1 npm run bench:webgpu`              | No WebGPU adapter, including preview and bitmap responses                                                             |
| `npm run bench:color` and `npm run test:gl`           | Fused color passes and the full WebGL shader sweep                                                                    |

To isolate a costly pass, set one of `WEBGPU_PALETTES=1`, `WEBGPU_JPEG=1`, `WEBGPU_PIXELSORT=1`, `WEBGPU_VECTOR=1` or `WEBGPU_SCOPE=1` with `npm run bench:webgpu`. Add `WEBGPU_HD=1` to use the larger fixture.
