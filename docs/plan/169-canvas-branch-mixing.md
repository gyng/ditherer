# 169. Match branch mixing to the browser

The Delay playback check disagrees with Canvas on the second draw on Linux.
Two successive branch mixes can compound a one-level difference. Preserve
the existing color tolerance and check alpha exactly.

1. Run the same two-branch case with the pinned Chromium version on x86 and
   ARM. Identify which draw differs by checking each Canvas contribution
   separately across all byte values and opacity levels.
2. If the difference is in Canvas rounding, measure it with one synthetic
   pixel when a worker first needs a fractional mix. Keep the choice local
   to that worker. Leave planning, masks, linear light, and the saved mix
   unchanged.
3. Compare the intermediate and final frames on both architectures, including
   pause, seek, a rejected trial, and replacing an entry. Verify the GPU and
   fallback paths, benchmark playback and check the Linux release gate.
