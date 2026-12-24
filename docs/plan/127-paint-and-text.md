# 127 — Paint, text and layers

Simple editing on the picture, from a floating toolbar that is one button until it is opened.

- **Before the filters.** Layers are drawn onto the input canvas, so paint and text are dithered
  with the picture. A video export draws them onto each decoded frame.
- **Not pixels.** A layer holds strokes or a text, with places and sizes as shares of the picture.
  It stays sharp at any scale, and an undo step stays small.
- **A stroke is a draft until it ends.** `layersDraft` shows it through the filters as it is drawn,
  and undo gets one step for it.
- **They belong to the picture.** Undo and project files have them. Links, looks and saved chains do
  not, and loading one leaves them alone. Opening another file keeps them.

## Bling

Glitter, stickers and frames in the manner of the glitter graphics of the 2000s (`src/utils/bling.ts`).

- A color has a finish: plain, glitter or rainbow. It holds for the brush, shapes, text and stickers.
- Stickers and frames are strokes of a paint layer, so undo, the eraser, moving and saving need
  nothing of their own. "Bling it" makes one layer with a frame, stickers and sparkles, and again
  replaces it.
- It moves in a loop of ten steps and one second. On a still `useGlint` moves it on, at the pace of
  the filters and not with reduced motion. A video and an export take the step from the time.

## Left out

Selections, fills, blend modes, images as layers, layers over the filters, and layers that change
over a video.
