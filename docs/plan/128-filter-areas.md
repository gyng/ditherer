# 128 — Filter areas and the panel menu

A filter chain becomes a tool: paint where it applies. The panels on the right get a menu of icons.

- **An area is a layer** (`kind: "area"`, `src/utils/layers.ts`): strokes that say where, as for
  paint, and an opacity. It has filters of its own.
- **One flat chain.** Each `ChainEntry` may name its `area`. The ones without are for the whole
  picture and come first, and the reducer keeps the ones of an area together, in the order of the
  layers. So keyframes, sound, quality, undo and the limit of 16 filters need nothing new.
- **An area starts from the original**, with its paint and text, not from the filtered picture.
  Its result is laid over what is below it. Both executors do this with `trackAreas`
  (`packages/ditherer-filters/src/utils/area.ts`).
- **The column shows one group**: the filters of the area that is being edited, or of the whole
  picture. Looks, random chains and Clear go to that group.
- Links, looks and saved chains have one group without its area. Projects and undo have all.
- **The menu on the right** opens Filters, Layers or the Mixer. Filters is open by default, and
  pressing the open one closes it.

## Later

Paint and text above the filters, pictures as layers, blend modes, a blank canvas.
