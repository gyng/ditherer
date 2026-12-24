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

## Left out

Selections, fills, blend modes, images as layers, layers over the filters, and layers that change
over a video.
