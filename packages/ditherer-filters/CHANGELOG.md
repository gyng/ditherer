# Changelog

All notable changes to `@gyng/ditherer-filters` are documented here. The
package follows semantic versioning.

## [Unreleased]

### Rendering

- Gave about 40 settings and choices clearer names, such as Board color instead of Panel color in Chalkboard and Side color instead of Shadow color in Isometric Extrude. The Screen capture choice of Moiré / Aliasing is now Photo of a screen, and some help texts of VHS / NTSC, Palette Optimizer and Caustics are clearer. Only `label`, `name` and `desc` change: option keys, values and defaults stay the same.
- Added `getThemeName`, which gives the name to show for a palette key, such as Neon Map for `NEON_MAP`.
- The categories Simulate and part of Advanced and Stylize are now Screens & TV, Cameras, Print & Paper, Nature & Craft, Motion & Time, 3D & Light and Paint & Drawing. `filterCategories` and the catalog change. Filter names stay the same.
- Added Film Stock, CCD Camera, Autochrome, Wet Plate, Two-Color Cinema, Storage Tube, Event Camera and Satellite Radar.
- Checked the simulations against how the devices work. Default output changes for most of them, and stored options keep working. New options: `kind` (CCD Charge Smear, default `SMEAR`), `smooth` (Thermal camera), `shadow` and `amber` (Ultrasound), `antennaBeam` (Radar PPI), `encodedRange` (Metadata Mismatch Decode), `border` (PXL-2000, on by default), and `signalSize`, `dropout`, `dropoutCompensation` and `copies` (VHS / NTSC). `tapeSpeed` of VHS / NTSC also takes `SVHS`, `BETAMAX`, `VIDEO8`, `HI8`, `UMATIC` and `LASERDISC`, and its `demodulation` takes `SVIDEO`. See the [full list](../../CHANGELOG.md#simulations).
- Wavelet Codec, Two-Color Cinema, Event Camera, Storage Tube and the motion search of Rolling Shutter also run on WebGPU.
- Added a permanent `id` to every entry of `filterList`, `archivedFilters` and `filterCatalog`. Save this instead of `displayName`, which can change.
- Moved the two-color Risograph from `filterList` to `archivedFilters`, with the `displayName` Risograph (legacy). The multi-layer one now has the `displayName` Risograph. The names in `filterIndex` and workers are still `Risograph` and `Risograph (multi-layer)`. Use the latter with `layers: 2` in place of the former.
- Added Survey Map, City Map, Retro Pattern, Fine Print, Byzantine Mosaic and Neoplastic Grid, and 60 palettes of maps, print inks, pigments and each decade since 1900.
- CMYK Halftone accepts `dotShape`, `inks`, `inkColor`, `gain`, `black` and `misregister`. Halftone Line accepts `sharp`. The defaults keep the previous output.
- Checked 136 more filters against independent answers and fixed the defects in both WebGL and WebGPU. Default output changes for Emboss (light side), Zigzag, LUT (ACES, Reinhard and Hable), Dither gradient and Edge-aware Dither (linear light), Displacement map XY, Video feedback (hue shift), Pointillism, Linocut, Ukiyo-e, Cluster Quantize, Palette Optimizer, Broken Screen, Split-Flap, Deband, Vector Display, Optical Flow Trails, Temporal AA and the FFT plots. See the [full list](../../CHANGELOG.md#filters-checked-against-known-answers).
- Checked 27 optics and 3D scene filters against the physics or independent renderers. Default output changes for Heightfield Raymarch, Path-Traced Diorama, Raymarched Maze, SDF Melt, Glass Surface, Relief Reflections, Volumetric Light, Black Hole Lens, Thin-Film Iridescence, Subsurface Wax, Cone-Traced AO and Chromatic Prism Tracer.
- Removed `samples` from FFT Radial Profile. It now averages the whole ring and ignores the old value.
- Temporal AA also needs `prevInput`.
- Added `camera` to filter definitions. It names the two settings that turn the camera of a 3D scene.
- Added `yaw` and `pitch` to Luminance Caverns, Portal Hall, Raymarched Maze, Volumetric Cloud Sculpture and Path-Traced Diorama. The default of 0 keeps the previous view.
- Added `objects` (0–8, default 0) to Path-Traced Diorama for mirror balls and picture cubes.
- With `webgpu: true`, Firefox no longer waits up to 100 ms to read each result back. Empty submissions prompt it to report finished work sooner. Other browsers are unaffected.
- With `webgpu: true`, the worker can sample opaque frames, build a weighted RGB or Lab Median Cut palette and map pixels in one GPU submission. All three representative modes are supported. Grids below 8,192 samples or above the 128 MiB scratch budget keep the worker palette builder. No option or default changed.
- Glitch accepts `newDamage: "cumulative"`. Set `rate` and `patterns` (2–12, default 4) to replay a rolling window of hits on the current input at the supplied playback time. All formats share a 300-hit limit. BMP can use WebGPU for up to 64 runs. Hold still keeps one seeded pattern.
- Added optional `WorkerStepTime.webgpuReason` to explain eligibility, availability, timing and image checks. Cleared stale backend labels when a filter falls back to JavaScript and fixed VHS using WebGL when disabled.
- Direct parallel diffusion now checks the requested kernel or Hilbert scan on samples of the input before comparing speed. It checks output colors and alpha throughout the frame. The renderer can choose a different dot pattern from the sequential implementation.
- Bounded signed errors for limited palettes, removed artificial input at parallel scan boundaries, corrected Riemersma's finite memory and kept temporal voting within the active palette. Rebuilt the bundled WASM. Saved settings remain readable, but colors and dot placement can change.
- Riemersma now runs its Hilbert scan in JavaScript when WASM is unavailable, disabled or unable to handle the palette. WebGPU trials can run with WASM off.
- Fixed quantization at rounded byte levels and one-level palettes, Ordered thresholds, Stable Dither and blue noise coverage, Triangle dither tone, and linear-light RGB matching in Quantize above 64 colors.
- Halftone now averages full cells on WebGL and WebGPU and applies custom inks to the finished dots on the CPU.
- N-Candidate draws its reduced RGB cube from the requested Nearest levels so all output colors belong to the chosen ramp.
- Fixed contrast beyond the working range, byte-valued curves near black, alpha preservation and access to bitmap inputs. Corrected Pixelate cell means, convolution edges, motion blur centering, polar seams, and palette application to unwarped regions, sky and bloom.
- Fixed bit masks, jitter overflow, Pixelsort boundaries, Palette Index Drift brightness, shutter resets and history reuse across Stop Motion and ABA steps. Corrected FFT phase handling at zero magnitude and half turns.
- Glitch edits uncompressed BMP rows directly, including when the input comes from a bitmap canvas. It releases decoded bitmaps after drawing compressed formats. Library defaults remain JPEG. The editor requests rate-limited BMP settings explicitly for new video picks.
- WebGPU matches Canvas rounding for successive filter and branch mixes on x86 and ARM Chromium. This keeps two **Delay** branches within the existing playback tolerance.
- Extended opt-in WebGPU rendering to all default dithers during playback, including full Stable Dither and parallel diffusion. The latter can place dots differently with `isAnimating` and `hasVideoInput` both true. Fixed-direction binary diffusion still uses its original wavefront. See [coverage and limits](../../docs/plan/167-webgpu-coverage.md).
- WebGPU can process Mavica FD7 as a single filter with its original sensor sizing, white balance and JPEG budget. Native VGA output stays on WebGL. Scaled worker output uses consistent canvas sampling on the first and subsequent frames.
- CRT Degauss can accelerate an active manual pulse with an identity palette. Idle frames, automatic triggers and legacy direct requests keep the existing path.
- Motion Vectors can use a WebGPU block search during playback at the default grid size and radius with Luma. Both renderers use the same integer costs and glyph drawing. Only the two trails modes need `prevOutput`, and all modes still need `prevInput`.
- N-Candidate searches palettes of 17 to 64 colors in groups of eight on WebGPU, preserving first-match ties and the original palette limit.
- Adaptive palettes retain the original sample and tie order. WebGPU can handle K-means matching, Histogram equalization, Line Art, Contour Map, FFTs and more built-in lighting, material and video passes.
- Temporal filters only advance on completed frames. Delay, Stable Dither and other stateful effects can carry history across a renderer switch. Separate ABA Bounce steps no longer share a texture.
- Both renderers isolate history by entry when one step replaces another in the same slot. This covers Delay, shared frame rings, Time Mosaic, Stable Dither, Motion Vectors, Keyframe Smear, Freeze Frame Glitch, Bitplane Dropout, Stained Glass, Flip-Dot Display and simulations. Discarding a trial preserves the active entry’s state.
- Added `historyFor(options)` for effects whose buffer needs depend on settings. Both runners supply `_chainEntryId` alongside `_chainIndex`. CRT Degauss keeps pulse and cooldown state separate across entries, requests only the active trigger’s history and no longer requests a continuous loop when added to a still. Idle pulses return the original input to avoid a needless resize.
- Recheck both renderers on ordinary frames before retiring a previous winner. A device change while measuring a reference frame cancels the pending comparison.
- Keep the Stained Glass pane layout across calibration. Synthetic test scenes no longer advance that video state. A standalone result can tolerate isolated rounding differences along the lead without relaxing the check on chains or opacity.
- Measure stateless, single-step reduced diffusion, Cluster Quantize, Palette Optimizer, N-Candidate and Fax Machine at the requested working size during video playback. Include both canvas resizes and any preview in the decision. The optional `resizeMs` reports the time spent shrinking and restoring the picture.
- Added a one-time wait of up to 80 ms for WASM on large video diffusion scans when enabled. Smaller scans, other filters and subsequent frames incur no wait.
- Improved Floyd-Steinberg coverage on Wplace palettes while keeping the stricter check for saturated colors in non-linear perceptual RGB.
- Excluded solid frames from parallel diffusion calibration. Jarvis falls back on fills near one-third coverage when the parallel scan could change the texture.
- A single worker step now includes output readback in its timing, including when the last buffer is shared. A WebGL submission could previously look complete while the GPU was still drawing.
- Added timing checks for close calls and sustained slowdowns. Late comparisons and lost devices cannot replace later history. Unavailable adapters skip subsequent trials on the same worker.
- Kept alpha and palette colors intact during calibration. Diffusion allows different dot positions, and smooth or procedural effects allow bounded rounding and sampling differences. Gradient, histogram and octree ties and several procedural seeds now agree across renderers.
- Matched more output palettes after the finished pass, before strength and branch blending. Slit Scan now replaces repeated slices and drops future slices on backward seeks. Normalized Pop Art edge widths, Ink Bleed sampling, Bayer Sensor grain offsets and JPEG DC coefficient ties.
- Added WebGPU rendering for pixel sorting, seeded BMP corruption, trace displays, Voronoi, Delaunay, Matrix Rain, Cellular Automata, Stable Fluids and Reaction-Diffusion. Supported Floyd-Steinberg scans can now match Wplace colors using RGB distances. The worker keeps the original scan for unsupported palettes and unsafe error buildup.
- Preserve the selected frame in Palette Index Drift on repeat and rewind, and the current simulation state across renderers. Check transparency in Rolling Shutter and PXL-2000 history. Aligned print screens in CMYK Halftone and Newspaper and corrected Deep Fry saturation ties.
- Restore diffusion and the initial Scene Separation freeze for canvases backed by a non-2D context. A rejected WebGPU segment after a resizing step no longer forces a canvas round trip on every frame.
- Allow partial FFT Dephase amounts after matching the forward transform order and checking periodic inputs for phase reversal.
- Prime each parallel section of Riemersma from its starting tone. Use the full traversal for unstable feedback and long custom-palette histories.
- Calibrate half-float rounding before the first draw. Reuse previous frames only when input and output occupy the same positions after a change of filter. Gaussian Blur, Bloom, Ripple, Caustics and Chromatic aberration now sample textures on hardware.
- Avoid stale integer texture bindings in depth passes after a motion search. Time a terminal Stable Dither separately from a precision-sensitive opening. Software adapters skip its automatic motion search to avoid delaying subsequent filters.
- The package worker can load its optional WebGPU code separately. Set `worker.format` to `"es"` in Vite to keep the split when bundling an application.

- Worker requests can set `webgpu: true` for eligible filters, branches, strength masks, mixed chains and temporal history. The new paths compare speed and pixels with the existing renderer before switching. Ordered, Quantize, Halftone and Pixelate support compatible palettes of up to 256 colors.
- Playback returns the current frame before comparing renderers. Only one comparison runs at a time. The worker checks speed and pixels again after a device reset. `result.bitmapEligible` signals when a video chain can try image transfers on hardware.
- Added compute support for Color halftone (RGB), Anime Rim Light, Oil painting, Lenticular and Woodcut. Multi-step trials skip plain opening frames and check for exact agreement upstream of hard color and edge decisions. Software adapters use additional checks for stacked effects.
- Set `shareFinalOutput: true` to reuse a read-only final step as the output buffer. The default still provides independently editable buffers.
- With `stepOutputs: false`, set `previewSize` on individual entries to request display-only images in `result.previews` by entry ID. The longest side is capped at 1024 pixels. The default still returns full step outputs. Required history remains separate from the previews.
- For `runFilterChain` with `retainStepCanvases: false`, pass `previewStep` to inspect selected steps inside a fused group through `onStep`. Copy the pixels during the callback.
- Pixelate uses integer cell boundaries. Halftone uses exact texel coordinates for large and partial cells and rounds sRGB halfway values consistently. Existing settings still load, with corrected cell edges and dot sizes.
- CLAHE uses the same integer luminance bins for CPU and GPU histograms and lookups. This fixes contrast differences when values fall halfway between bins.
- WebGPU matches how WebGL stores half-precision blur and ink passes. Contour Lines, Anime Tone Bands and Facet use explicit neighbors for consistent edges.
- Fixed sampling at cell boundaries in Thermal camera, Lenticular and Anime Rim Light and undefined center coordinates in Droste and Polar Transform.
- Fixed partial Invert channel selections changing when a preview or bitmap was requested. The worker now checks saved input history and step dimensions when comparing renderers.
- For compatible video frames the worker can consume a transferred `inputBitmap` with an empty `imageData` and return `result.bitmap`. Draw and close the bitmap when present. Otherwise use the returned pixel bytes. Calls that supply only pixel bytes continue to receive bytes.
- The client exposes `gpuHistogram` for frequent-color extraction with a nullable fallback and `warmShader` for eligible built-ins. Compatible spatial passes can reuse GPU textures during playback.
- Stable Dither adds optional `temporalNoise` and `opticalFlow`. Palette Optimizer and Cluster Quantize accept `perceptual` for OKLab matching. Area mask scratch canvases follow painted bounds.

- Error diffusion supports optional `perceptual` OKLab matching and `temporalMode: "HOLD"` for still areas. Curves accepts reference RGB tables. Existing settings retain their defaults.
- The worker can render compatible color-only chains with `displayP3` input bytes. Source textures are reused and older uploads can be released after a frame under memory pressure.
- New Deband filter and alpha-weighted area sampling. Palette Optimizer can stabilize image-derived colors using previous output. Optional `usesHistory` avoids that buffer when disabled.
- `FilterDefinition.colorOperation` encodes compatible point operations for a shared GPU pass. With intermediate outputs disabled, workers automatically combine an opaque prefix of Brightness/Contrast, Grayscale, RGB Invert, Levels, Curves, Sepia and Posterize. Repeated curves use intermediate GPU textures with half-float storage where supported in high precision mode. Set `autoFuse: false` for comparison. Brightness/Contrast `highPrecision` explicitly defers intermediate rounding.

- Optional `FilterMix.linearLight` interpolates premultiplied linear RGB for filter strength and branch joins on CPU and WebGL. Existing mixes default to the prior behaviour.
- Exported `srgbToLinearF` and `linearFloatToSrgb` for single-channel conversions between sRGB byte units and normalized linear light.

### Fixed

- Grayscale preprocessing in workers respects linearization and WebGL settings.
- Keep fractional sRGB channels through linear conversion. Only cache byte colors with the default white point, and bound each conversion cache.
- Use the selected reference white for both operands of precomputed WASM Lab matching. Rebuild cached Lab swatches when the reference changes.

### Added

- **Edge-aware Dither**, **Cluster Quantize** with a tile scope and **Palette Optimizer** with an orphan cleanup mode for pixel art and limited materials.
- **Optical Flow Trails** with a Motion Brush mode, **Falling Sand** and **Beat Slicer** for moving images. Optical Flow Trails and Edge-aware Dither require WebGL2.
- **Tile Palette Restriction**, **Orphan Pixel Cleanup** and **Motion Brush** remain available through the archive for older links and projects.
- Custom GLSL no longer needs an explicit grant. Worker execution and source restrictions still apply. Program still requires exact JavaScript approval.
- Custom shader signals now include `u_macro1` through `u_macro4`.

- `archivedFilters` exposes retired filters and variants separately from `filterList`. Workers and `filterIndex` recognize the original filter names.
- `ARCHIVED_THEMES` includes 31 retired palettes. Their names resolve on `THEMES` without changing its enumerable entries.

- `THEMES.WPLACE_SIMPLE` and `THEMES.WPLACE_COMPLETE` match
  [Conobi’s Wplace palettes](https://gist.github.com/Conobi/7ecc872804ff13a7c8e4067e3fdd8770/).

- **Glitch** and **Glitch blocks** change damage with each source frame by default.
  Choose a fixed rate from 1 to 60 fps or change on every redraw. Pass `mediaTime`
  (source frame timestamp) and `playbackTime` (playhead position) in seconds when
  processing a frame to reproduce the same damage after a seek or during export.

- **Strength and masks**: a chain entry takes `mix`, which shows part of a filter, or only on dark,
  light or one-colored parts of the picture.
- **Areas**: a chain entry takes `area`, the painted part of the picture it is for. The filters of an
  area start from the original picture, and are laid over the result of the others.
- **Branches**: a chain entry takes `branch`, a line of filters beside the main one whose result is laid
  over it with a blend mode, a strength and a mask.
- **Delay**, which shows the video as it was some frames ago, and **Picture in Picture**. Both are made
  for branches.
- Twenty filters that run in one shader each. Materials: **Toy Bricks**, **Knitted**, **Woven Cloth**,
  **Sequins**, **Pin Art**, **Perforated Metal**, **Layered Paper**, **Bubble Wrap**, **Kintsugi**,
  **Frost**, **Rain on Glass**, **Raked Sand**. Drawing: **Guilloché**, **Spiral Line**,
  **Truchet Tiles**, **Iron Filings**, **Chalkboard**. Instruments: **Seven-Segment**,
  **Autostereogram**, **Chladni Plate**.
- Fourteen more. Screens and film: **Color E-Paper**, **Plasma Display**, **Split-Flap Board**, **LED Wall**,
  **Technicolor**, **Slide Projector**. Anime and manga: **Speed Lines**, **Manga Page**, **Anime Sparkles**. Glass and
  distortion: **Fluted Glass**, **Heat Haze**, **Print Gallery**, **Page Curl**, **Macroblock Smear**.
- And eleven: **Stencil Spray**, **Linocut**, **Crayon**, **Circuit Board**, **Ferrofluid**, **Handheld LCD**,
  **Pinhole Camera**, **Folded Poster**, **Broken Screen**, **Hologram** and **Mirror Ball**.
- Ten that paint: **Brush Strokes**, **Impasto**, **Starry Swirls**, **Watercolor**, **Pointillism**, **Soft Pastel**,
  **Cubist**, **Ukiyo-e**, **Gold Leaf** and **Fresco**. Their strokes keep their place in a video.
- **Relight**, **Depth Map** and **Normal Map**, which guess the shape of what is in a flat picture. The
  guess (`utils/shape.ts`) is also a choice in Heightfield Raymarch, Voxel Landscape, Cone-Traced AO,
  Relief Reflections, Subsurface Wax, Autostereogram and Anaglyph.
- Eight for weather and nature: **Ocean**, **Fire**, **Volumetric Clouds**, **Rolling Fog**, **Thunderstorm**, **Aurora**,
  **Snowfall** and **Underwater**. Fog, snow, clouds and the lights keep behind what is near.
- **Stable Dither**, for video: its dots move along with the picture and change only when it does.
- **Median filter** has a threshold, which removes specks and keeps detail.
- **Color threshold** can fade out at the edge of the band, and mute the rest only in part.
- **Anime Color Grade** has the looks cherry blossom, nineties cel and rainy day; **Anime Ink Lines**
  can take the color of what they surround; **Anime Rim Light** can light one side of a border.
- Eight anime palettes of 16 colors, and 44 pixel art palettes from Lospec, among them **Sweetie 16**,
  **PICO-8** with its hidden colors, Endesga, DawnBringer, Resurrect 64, Apollo and SLSO8.

### Removed

- **Despeckle**: use Median filter with a threshold.
- **FFT Log-Polar**, nearly the same as FFT Magnitude Plot.
- **Woodcut (Ukiyo-e)**: use Woodcut with other ink and paper colors.
- **Color Pop**: use Color threshold with some softness. The app loads saved chains with it that way.
- **Watercolor bleed**: use Kuwahara and Paper Texture.
- The named versions of Atkinson, Floyd-Steinberg, N-Candidate and Ordered, which only differed in
  their options. **Atkinson (Mac)** is now **Atkinson**. Chains saved with them still load.
- The palettes `TELETEXT_CEEFAX`, `GBA`, `LUNAR`, `TINTYPE`, `BRUTALIST` and `HYPERCARD`, which were almost
  the same as others.
- The palette `TIC80`, which had wrong colors: use `SWEETIE_16`.
- `renderFoliageSimplifierGL` and the version of Foliage Simplifier without WebGL.

### Changed

- The anime filters are rebuilt. **Anime Tone Bands** paints flat areas with crisp steps of light,
  **Anime Ink Lines** joins lines along the edges, **Anime Sky** finds the sky better and paints
  heaped clouds, **Foliage Simplifier** paints leaves as dabs, and **Anime Rim Light** can be seen.
  Saved chains with them look different.
- The palettes of animated films are one for each film, from shadow to light, instead of three parts.
- A palette of chosen colors is matched on the GPU, which takes about 6 ms at 720p instead of up to
  400 ms. All filters with a palette option gain from it, apart from those that diffuse errors.

- **Cellular automata** has `cellSize`, 4 pixels unless set. Single pixels could hardly be seen.
- **Pixelate** gives each block the mean of its pixels. It took one pixel of each, which flickered.
- **Threshold map**, **Triangle**, **Random** and **Posterize dither** follow linear light, so that they are as bright as
  the picture. They were too bright.
- **Engraving**, **Pencil Sketch**, **Woodcut** and **Flow Crosshatch** draw real lines instead of specks.
- The FFT filters show the spectrum in full, and take less than half the time. Bandpass, Spectral Gate and
  Cepstrum have new defaults, and values stored for them look different.
- **Path-Traced Diorama**, **Cloud Sculpture**, **Fractal Portal**, **SDF Melt**, **Black Hole Lens**, **Voxel
  Landscape**, **Raymarched Maze**, **Portal Hall** and **Luminance Caverns** are drawn more exactly.
- **Palette Index Drift** works with the real colors of the picture. **Vignette** follows its shape.
- **Flip-Dot Display** lights the bright parts; `invert` gives the other side. **Pixel Art Upscale** has
  `pixelSize` and `tolerance`, so that it works on photos.
- **LCD Display** and **Ultrasound** are brighter unless set, and **Gameboy Camera** no longer reduces its four
  greens again.
- **Film Grain**, **Sumi-e**, **Halftone Line**, **Liquify** and **Relief Reflections** show clearly at their
  defaults.
- The motion search of **Datamosh**, **Motion Vectors** and **CRT Degauss** runs on the GPU: about 30 ms at 720p
  instead of 240 to 760 ms. **Infinite Call Windows**, **Bitplane Dropout** and the vectorscopes are faster too.
- **Pencil sketch**, **Stained glass**, **Sumi-e**, **Ukiyo-e** and **Pointillism** are drawn anew. Pencil sketch has
  loose outlines and lines that cross in the shade. Stained glass leads the outlines of the shapes and cuts large ones straight across, with uneven
  lead, streaked glass and painted details; its **Color mode** is gone. Old looks with these filters look different.
- **Stipple** gets dark enough to show the picture, and **Mezzotint** reaches black.
- Shaders take the color next to a cut-out edge instead of black, so that strokes have no dark fringe.
- Error diffusion takes about a quarter of the time, **Riemersma** less than half, **Fax machine** and **HAM6** two
  thirds, all with the same picture.
- **Pixelsort**, **Median Cut**, **K-means**, **Octree Quantize**, **Delaunay**, **Pixel scatter**, **ASCII**, **Data bend**
  and **Voronoi** take a half to a seventh of the time, with the same picture. The export `SORTS` of Pixelsort is gone,
  and `closestVoronoiSeeds` replaces `findNearestVoronoiSeed`.
- Faster: Median, Quantize, Voronoi, K-means, Cellular Automata, Camera Shake, Matrix Rain, Line Art, Motion
  Vectors, VHS and others, by half to a factor of ten.

### Fixed

- About forty filters turned transparent parts black.
- Filters that remember frames showed the picture before after another was opened, went black after a change
  of size, or shared their memory with a second entry of the same filter in the chain.
- **K-means** and **Voronoi** painted every cell in one color with a "nearest" palette of fewer than 256 levels.
  They and **Pixelsort** made transparent pixels opaque with a palette of colors.
- **Motion Vectors** went on from the last run when a new one began.
- The same filter twice in a chain shared what it remembered of earlier frames in Flip-Dot, ABA Ghost,
  Chronophotography, Time Median, Keyframe Smear, Time Mosaic, POV Bands, Ink Drying, Stop Motion and Flicker.
- **Stable Fluids** and **Reaction-Diffusion** kept the textures of each place in the chain they had been in.
- Noise in glitch, camera and screen filters stopped, or went black, after some minutes of video.
- Several pictures were upside down: Facet's colors, held frames of glitches, Polar transform, the FFT
  Radial Profile, Stable Fluids and three of the worlds.
- Wide glows of **Bloom**, **Halation** and **Orton** were cut off. **Matrix Rain** stopped at 512 columns.
- **CGA** had dark yellow instead of its brown, and two of its modes the wrong white. **Atari ST** had the
  colors of a PC. **Amstrad CPC**, **Master System** and **NES** have all of their colors now, and 21 thin
  palettes got the shadow or the light they lacked.
- **Ordered** with a palette of chosen colors hardly showed its pattern, and turned everything darker
  than middle gray into one color. It now mixes the two colors that each pixel lies between. It also
  keeps transparency.
- Named versions of a filter, such as **Ordered (Gameboy)** or **CRT emulation**, have their own
  options as `defaults`. Code that started from those got the plain filter with its plain palette.
- **Brightness/Contrast** and **Posterize** no longer reduce the picture to two levels per channel
  through their default palette, which also hid Posterize's own levels. Saved chains that use either
  with its default palette look different; a palette of 2 levels gives the old look.
- **Camera Shake** and a **CRT Degauss** pulse moved the whole picture by one pixel, even with
  nothing to shake.

## [0.6.0] - 2026-07-24

### Added

- Three instrument-imaging simulations, each built on the real physics of the
  instrument it names. **X-Ray** applies Beer–Lambert attenuation
  (`I = I₀·e^(−μt)`) with Compton-scatter veiling glare and dose-dependent
  quantum mottle drawn from Poisson photon statistics (absolute σ = √(T/dose),
  so the signal-to-noise ratio 1/√N is what collapses behind dense material), in
  both the bone-white and film-negative conventions. **Scanning Electron Micrograph**
  lights a luminance-derived heightfield by the secant-law secondary-electron
  yield (`δ(θ) = δ₀·sec θ`) — the reason real SEM images have glowing rims —
  with Everhart–Thornley off-axis detector shading, raster gain jitter, shot
  noise, and charging streaks. **Radar PPI** renders a rotating plan-position
  scope with `1/r⁴` radar-equation falloff and STC, exponential phosphor
  persistence trailing behind the sweep, short-range sea and rain clutter, and
  range rings. All three state plainly that a photograph carries no radiodensity,
  topography, or radar returns — image luminance is a declared stand-in.

### Changed

- Halftone's GL fast path now matches its CPU path on two remaining axes: it
  honours the `_linearize` flag (averaging the cell in linear light and
  quantizing in sRGB like the CPU path, instead of always working in gamma), and
  it fades each dot by the cell's mean source alpha (instead of rendering
  full-strength dots on transparent input). A GL fast-path audit confirmed these
  were the only CPU↔GL divergences across the dual-path filter set.

## [0.5.0] - 2026-07-24

### Changed

- Corrected the Anaglyph "Dubois least-squares projection" (red/cyan). The
  optimized red/cyan matrix was applied transposed with one sign flip, leaking
  the left (red) eye into the cyan channels (heavy ghosting); it now uses the
  published Dubois matrix (Sanders & McAllister; matches Dolphin/three.js) in
  both the CPU reference and the GL shader, with a coefficient-locking test.
- Halftone's GL path now derives each dot from the grid cell's average (matching
  the CPU path) instead of point-sampling the cell centre, so the two backends
  agree on detailed images (striding across the full cell, in-bounds, for grids
  larger than the shader's sample cap); and its `levels` control — previously
  ignored in favour of the palette's own levels — now drives dot-size
  quantization where it applies (the quantizing nearest palette), consistently
  across both backends.
- Convolve's non-separable CPU path now clamps both image edges (it clamped only
  the low edge, so the right/bottom rows wrapped into a 1–2px seam), matching the
  GL path's clamp-to-edge.
- Removed a dead single-value `mode` control from the Program filter.
- Moved light-integrating filters into linear light. Eight filters that name a
  camera/film/optical process — Motion Blur, Radial Blur, Long Exposure,
  Halation, Orton, Tilt Shift, Volumetric Light, and CCD Charge Smear — were
  averaging, accumulating, or screen-compositing light on gamma-encoded sRGB,
  which crushed bright detail smeared over dark toward black and muddied
  midtones (the classic "muddy bokeh"/dark-glow bug). Each now decodes to linear
  light before the physical operation (line-integral/box average, temporal
  photon accumulation, highlight diffusion + screen blend, lens-defocus PSF,
  shaft integration, full-well overflow) and re-encodes once at output, reusing
  the shared `SRGB_GLSL` / `srgbToLinear` helpers and RGBA16F intermediates where
  a multi-pass tail would otherwise band. Options and visual intent are
  unchanged — only the colour space of the math moved.
- Preserved source alpha in six colour/geometric transforms that hardcoded
  opaque output (or whose GL and CPU paths disagreed): Color Cycle, Scanline
  Warp, Color Gradient Noise, Triangle Pixelate (CPU path now matches its GL
  path), Motion Pixelate (including the verbatim pass-through branch), and Time
  Mosaic (its stored-frame branch). Displacement transforms now warp alpha with
  the same taps as colour; tile-averaging averages alpha alongside RGB.
- Rebuilt Contour Map and Wake Turbulence around the named effect. Contour Map
  now draws anti-aliased iso-contour lines at each elevation level over the
  hypsometric fill (from a smoothed height field), with line colour/width
  controls, instead of only flat posterized bands. Wake Turbulence now refracts
  the image with a divergence-free curl-noise turbulence field advected along
  the motion-energy gradient, instead of a stationary axis-aligned sinusoid.
- Rebuilt Duotone, Wallpaper Tiling, and Frequency Filter around the named
  transform. Duotone now composites two ink density curves over paper (a
  monotonic shadow ink and a midtone-bump second ink) with a real overprint
  crossover, instead of a single luma lerp (a gradient map). Wallpaper Tiling's
  P2 is now a genuine 180° rotation group (no mirror lines — it was byte-identical
  to PMM) and P6M is a real hexagonal 6-fold + mirror kaleidoscope, backed by an
  invariance-tested fold reference. Frequency Filter now separates bands with a
  Gaussian low-pass and a difference-of-Gaussians band-pass instead of a box blur
  (whose sinc side-lobes rang rather than isolating frequency bands).
- Rebuilt Anamorphic Cylinder and Stamp around the process they name. Anamorphic
  Cylinder now uses the cylindrical-mirror reflection geometry — a LINEAR radial
  map (`r = R_c + z·cot α`) with angle preserved and a continuous polar
  mirror-preview disc — instead of an arbitrary log/exp remap that showed the
  raw source inside the mirror. Stamp is now a real relief die: a binary mask,
  morphologically opened/closed, with ink break-up concentrated at shape edges
  (distance-to-edge on the opened field) and low-frequency pressure noise,
  instead of a threshold plus spatially-uniform white noise.
- Rebuilt three photographic filters around the tonal/optical process they name.
  Solarize now applies a smooth Sabattier tone-reversal curve (the same curve on
  every channel) instead of a knife-edge, per-channel invert, so highlights fold
  toward black through a continuous hump rather than producing garish false
  colour. Dodge/Burn applies its exposure factor in linear light (the correct
  exposure change) instead of a gamma-space multiply. Atmospheric Haze uses the
  exponential Koschmieder transmission law and composites the airlight tint in
  linear light instead of a depth-linear gamma-space lerp.
- Stable Fluids now performs Stam's divergence projection (previously skipped):
  after advecting the velocity each step it computes the divergence, relaxes the
  pressure Poisson equation with Jacobi iterations, and subtracts the pressure
  gradient, so the field is genuinely incompressible and real rolling vortices
  form. A `pressureIterations` control exposes the incompressibility/speed
  trade-off (0 keeps the legacy divergent look). The projection math is backed
  by a unit-tested reference.
- Rebuilt three glitch filters around the codec/signal mechanism they name.
  Datamosh now applies real per-macro-block motion compensation — predicting
  each block from the previous output frame at the estimated
  motion-compensated position (P-frame prediction without I-frame refresh)
  instead of random block displacement. Data Bend now operates on the
  contiguous byte stream (channels bleed, rows shear) and mixes echo/reverb
  bipolar about a 128 midpoint so it can darken as well as brighten. Analog
  Static's bar disturbance is now banded elevated per-pixel noise and its
  ghosting is attenuated multipath full-RGB echoes at a controllable delay.
  The shared block-matcher now zero-biases tied/flat blocks so they no longer
  creep diagonally.
- Rebuilt four Blur & Edges filters around the optical operation they name.
  Despeckle is now an edge-preserving thresholded median (impulse removal that
  keeps edges) instead of a backwards variance-gated box mean. Sharpen builds
  its unsharp mask from a true separable Gaussian rather than a box blur. Bloom
  is a linear-light bright pass with a multi-scale Gaussian spread and additive
  composite in linear light, replacing a single-scale gamma-space box glow.
  Bokeh gathers and composites highlight energy in linear light and samples the
  circle of confusion densely enough to avoid lattice gaps. Malformed options
  are normalised and source alpha is preserved.
- Rebuilt the pen-and-ink and relief printmaking stylizers (Crosshatch,
  Engraving, Woodcut, Stipple) so tone is reproduced by continuous mark
  density instead of hard luminance thresholds over a fixed device-space
  lattice. Crosshatch stacks four fixed-angle hatch layers with strokes that
  thicken by tone; Engraving swells its burin lines and adds a crossing set
  and dot-and-lozenge shadow texture that follow the subject's form; Woodcut
  carries mid-tones with structure-tensor-oriented gouges whose carved area
  equals the local lightness; Stipple places constant-radius dots whose
  density (not size) tracks darkness. Marks are anti-aliased, source alpha is
  preserved, and sparse/malformed options are normalised.

## [0.4.0] - 2026-07-23

### Added

- Four WebGL2 simulation/art crossovers: Schlieren Optics, Laser Speckle
  Projector, Suminagashi Marbling, and Quasicrystal Mosaic.
- Anime Rim Light plus clear-day, blue-hour, ink, environment-paint, luminous
  sky, arcade CRT, aperture-grille, and broadcast-monitor preset recipes.
- Profiled CRT contracts for 240p arcade, 525/60 and 625/50 consumer tubes,
  aperture-grille monitors, broadcast monitors, and custom rasters.

### Changed

- Rebuilt Infrared Photography, Mezzotint, Nokia LCD, and Daguerreotype around
  documented spectral, printmaking, display, and plate characteristics while
  preserving their saved-state option keys.
- Replaced Film Burn's additive circles with irregular heat-front, emulsion,
  blister, crack, and base-distortion damage, and replaced Ink Bleed's square
  minimum with fiber-aware capillary deposition on paper.
- Reworked Cyanotype as washed Prussian-blue image density over paper and
  Thermal Camera as an explicitly labeled, low-resolution visible-luminance
  proxy with level/span and sensor noise controls.
- Rebuilt Anime Color Grade, Tone Bands, Ink Lines, and Sky around scene color
  scripts, structure-aware value grouping, XDoG extraction, coherent clouds,
  conservative masks, and production-oriented controls.
- Reworked CRT emulation in linear light with a 2.4 voltage-to-light transfer,
  current-dependent Gaussian beams, source-line raster density, physical mask
  families, profile geometry, overscan, stabilizing wires, and corrected
  interlace composition.
- Upgraded Scanline to a resolution-independent integrated beam profile while
  retaining the legacy dark-row and artistic RGB modes.
- Reworked Newspaper around a locally averaged 45° screen, Thermal Printer
  around coherent line-head cells, and Polaroid around a detail-preserving,
  neutral-capable instant-film grade with fixed developed grain.
- Replaced Watercolor Bleed's four-neighbor, red-channel approximation with
  bounded eight-neighbor pigment diffusion, luminance-based deposition, and
  smooth multiscale paper fibers; its copy now states the model's limits.
- Rebuilt Film Grain as density-aware correlated silver/dye-cloud variation,
  Light Leak as spectrally faithful linear-light exposure, and Projection Film
  with area/width-scaled debris, mixed film-layer scratches, and density grain.
- Reworked Photocopier around continuous repeated-copy density transfer and
  fixed asymmetric toner defects; rebuilt Paper Texture with resolution-safe
  irregular fibre/weave models and Sumi-e with correlated washi formation.
- Rebuilt the layered-print family around fixed Risograph masters and
  registration, correlated stencil variation, true zero-bleed behavior,
  clustered-dot screen plates with subtractive overprint and dot gain, and
  bounded sequential duplex ink coverage.
- Rebuilt Oscilloscope as an image-derived luma waveform, mean-column trace,
  and RGB parade with Gaussian beam density, instrument graticule, bloom, and
  phosphor persistence instead of a thresholded copy of the source.
- Reworked CCD Charge Smear around additive full-well overflow and an
  anti-blooming drain, and moved Laser Speckle Projector's coherent irradiance,
  diversity averaging, scan modulation, and bloom into linear light.
- Rebuilt E-ink around 16 optical states, 16³-color coarse Kaleido cells,
  fixed reflective texture, clearing waveforms, and changed-pixel partial
  residuals; rebuilt Vintage TV around a luma/chroma receiver path and
  resolution-normalized raster; and moved Digicam Flash exposure and sensor
  saturation into linear light with flash-only white balance.
- Reworked Voronoi, K-means, and Pixelsort around explicit deterministic seeds;
  K-means now defaults to alpha-weighted perceptual Lab clustering and applies
  its selected output palette instead of silently ignoring it.
- Reworked Delaunay to cover the complete raster and use alpha-weighted triangle
  colors, implemented Stained Glass's advertised average, median, and dominant
  pane statistics across CPU/WebGL, and made Median Cut honor arbitrary color
  budgets instead of rounding them up to a power of two.
- Rebuilt Color Halftone Separate and Halftone Line around area-calibrated tone
  coverage, real plate registration, filtered cell sampling, antialiasing, and
  source-alpha preservation.
- Implemented JPEG Artifact's 4:4:4, 4:2:2, and 4:2:0 controls, padded partial
  blocks to complete 8×8 transforms, and retained its legacy master-quality key
  as saved-state input without exposing a dead duplicate control.
- Rebuilt Contour Lines around endpoint-preserving flat luminance bands and
  antialiased scalar-field boundaries, and rebuilt Dot Matrix around fixed
  circular printer-pin strikes whose ordered firing density represents tone.
- Rebuilt Pencil Sketch around alpha-aware contour-following hatching, Mosaic
  Tile around exact shared visible-color tile statistics, and Oil Painting
  around circular alpha-weighted modal neighborhoods with unbiased ties.
- Moved Anisotropic Diffusion to half-float iteration storage with shared RGB
  edge guidance and alpha-gated flux, eliminating byte-rounding limit cycles.
- Rebuilt Posterize Dither around cell-centered Bayer stochastic rounding and
  CMYK Halftone around area-calibrated dot/complementary-hole AM screens.
- Atlas-packed CLAHE tile CDFs within device texture limits, spread clipped
  residuals across the histogram, excluded transparent samples, and made
  palette-level controls consistent across CPU and WebGL.
- Rebuilt Lens Flare in linear light with resolution-aware bloom, smooth
  chromatic optical-axis ghosts, and controllable streaking; rebuilt Pop Art
  around area-correct dot/hole tone coverage, antialiasing, screen rotation,
  and configurable paper; and exposed Facet's deterministic layout seed and
  honestly labeled local-mean sampling.
- Rebuilt Bilateral Blur as one bounded, alpha-aware guided separable pipeline
  across CPU and WebGL, with explicit full/half/quarter working resolutions,
  linear-light support, source-guided reconstruction, and shared palette
  behavior.
- Made Mavica FD7 an honest WebGL2-required pipeline, aligned its interlace,
  alpha, JPEG, smear, noise, and clipping stages, and exposed codec failures
  with the standard visible capability plate instead of a partial CPU result.

### Fixed

- Preserved source alpha and excluded invisible RGB from Delaunay, Stained
  Glass, and Median Cut statistics; kept custom Stained Glass palettes scoped
  to pane colors so they no longer recolor the lead network on WebGL.
- Corrected JPEG ringing's reversed Laplacian sign, sanitized malformed numeric
  state, and kept current-frame alpha when temporally holding damaged RGB blocks.
- Preserved alpha and ignored hidden transparent RGB in Contour Lines,
  Anisotropic Diffusion, Dot Matrix, and Pixel Outline; made Pixel Outline's
  fractional width continuous and aligned its CPU/WebGL edge metric.
- Corrected Edge Trace's 90-degree-rotated non-maximum suppression axes, made
  its width coverage continuous, and preserved alpha through Edge Trace,
  Posterize Dither, CMYK Halftone, and CLAHE.

- Preserved neutral reflectance in the visible-RGB infrared estimate, marked
  Thermal Camera's frame-varying noise as temporal, and made Ink Bleed's fiber
  axis invariant under equivalent 0°/180° directions.
- Preserved source alpha through Nokia LCD sampling, Daguerreotype soft focus,
  and Film Burn distortion; made Film Burn's zero-vector angle math defined.
- Kept Nokia LCD output in its two physical optical states and suppressed
  inter-pixel gaps until the output scale can resolve them without obscuring
  active cells.
- Corrected Cyanotype's 255× grain-unit error, preserved source alpha across
  the upgraded physical-imaging effects, and removed the misleading claim
  that visible RGB input can provide measured thermal temperature.
- Replaced frame-relative phosphor trails with refresh-aware P22
  decay-to-10% timing and explicit custom, long-persistence, and legacy modes.
- Prevented retained interlace fields from accumulating repeated bloom and
  horizontal softening, removed CRT black lift and unintended 32-level output
  quantization, and aligned CPU/GL raster luminance calculations.
- Removed frame-to-frame shimmer from fixed newspaper ink, thermal dropout,
  and developed-film grain; preserved source alpha through all four static
  media effects and normalized watercolor edge deposition across timesteps.
- Preserved alpha through projection weave and bloom, changed gate dust from
  emitted white specks to occlusion, kept nonzero default scratches live, and
  added missing temporal, control-description, and sparse-state metadata across
  the analog-film effects.
- Removed frame shimmer and destructive posterization from Photocopier, capped
  substrate frequencies below pixel Nyquist, and preserved source alpha across
  the hardened copy, material, and ink-wash paths.
- Removed frame shimmer and forced zero-setting blur from the Risograph paths,
  preserved source alpha through all layered-print effects, corrected Screen
  Print's misleading random-angle copy, and eliminated Duplex Print's negative
  paper contribution and inked-white highlights.
- Marked every filter with a live animation control as temporal, restoring
  accurate catalog badges, search metadata, and consumer-side classification
  for 19 previously unmarked animated effects; removed Data Bend's inert
  animation controls and temporal classification.
- Reworked Night Vision around bounded intensifier gain, a finite background
  floor, signal-dependent shot noise, and alpha-safe phosphor compositing.
- Reworked Ultrasound as an honest source-derived impedance proxy with
  boundary-driven echoes, depth attenuation, correlated Rayleigh speckle,
  logarithmic B-mode compression, and optional measurement overlays.
- Corrected E-ink's former 125-color quantizer, removed its redundant default
  palette re-quantization, stopped full refreshes from retaining partial-update
  ghosting, preserved source alpha through E-ink, Vintage TV, and Digicam
  Flash, and bounded malformed saved-state values for all three simulations.
- Preserved source alpha through the Mavica FD7 GPU pipeline and classified its
  frame-varying field, lighting, and sensor behavior as temporal.
- Replaced Lenticular's unrelated rainbow overlay with a source-preserving
  cylindrical lens sheet, synthetic interlaced views, viewing-angle selection,
  parallax, and crosstalk.
- Corrected LCD Display's RGB stripe, PenTile RGBG, and Diamond RGBG emitter
  topology, black-matrix control, and alpha handling.
- Rebuilt Spectrogram around Hann-windowed one-sided spatial magnitudes, a
  shared fixed dB reference, Nyquist-bounded bins, and real linear/log frequency
  axes instead of per-column self-normalization; tiny signals now remain
  finite, the even-length Nyquist bin is not doubled, and inputs beyond the
  bounded shader loop use the exact CPU path.
- Rebuilt Anaglyph around convergence-centered synthetic disparity and a
  linear-light Dubois red/cyan projection, fixing the CPU path's 255× depth
  normalization error and restoring CPU/WebGL parity across every mode.
- Replaced Bayer Sensor's generic interpolation and output desaturation with
  true nearest/bilinear baselines, complete 5×5 gradient-corrected demosaicing,
  linear-light CFA capture, shot/read noise, pre-demosaic crosstalk, optical
  low-pass filtering, stable defects, and preserved alpha.
- Replaced Moiré / Aliasing's decorative sine overlays with actual rotated
  sampling, RGB emitter, and conventional CMYK screen lattices whose pitch,
  angle, aperture, and motion generate the visible aliases; source alpha and a
  true zero-strength identity are preserved.
- Corrected CCD direction labels and removed charge normalization and arbitrary
  red/blue trail bias; multiple overloaded wells now accumulate more spill.
- Preserved source alpha in Laser Speckle Projector and made independent
  diversity reduce contrast without systematically dimming projected light.
- Made Voronoi's spatial-grid search return the true nearest site, prevented
  transparent RGB from tinting cell averages and K-means centroids, stopped
  collapsed K-means inputs from accumulating duplicate dead clusters, and made
  Pixelsort honor its declared maximum interval size exactly without silently
  binary-quantizing direct-module output.
- Preserved source alpha through Lens Flare and Pop Art, made zero-intensity
  flare an exact opaque-input identity, premultiplied Facet's local-mean blur,
  retained transparent Facet coverage, and antialiased Facet seams.
- Restored sparse saved-state defaults for Lenticular, Spectrogram, Anaglyph,
  Bayer Sensor, and Moiré / Aliasing; associated ACTION and palette help text
  with their controls, keyed built-in palette choices by their runtime IDs so
  selected values display correctly, and corrected misleading screen-pitch
  and brightness-variation labels.
- Restored sparse direct-call defaults for LCD Display, Ultrasound, Night
  Vision, and Mavica FD7; corrected Mavica's native-output control to describe
  its 640×480 working-size ceiling; made Night Vision bloom, LCD logical-cell
  sampling, and Spectrogram DFTs alpha aware so hidden RGB cannot contaminate
  visible output.
- Bounded Mavica's intermediate allocation to its working resolution and
  cleared pooled staging pixels before translucent draws, preventing repeated
  renders from accumulating source-over alpha.
- Split installed filter-package modules in the packed-application build,
  bringing the largest JavaScript artifact back below the enforced 2 MB
  release ceiling without raising or suppressing the warning.
- Unified WebGL readouts with the shared canvas pool, reset reused drawing
  state, rejected duplicate releases, and made nested JPEG/Mavica ownership,
  float-target replacement, realm disposal, and exception cleanup explicit.
- Made shared texture/framebuffer allocation, shader/program linking, FFT
  program-cache initialization, and fullscreen-quad setup transactional, so
  failed creation, setup, resize, compile, link, or uniform lookup cannot leak
  partial GL handles or leave deleted resources published in caches.
- Coverage-weighted Ultrasound and Mavica statistics and spatial processing;
  normalized malformed LCD, Spectrogram, Night Vision, Ultrasound, and Mavica
  options while preserving valid custom palettes and runtime overrides.
- Hardened chain execution, worker fallback, previews, export, grayscale, and
  cache reuse as generation-scoped ownership transactions; stale async work
  can no longer emit, restore temporal state, reuse displayed or pinned
  canvases, or retain GPU resources after reset.
- Hardened imported and duplicated chains to the 16-stage limit, rejected
  malformed/prototype filter records and scalar state, preserved logical
  selection, and made v2 IDs plus per-entry/global audio modulation round-trip
  without dead targets or single-entry format loss.

## [0.3.0] - 2026-07-22

### Added

- Specification-grade and unusual display simulations covering PAL/SECAM,
  teletext, fax, Apollo slow-scan television, PXL-2000, Apple II HGR, ZX
  Spectrum, Game Boy Camera, Amiga HAM6, Baird mechanical television, CGA
  composite artifact color, PLATO plasma panels, and DLP sequential color.
- N-candidate ordered dithering, OKLab palette matching, and whole-buffer
  WASM-accelerated palette quantization paths.
- A reusable boundary-seeded RGBA16F jump-flood distance field plus SDF Boolean
  Sculpt, SDF Medial Axis, and animated SDF Flow Warp filters.
- Expanded shader, worker, backend-parity, malformed-state, temporal, and
  output-contract validation across the public filter registry.

### Changed

- SDF Stylize now uses a true signed boundary distance instead of an unsigned
  foreground seed approximation.
- Oversized palettes are reduced intelligently instead of being truncated, and
  the complete generated catalog remains available through selective imports.

### Fixed

- Corrected serpentine error-diffusion direction, pixel-sort iterator
  duplication, low-color octree hangs, and missing palette-mode fallbacks.
- Brought JavaScript and WASM Lab/OKLab conversion behavior into parity for
  fractional channels and linearized palette matching.
- Hardened signal decoders, filter workers, temporal state, and WebGL paths
  against malformed saved options and silent passthrough or black output.

## [0.2.0] - 2026-07-16

### Added

- Stable per-filter subpath imports under `filters/*`.
- An implementation-free metadata catalog and lazy canonical loader.
- Deterministic registry-derived generation and bundle-size contracts.
- A standalone packed-package example covering direct imports, lazy loading,
  sessions, workers, WASM readiness, and explicit cleanup.

### Fixed

- Ordered dithering now applies Nearest palette levels independently of the
  threshold map's quantization levels.

## [0.1.1] - 2026-07-16

### Changed

- Declared the filter package as an npm workspace and an explicit Ditherer
  application dependency.
- Added a release gate that builds the real Ditherer app against the packed
  tarball and verifies its module worker and RGB-to-Lab WASM payload.
- Restricted legacy engine implementation aliases to Vitest so production
  application builds consume only the public package entries.
- Added a documented, reproducible GitHub Packages release procedure.

## [0.1.0] - 2026-07-16

### Added

- Initial React-independent filter catalog and session runtime.
- Canvas2D, WebGL2, worker, temporal-state, palette, and optional WASM support.
- Root, client, worker, and WASM-bindings public entries with generated types.
- Packed consumer, browser, application, and complete shader-registry gates.
