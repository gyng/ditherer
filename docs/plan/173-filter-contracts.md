# 173. Check filter behavior with known inputs

Follow [the dithering checks](172-dither-correctness.md) with a review of
other filter families. Two renderers can share a bug. Compare output to the
filter's stated behavior first. Use renderer comparisons to catch differences
and performance tests to choose among correct implementations.

- Start with palette application and color transforms, then blur and edge
  kernels. Use exact swatches, ramps, neutral settings and impulse responses.
  Check alpha, linear light and the promised behavior at the image boundary.
- For geometry, temporal and effect filters, use landmarks, isolated frames
  and repeatable sequences where appropriate. Check important options alongside
  defaults. Keep deliberate artistic choices when there is no clear contract.
- Reproduce defects before editing. Exercise the actual GPU shaders where
  applicable, including fallback and composed chains. Keep state, saved
  settings and shared links readable. Document visible changes and the
  remaining limits of the audit.
