# 175. Cumulative Glitch

Extend [Glitch on video](174-glitch-video.md) with a **Cumulative** choice
under **New damage**. Let the user choose the rate and number of patterns to
keep. Leave existing modes, saved links and the fresh video default intact.

1. Build up damage on the current source. Apply each pattern in time order
   and retire the oldest when the selected limit is reached. Derive the
   window from playback time so retries, seeking and exporting do not
   depend on previously displayed frames. Hold still keeps its single seed.
2. Keep the existing per-frame work limits for byte corruption and WebGPU.
   Handle all Glitch formats. Use the same BMP edits for the worker and the
   GPU. Leave the separate Glitch blocks filter's timing modes alone.
3. Check the first pattern, accumulation, rollover, seeks, skipped frames,
   clean shared links and a real export. Compare the full image on GPU and
   fallback. Check damage coverage on the bundled clip.
