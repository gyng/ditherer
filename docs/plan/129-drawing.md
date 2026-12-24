# 129 — Drawing: brushes, pixel pencil, new canvas, shortcuts

- **Strokes stay data.** A stroke has points as shares of the picture, a tip and a seed, and is painted
  again whenever the layers are. Everything a tip does must follow from those alone, so that undo,
  exports and other scales give the same stroke.
- **Tips** (`utils/brushes.ts`): round, soft, square, nib, ink, spray, chalk, oil. All but the plain round
  one are painted on a canvas of their own, which is then colored and laid on with the opacity.
- **Oil** is a simulation. Bristles sit in a disc, trail behind the hand on springs, spread when pressed,
  and hold an amount of paint each. They lay it down until they run dry, skip over the grain of the paper
  as they do, and pick up the paint that lies on the layer. Colors mix as pigments do (Kubelka–Munk),
  so blue and yellow give green.
- **Pencil** colors whole pixels. A stroke keeps the size of the grid it was drawn on, so another scale
  shows the same squares.
- **Fill** floods from a point over what lies on its own layer.
- **Pictures** as layers: the pixels are kept beside the state (`utils/layerImages.ts`) and layers name them
  by id, so that undo steps stay small. Project files hold them.
- **Speed**: painted strokes are kept, and only the ones after them are painted anew.
- **Shortcuts** (`utils/shortcuts.ts`): one list of defaults, each the id of a command in `Shell/commands.ts`.
  Settings changes them; `Shell/useShortcutKeys` is the only listener.
