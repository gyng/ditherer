# 171. Explain filter timings

The starter video can show WASM for Floyd-Steinberg even on a fast GPU. On the
bundled clip, the parallel scan with the CGA palette can exceed the color drift
limit before the timing comparison finishes.

1. Report the outcome with the worker step that produced the picture. Keep a
   rejected comparison's reason with its existing timing key. Keep per-frame
   decisions local to the draw. Do not change eligibility, timing, thresholds,
   pixel output or the order in which playback sends frames.
2. Explain the renderer in the chain and in Quality → Frame profile. Keep the
   short readings, group totals and preview controls. Use a help cursor and
   share the explanation with the preview tip. Do not add another button.
3. Test the worker decisions, the displayed reasons, the cursor and a real
   tooltip. Check the default clip, paused playback, settings and narrow screens.
   Run the release checks and document the optional field in the library.
4. Cover both the first-step timings of WebGPU groups and the last-step
   timings of WebGL color groups. A slow group needs one combined time
   with all its members identified, including when two groups touch.
