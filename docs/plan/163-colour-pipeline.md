# 163. Colour pipeline

Preserve existing looks by making precision grouping opt-in. Combine compatible adjacent colour operations in one floating-point shader and stop at observable boundaries. Check actual draws and output pixels in Chromium.

Audit palette membership and transparent pixels, add temporal palette stability and edge-aware debanding, and extend the existing palette report. Offer perceptual source mapping and colour-managed PNG export with embedded ICC profiles. Verify transformations, profile metadata and fallback behaviour, then run local release checks.

## Review and defaults

Automatic fusion is on for a compatible opaque worker prefix without intermediate outputs. It keeps byte rounding. A new Brightness/Contrast pick turns on high precision explicitly, so serialization against the old defaults preserves both new and old links. Requested intermediate previews render from the group's original input. A rounded preview cannot restart a floating-point run.

The app chunk budget is now 1,200 kB. Vite and the production assertion share the value in `scripts/app-budget.mjs`.

## Local comparison

`PLAYWRIGHT_GPU=1 PLAYWRIGHT_ANGLE=metal node scripts/bench-color-fusion.mjs` reported Apple M4 through ANGLE Metal. The harness calls the worker executor directly, alternating modes and measuring wall time including readback. At 1280 × 720, after three warmups per mode, the 11 measured frames per mode gave these median times and interquartile ranges in milliseconds.

| Steps                                       | Separate         | Automatic     |
| ------------------------------------------- | ---------------- | ------------- |
| Adjustment and partial RGB inversion        | 10.8 (8.5–13.8)  | 6.0 (5.6–6.4) |
| Same, then grayscale and another adjustment | 20.7 (17.4–22.6) | 6.4 (6.1–7.7) |

The compared frames matched byte for byte at both sizes on Metal and SwiftShader. This measures the specified chains and excludes message transfer, video decoding and presentation. High precision can change pixels, so the GL gate checks it separately.
