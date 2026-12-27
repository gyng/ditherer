# 134 — Glitch rate

- Test repeated frames, seeks, independent chain positions, old settings and export at a different rate.
- Share damage timing and seeded randomness between Glitch and Glitch Blocks. Keep Hold still independent.
- Carry the source frame timestamp and playback position with the pixels through previews, workers, Live and export. Use the decoded timestamp even when several export slots show one frame. Leave global redraw scheduling alone.
- Check a 24 fps clip on a faster display, rate changes, paused seeks, capture and an export in a browser.
