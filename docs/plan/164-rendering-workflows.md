# 164. Rendering and proofing

Extend the numeric color operation contract, retain compatible passes in GPU textures and bound scratch memory. Test float, gamut, rounding and readback boundaries against reference pixels. Keep branch and preview caches correct under edits.

Review adaptive quality, profiling and comparison controls. Add perceptual diffusion, stable video options, reference matching, proofing and exact palette export where the existing features fall short. Preserve saved defaults and avoid duplicate filters.

Run unit, browser, GPU and build gates. Benchmark representative chains and document hardware and limits.

## Verification

On Apple M4 with Chromium ANGLE Metal, the 1280 × 720 nine-step chain measured 33.6 ms separate and 5.7 ms combined (interquartile ranges 33.4–35.6 and 5.5–5.9 ms). A second run measured 102.3 and 17.4 ms. Absolute times varied considerably. Both runs had zero differing bytes on all six opaque comparisons at 360p and 720p. The benchmark includes readback and excludes worker messaging and UI. Run `PLAYWRIGHT_GPU=1 PLAYWRIGHT_ANGLE=metal npm run bench:color` on macOS and check the renderer before interpreting times.

The automatic path preserves per-step rounding for eligible opaque prefixes. High precision can intentionally change pixels. It keeps multiple curve passes on the GPU and uses half-float intermediates where available. The pool budget is soft because history textures must survive across frames. Display P3 applies to supported native-size PNG exports. The editor continues to work in sRGB. Paper previews approximate dot gain and do not model a particular printer.
