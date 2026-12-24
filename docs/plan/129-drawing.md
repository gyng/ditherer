# 129 — Drawing: brushes, pixel pencil, new canvas, shortcuts

- **Strokes stay data.** A stroke has points as shares of the picture, a tip and a seed, and is painted
  again whenever the layers are. Everything a tip does must follow from those alone, so that undo,
  exports and other scales give the same stroke.
- **Tips** (`utils/brushes.ts`): round, soft, square, nib, ink, marker,
  spray, chalk, charcoal, watercolor, gouache, oil. All but the plain round
  one are painted on a canvas of their own, which is then colored and laid on with the opacity.
- **Oil and gouache** (`utils/oilPaint.ts`) are a simulation of a flat brush. A row of hairs crosses the stroke, a
  pixel or less apart. Each lays paint of its own color and thickness, runs dry, skips over the grain, and takes
  up what is wet below it. Colors mix as pigments do (Kubelka–Munk), so blue and yellow give green. Light from
  the top left then falls on the thickness. Gouache is the same without the ridges.
- **Watercolor, marker, chalk, charcoal** (`utils/fieldPaint.ts`) keep how far inside the stroke each pixel lies,
  and work out the rest from that and the paper: pooled rims, blooms, grain. Watercolor and marker multiply.
- **In hand**: a stroke that goes on is painted from where it was. Once finished it is painted whole, as its end
  differs.
- **Autosave**: `App/useAutosave` keeps each drawing in IndexedDB a moment after a change.
- **Pencil** colors whole pixels. A stroke keeps the size of the grid it was drawn on, so another scale
  shows the same squares.
- **Fill** floods from a point over what lies on its own layer.
- **Pictures** as layers: the pixels are kept beside the state (`utils/layerImages.ts`) and layers name them
  by id, so that undo steps stay small. Project files hold them.
- **Speed**: painted strokes are kept, and only the ones after them are painted anew.
- **Shortcuts** (`utils/shortcuts.ts`): one list of defaults, each the id of a command in `Shell/commands.ts`.
  Settings changes them; `Shell/useShortcutKeys` is the only listener.

## Selecting

- `utils/selection.ts`. A box or lasso takes pixels off the chosen paint layer. The hole is a `cut` stroke, and the
  pixels become an image layer whose `from` names the layer they came off. While it is held it can be moved, scaled,
  turned, flipped and duplicated like any image layer.
- **Putting it down** (`settle`: Done, Enter, Escape, another tool) turns it into a `stamp` stroke on that layer, so
  undo, projects and exports need nothing new. Without a paint layer, a copy comes off the picture itself.
- **Handles**: a corner keeps the proportions unless Shift is held, a side stretches one way, and Alt scales from
  the middle. Shift turns in steps of 15°. Text has corners only.
- Up to 512 pixels wide or high, pixels are taken whole, so that hole and piece fit without a seam.

## Dither patterns

`utils/ditherPattern.ts`. The pencil can color only some of the pixels: Bayer, dots, lines or diagonal, at any shade.
The pattern starts at the corner of the layer, so strokes fit together. The color button shows the palette of the
chosen filter, or of the last filter that has one.

## Autosave rules

- A tab that finds its drawing changed by another tab since it last saved keeps its own as a new one.
- Another file begins another drawing. A slideshow is not saved.
- What was not saved as the page goes away is noted in sessionStorage, and laid over the kept drawing on a reload.

## Agents

`webmcp/drawing.ts` has `newCanvas`, `draw` (many strokes in one call, one undo step) and `setLayer` (text, pictures,
moving, order, removing). All sizes are in pixels of the picture. `getCurrentChain` lists the layers too. Each tool
returns once its result is on screen.

## Layers above the filters, repeating strokes, cropping

- `blend` and `above` are fields of every layer but areas. Those above are drawn on the result, in the app and in
  exports, so the filters never see them.
- Symmetry is worked out when a stroke is laid down. Each repeat is a stroke of its own, so undo, export and agents need
  to know nothing of it.
- Cropping loads another picture and moves the layers in shares of it. An undo step names its picture, and pictures are
  held for as long as the file is open.

## Frame by frame

- Frames are not lists of layers. A layer has an optional `frame`, and without one it is on all. So there is one flat
  list, and undo, autosave, projects and areas work as before.
- The state has `animation { frames, fps }`, the chosen `frame`, and `playingFrame` while they play.
- Playing waits for each result, so a slow chain plays slower but leaves none out. An export takes the frame from the
  time, one loop of them by default.
- Onion skin lies over the picture and is never part of the result.
- `modern-gif` lost a change that lay in a single row of pixels. `animatedGif.ts` writes GIFs in its place, keeps up to
  255 colors exactly, and is tested against that library's reader.

## Selecting

- What is cut and what is taken are the same whole pixels at every size, and a piece is never made smaller, so putting it
  back restores the drawing exactly.

## Touch and pen

- A menu that a right click opens needs a long press on touch. iOS sends no event for one, so it is made in one place.
  Rows that can be dragged keep holding for that; their menu is behind the gear.
- Once a pen has drawn, a finger moves the picture, as the hand rests on it. "Draw with fingers" in the brush settings
  turns that off.
