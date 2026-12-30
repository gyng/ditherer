# 174. A steadier Glitch default on video

JPEG corruption changes with the bytes in each compressed frame. Even a
held seed may scramble different parts of the picture as the subject moves.

1. Compare Glitch on consecutive frames from the same video. Measure changes
   to the damage separately from changes to the source. Check that the
   result still has visible damage and that the underlying picture moves.
2. Start new video picks with localized BMP shifts at a lower rate. Use the
   existing controls and playback clock. Keep the original still and library
   defaults, presets, explicit options and old links. Do not rewrite an
   existing filter when switching sources.
3. Check normal and branch picks, clean shared links, repeatable timing across
   preview, playback and export, fallback renderers and performance.
