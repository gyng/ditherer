# 165. Rendering, editing and delivery

1. Reuse the existing worker, GPU passes, palette metrics and frame scheduler. Keep compatible spatial operations on textures, prewarm built-in programs, avoid obsolete output and limit local paint work.
2. Extend existing dithering, extraction and sampling choices with temporal noise, motion compensation, perceptual matching and edge retention.
3. Workflow changes excluded at user request.
4. Prototype a separately benchmarked WebGPU path and high-bit-depth and HDR output. Keep experimental operations explicit and document source precision.
5. Test pixels, state and browser behavior. Check the production budget, update both changelogs and record hardware limits.

## Review

The initial WebGPU path handled opaque frames with compatible color operations. [The WebGPU expansion](166-webgpu.md) covers current selection, including branches, masks and custom palettes. Exporting a 16-bit PNG carries available source precision. Rec. 2020 PQ uses 203-nit SDR white.

Chromium on Apple M4, ANGLE Metal, 1280 × 720, median elapsed time including readback over 11 timed runs after 3 warmups:

| Chain                        |       Reference |                   Accelerated |
| ---------------------------- | --------------: | ----------------------------: |
| Woven Cloth, Knitted, Frost  |         14.7 ms | 7.1 ms with resident textures |
| Invert, Posterize, Grayscale | 6.8 ms on WebGL |              3.4 ms on WebGPU |

These are local measurements. Run `PLAYWRIGHT_GPU=1 PLAYWRIGHT_ANGLE=metal npm run bench:color` to repeat on macOS. The worker comparison covers intermediate images at every Posterize setting, including half-byte ties at 15 and 29 levels. The GL smoke suite checks repeated motion frames, temporal noise tone, spatial parity and alpha boundaries. Browser tests check the default switch, persistence, PNG headers and filter brush on desktop and phone.
