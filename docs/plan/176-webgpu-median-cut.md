# 176. Build the Median Cut palette on WebGPU

The existing pass maps pixels to a palette built by the worker. On detailed
video the sampling and weighted splits can take most of the frame time. Keep
the existing filter, saved settings and selection rules.

1. Test the palette against known images and an independent small weighted
   median cut. Cover odd sample grids, repeated colors, tied axes, a dominant
   final color, fewer colors than requested, non-power-of-two limits and each
   representative. Check the exact input after an eligible earlier filter.
2. Build the RGB palette and match the picture in one GPU submission. Combine
   equal samples, keep their first occurrence, split the widest weighted
   bucket and preserve palette order. Bound scratch and reject an incomplete
   result. Keep the existing path for inputs outside the supported limits.
3. Check whether the same approach can preserve Lab splits and averages.
   Keep higher precision where changing a near tie could replace a swatch.
   Exclude any worker palette construction from the candidate's timing when
   the GPU does the work independently.
4. Exercise the real shaders on hardware and software adapters. Compare
   results, warm playback costs and frame transfers with the current hybrid
   renderer and with WebGPU off. Keep the device's quality and speed checks.

## Outcome on 31 December 2026

The full GPU path covers opaque input, 2–32 colors and sample steps of 1–16.
For each dimension, round the number of samples up. The product must be at
least 8,192. Scratch uses 1,024 bytes plus 16 bytes per sample, capped at
128 MiB. A fully sampled 3840 × 2160 frame fits. Those limits apply to the
palette builder. The matcher can still use a worker-built palette.

- [Median Cut passes](../../packages/ditherer-filters/src/gpu/medianCut.ts)
  count unique RGB triples, track the earliest occurrence and split buckets
  using the weighted median. The final pass maps pixels using the ordered palette.
- [Lab keys](../../packages/ditherer-filters/src/gpu/medianLab.ts) use
  fixed-point contributions and refine the split inside the selected bin.
  Weighted comparisons keep both words of the product to avoid losing close
  decisions on neutral ramps. A failed table insertion or an ambiguous split
  can reject the GPU result. The worker retains its speed and quality checks.
- The [independent benchmark](../../scripts/gpu-median-cut.mjs) checks the
  GPU output against sorted samples. Run `WEBGPU_HD=1 WEBGPU_PALETTES=1 npm run bench:webgpu`
  for this check and the selection tests on changing frames.

See the [handoff](../handoff.md) for device measurements and release checks.
