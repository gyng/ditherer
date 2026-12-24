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
