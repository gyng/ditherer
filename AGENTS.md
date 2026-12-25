# Ditherer — Agent Guidelines

## Project Overview

Ditherer is a browser-based image/video processing tool. Users load an image, select a dithering algorithm (or other effect), adjust parameters via a control panel, and apply the filter. The app also supports video frame processing, palette extraction, and state export/import via URL.

**Stack:** React 19, Vite, TypeScript, Rust/WASM (color space conversions), Radix UI + cmdk behind an in-repo component library (`src/ui`).

**Quick reference:** `npm run dev` (dev server) · `npm run build` (production build to `build/`) · `npm run test` (Vitest) · `npm run test:e2e` (Playwright) · `npm run check:quick` (before you commit) · `npm run lint` (oxlint, plus Biome CSS checks via `npm run lint:css`).

---

## Architecture

### Component Hierarchy

One layout, many skins. The image fills the stage, the filter chain is a list on
the right with settings opened in place, and a bottom line holds the file name,
Menu and Export. Everything else is in the searchable Menu.

**Tokens** — `--ui-*` custom properties in `src/styles/ui.css` (modern light and
dark). Components read colour, type and shape only from these.

**Palettes** — `src/styles/themes.css`: colors only, on the modern look. The name
starts with `light-` or `dark-`. Text must meet WCAG AA.

**Skins** — `src/styles/skins.css`: Windows 98, XP, Aero and Mac OS X Aqua. `<html data-skin data-theme>` selects one. A skin replaces token values
and restyles elements by `data-part`; it must not change layout or markup, and
components must not branch on the skin. Themes are listed in `src/ui/skin.ts`.
`index.html` applies the stored theme before first paint, so a new skin prefix
goes in its pattern too (`test/ui/skin.test.ts` checks this).

**Component library** — `src/ui/`, imported as `@src/ui`: `Button`, `IconButton`, `Dialog`,
`Heading`, `Menu`, `Popover`, `Select`, `Slider`, `Switch`, `Tabs`, `Disclosure`,
`Field`, `TextField`, `RadioGroup`, `ProgressBar`. The loading screen in `index.html` uses the
styles of `ProgressBar` too.
Radix supplies focus, keyboard and dismissal behaviour.

**Showcase** — `/ui.html` on the dev server shows every component in any theme.

**Filter controls** — `src/ui/controls/`: `FilterControls` turns `optionTypes`
into controls, including palettes, colours, curves and threshold previews.

**App sections** — `src/components/`:

- `App` — joins the state to `Shell`. Its logic is in hooks beside it:
  `useSourceMedia`, `useVideoTransport`, `useOutputFullscreen`, `useHistory`
  (undo), `useAudioMapping` and `useSlideshow`. `useSourceMedia` also starts and
  stops the camera and live screen capture (`src/utils/liveVideo.ts`)
- `Shell` — stage, transport, bottom line, dialogs, and `commands.ts`, the one
  list of actions behind the Menu
- `ChainColumn` — the chain list; `ChainList/useChainEditor.ts` has its logic
- `useSortable` (`src/ui`) — drag to reorder, used by both chain lists
- `ChainPopover` — the chain without settings, used from the audio mixer
- `FilterPicker` — searchable filter list for adding and replacing
- `LooksBrowser` — presets, saved looks and filters with live previews
- `favorites.ts`, `FavoriteStar` — favorite filters and looks. A list option cannot hold a button, so the star is
  for the pointer only; always offer the same for the keyboard
- `SaveAs` — image and video export. Video files are decoded frame by frame
  (`export/sourceFrames.ts`), never by seeking a player, so that no frame is lost
- `App/AudioMixer`, `App/AudioGraph`, `App/useMidiLinks`, `AudioVizControls` — audio and MIDI input
  and mapping; the sound analysis is `src/utils/audioAnalysis.ts`, and the inputs
  are opened in `src/utils/audioSources.ts`
- `ChainColumn/EntrySettings` — a filter's settings, with its strength, mask (`MixControls`) and
  keyframes (`src/utils/keyframes.ts`, `src/ui/controls/RangeField`, `Shell/SeekKeys`)
- `ChainColumn/PictureHandles` — dots over the picture that drag what a filter places in it. A filter gets one for
  each pair of settings such as `lightX` and `lightY` (or `x` and `y`) that go from 0 to 1, colored by `lightColor`
- `Shell/useZoom`, `Shell/useZoomGestures` — zoom and pan of the picture on the stage
- `Shell/QualityButton` — scale, frame rates and the resolution each filter works at,
  which `App/useAdaptiveQuality.ts` chooses while it is on Auto. Anything that saves the picture must first await
  `holdQuality`, or it may save a reduced one
- `Shell/PanelMenu` — the icons at the right edge: Filters, Layers and the Mixer share the column
- Areas painted with the filter brush are layers with filters of their own. `state.chain` stays one
  flat list, in which an entry names its `area`; `useChainEditor` shows one group of it, and both
  runners lay the areas with `trackAreas` (package, `utils/area.ts`)
- A branch (`docs/plan/131-branching-chains.md`) is a line of filters beside the main one. Its entries stay in the flat
  chain and each carry the same `branch`. Change it with `chainSetBranch`; rules and lanes are in
  `src/reducers/branches.ts`, and `ChainColumn/BranchControls` sets how it joins. A press on the line inserts a filter there
- `LayerTools` — paint, text and layers on the picture. They are drawn before the filters
  (`src/utils/layers.ts`), onto the input canvas and onto each frame of an export. Undo steps and
  project files have them, links and looks do not. Glitter, stickers and frames (`src/utils/bling.ts`)
  loop in one second
- Brushes are in `src/utils/brushes.ts`, `oilPaint.ts` (oil, gouache) and `fieldPaint.ts`
  (watercolor, marker, chalk, charcoal). A stroke is painted again on undo, resize and
  export, so it must look the same each time: take chance from `seeded(stroke.seed)`, never `Math.random`
- `src/utils/shortcuts.ts` — every keyboard shortcut. One runs the command with the same id, through
  `Shell/useShortcutKeys`; do not add other key listeners for commands. Give a button its key in the tip with `withKey`. `Shell/ShortcutsDialog` changes them
- `App/useSoundOnStill` — redraws a still while sound moves its settings
- `App/useAutosave` — keeps drawings in IndexedDB (`src/utils/drawings.ts`). A reload of the tab brings its drawing
  back, `Shell/Drawings` offers the last one on a later visit and lists the others with the projects
- A layer is painted on a canvas in its own coordinates, which can reach beyond the picture (`regionOf` in
  `src/utils/layers.ts`), so moving it paints nothing anew
- `src/utils/selection.ts` — a selected part of a layer: a `cut` stroke, a held image layer, then a `stamp` stroke
- `src/utils/frames.ts` — drawing frame by frame. A layer with a `frame` is only on that one. Use `layersAt(layers,
  frameNow(state))` for what shows, but pass on the whole `state.layers`. `LayerTools/FrameStrip` shows them, and
  `App/useFramePlayer` plays them on a still. Over a video or in an export the time chooses the frame
- A layer can `blend`, and lie `above` the filters: `onPicture` and `onResult` (`layers.ts`) tell the two apart
- `src/utils/symmetry.ts` repeats strokes, `smudge.ts` drags paint, and `LayerTools/savedBrushes.ts` keeps brushes
- `src/utils/reframe.ts`, `Shell/ResizeDialog` — crops or scales the picture with its drawing. Undo steps name the
  picture they belong to, which `useHistory.notePicture` holds
- `SaveAs/export/animatedGif.ts`, `animatedPng.ts` — our own writers, as every frame must come out exactly
- `Shell/SourceMenu` — all a picture can come from, behind the name of the open one. `Shell/useLocalFiles` and
  `src/utils/localFiles.ts` hold handles of files on the device, where the browser has them: they open again from the
  menu, and a project saves back to its file. Always leave a way without them, as Safari, Firefox and phones have none
- Whatever opens another picture must call `startAnother` of `useAutosave` first, or it is saved into the open project
- Open media only through `withInputLoading` (`useSourceMedia`), and check `isLatest` after each wait, so that the file
  chosen last wins
- The camera is a live source, like a shared screen (`src/utils/liveVideo.ts`, `useSourceMedia`)
- Projects: a kept drawing with a `title` stays until it is deleted, others make room for new ones.
  `src/utils/projectFile.ts` packs one with its picture into a `.ditherer` file. Check what comes out of such a file
- `Shell/HistoryPanel` lists the undo steps. `src/utils/describeStep.ts` names each from what changed, so a new kind
  of change needs a name there
- A project (`Shell/ProjectStrip`, `App/useAutosave`) has several pictures: records of `utils/drawings.ts` with the
  same `set`. What is opened meanwhile joins it. Whoever saves takes a `snapshot` at once, as the next picture may be
  there before it is written
- `Shell/BatchDialog` runs the chain on many pictures with `renderFrameForExport`. `Shell/SeparationsDialog` splits
  the result into a plate for each ink (`src/utils/separations.ts`)
- `Shell/NewCanvasDialog` — an empty picture. While drawing, a pasted picture becomes a layer (`src/utils/layerImages.ts`)
- `src/utils/ditherPattern.ts` — dither patterns of the pencil
- `src/pwa/` — installing and offline use. `serviceWorker.js` becomes `sw.js` in a build
  (`scripts/service-worker-plugin.mjs` lists the files). `src/pwa/attention.ts` keeps the screen on
  while an export or slideshow runs, and marks the app icon when an export ends. A new version takes over once all pages of the last are closed.
  Browser specs block it; `pwa.spec.ts` does not. `useLaunchedFiles` opens what other apps share
- Touch: `src/ui/longPress.ts` opens right-click menus inside `[data-long-press]`. While drawing, two fingers zoom, a
  tap of two undoes and of three redoes, holding takes a color, and after the first use of a pen a finger pans
- `src/webmcp/` — the tools browser agents use (`npm run test:e2e:webmcp`, Chrome 159+). Drawing is in
  `drawing.ts`. A new feature that agents could use needs a tool or a field there. Return a failure as
  `{ error }`: Chrome does not pass on what a thrown error says
- `ContextMenu` (`src/ui`) — right-click menus; `Shell/StageMenu` is the picture's. Give what a right click offers
  a second way as well, such as a menu button, as phones have none where holding drags
- `ChainColumn/useLineMotion.ts` — what the line does when filters come, are copied or show their pictures
- `ChainList/filterClipboard.ts` — copied filters, for `CHAIN_PASTE`. Not the clipboard of the device, which has the picture
- `Shell/useSlowStep` — names the filter that makes the video slow
- `Shell/Dissolve` — covers the result with the previous picture and dithers it
  away when the look changes
- `Shell/SlideshowPreview` — a slideshow in miniature, apart from the chain and its
  undo history. Both pick looks with `ChainList/randomLook.ts`

### State Management

App state is managed via React Context + `useReducer` in `src/reducers/filters.ts`. Components consume state via `useFilter()` (`src/context/useFilter.ts`). No external state library.
A playing video changes that state with every frame. Use `useCalmFilter()` for what need not be drawn again for each one.

Key state shape:

- `chain` — array of `ChainEntry { id, displayName, filter, enabled }` (max 16 entries)
- `activeIndex` — which chain entry is selected for editing
- `selected` — compat shim derived from `chain[activeIndex]`
- `inputImage` / `outputImage` — source and processed canvases
- `video` — video element for realtime filtering
- Scale, grayscale, playback, linearize, wasmAcceleration

The package runtime owns ordered chain execution and temporal-state semantics. `FilterContext.tsx` bridges its persistent maps (`prevOutputMapRef`, `prevInputMapRef`, `emaMapRef`) into that runtime and owns worker selection, app caching, dispatch, and frame-loop scheduling. The reducer is pure data shape; the context handles side effects.

### Filter System

Filters are the core domain (more than 300 catalog entries). Each filter is a self-contained module in `packages/ditherer-filters/src/filters/` exporting:

```typescript
// Every filter exports this shape
export const optionTypes = {
  paramName: { type: RANGE, range: [0, 255], step: 1, default: 128, desc: "What this controls" },
};

export const defaults = {
  paramName: optionTypes.paramName.default,
};

const filterFunc = (input: HTMLCanvasElement, options = defaults) => HTMLCanvasElement;

export default {
  name: "FilterName",
  func: filterFunc,
  options: defaults,
  optionTypes,
  defaults,
  description: "One-line user-facing summary",
  mainThread: true, // optional — only if the filter needs the temporal pipeline (see below)
};
```

The `optionTypes` declaration drives the UI — the `FilterControls` component reads it and renders the matching control for each option. This is a **data-driven UI** pattern: filters declare what controls they need, the framework renders them. Every option should have a `desc`, shown behind an info icon. A choice in an `ENUM` can have its own `desc`, shown under its name; add one when the name does not explain it. Set `rate: true` on a `RANGE` that the place in time is worked out from, such as a speed: it cannot have keyframes.

**Control types:** `RANGE`, `BOOL`, `ENUM`, `STRING`, `TEXT`, `COLOR`,
`COLOR_ARRAY`, `CURVE`, `PALETTE`, `ACTION` and `THRESHOLD_MAP_PREVIEW`. Each maps
to a control in `src/ui/controls/FilterControls.tsx`.

**Adding a new filter:** Create a new file in `packages/ditherer-filters/src/filters/`, define `optionTypes`, `defaults`, and the filter function, then register it in `packages/ditherer-filters/src/filters/index.ts` (both the import and a `filterList` entry with `displayName`/`category`/`description`). If the filter is worker-capable (`mainThread` is not `true`), it must also be present in the `filterIndex` registry in that same file or the browser worker path will silently skip it. A filter that is one shader needs only options and GLSL: use `shaderFilter` (`utils/shaderFilter.ts`), as `kintsugi.ts` does. With `shape: true` it can ask how near a place is
(`nearAt`) and where it faces (`normalAt`), guessed by `utils/shape.ts`; add `SURFACE_OPTION` so that a depth map works too. The UI controls are generated automatically from `optionTypes`. Then run `npm --prefix packages/ditherer-filters run generate`, which lists it for the package, and `npm run looks`, which draws its picture for the filter list (`npm run looks -- --all` after changing how filters look).

### Temporal Pipeline

Filters can read state from previous frames via injected options:

| Option              | Type                        | Description                                                          |
| ------------------- | --------------------------- | -------------------------------------------------------------------- |
| `_prevOutput`       | `Uint8ClampedArray \| null` | This filter's output pixels from the previous frame                  |
| `_prevInput`        | `Uint8ClampedArray \| null` | This filter's input pixels from the previous frame                   |
| `_ema`              | `Float32Array \| null`      | Exponential moving average of input pixels (α=0.1, ~10-frame window) |
| `_frameIndex`       | `number`                    | Global frame counter                                                 |
| `_isAnimating`      | `boolean`                   | Whether the animation loop is running                                |
| `_linearize`        | `boolean`                   | User has gamma-correct mode on                                       |
| `_wasmAcceleration` | `boolean`                   | User has WASM accel on                                               |
| `_chainIndex`       | `number`                    | Place in the chain: key module-level state by it                     |

These are populated by `FilterContext` and persist across calls in main-thread refs.

**`mainThread: true` flag.** Filters that read `_prevOutput`/`_prevInput`/`_ema`, hold module-level state across calls (ring buffers, accumulators), or use `dispatch` MUST declare `mainThread: true` on their default export. Without it the filter chain runs in a Web Worker where the temporal state and module state don't persist, and the filter silently does nothing.

`FilterContext.chainNeedsMainThread` checks this flag — there is no central name list. Adding a new temporal filter only requires setting the flag on its export.

Existing temporal filters: motion detect, motion heatmap, motion pixelate, long exposure, frame blend, temporal edge, temporal color cycle, phosphor decay, after-image, chronophotography, slit scan, time mosaic, freeze frame glitch, video feedback, wake turbulence, background subtraction, datamosh, e-ink (ghosting), VHS (line persistence), oscilloscope (phosphor), reaction-diffusion, cellular automata, matrix rain, the error-diffusion factory (when `temporalBleed > 0`), and analog static (when `persistence > 0`).

### WASM Module

`packages/ditherer-filters/src/wasm/rgba2laba/` contains a Rust crate compiled to WASM for performance-critical color space conversions (RGB to CIE Lab). Loaded via dynamic import with JS fallback if WASM fails to load.

### Acceleration capability flags (`noGL` / `noWASM`)

Filters can declare on their `defineFilter` export when a backend fundamentally can't accelerate them. The string is the short reason shown in the inline-timing tooltip — so the UI tells you "don't ask us to port this" instead of inviting another optimise request.

```ts
export default defineFilter({
  name: "Floyd-Steinberg",
  func: /* … */,
  noGL: "error diffusion is sequential; GL is gather-only. Use Ordered for parallel dithering.",
});
```

When to set these:

- **`noGL`** — the algorithm has a hard sequential dependency on previous output pixels that a fragment shader can't express (error-diffusion kernels: Floyd-Steinberg, Atkinson, Jarvis, Sierra, Stucki, Burkes, etc.). Anything gather-parallel (per-pixel compute, separable blurs, coordinate remaps, threshold-matrix dither) is GL-friendly and should be ported rather than flagged.
- **`noWASM`** — the filter's hot path is dominated by Canvas2D calls (graphics primitives, `fillRect`, `drawImage` composites) that Rust/WASM can't replace without re-implementing Canvas2D, OR it's so trivial that WASM marshalling overhead dominates.

What's already covered:

- `errorDiffusingFilterFactory.ts` sets `noGL` on every kernel it produces.
- Parallel dithering (Ordered, Halftone) has no `noGL` and is GL-accelerated.

Don't flag a filter just because its GL port hasn't landed yet — only flag when the algorithm fundamentally can't be expressed in a fragment shader.

**New filters: GL-only (`requiresGL: true`) by default.** When the filter is gather-parallel (per-pixel compute, neighborhood reads, coordinate remaps, sampling history textures) write the GL path and skip the JS fallback. A naive JS implementation is too slow for video and just adds dead code paths to maintain. Only ship a JS fallback when the algorithm is genuinely sequential (error diffusion) or trivially cheap, or when the filter must run in environments where WebGL2 is unavailable. The dispatcher renders a "WebGL2 required" stub for `requiresGL` filters on unsupported hardware, so users see why it didn't run.

**WebGL shader validation is a release gate.** `npm run test:gl` launches a real
Chromium WebGL2 context, forces GPU acceleration across the complete filter
registry, and validates every path that compiles or draws. It also requires
`requiresGL` filters to issue an actual draw, initializes temporal GPU state,
and rejects transparent or opaque-black output, preventing silent passthrough
and black-frame regressions.
Run it after adding or changing GLSL; unit/jsdom tests cannot compile shaders.

### Raymarching and ray tracing

The raymarching family treats the loaded image as height, silhouette, material,
emission, or environment data. Its registered filters are Heightfield Raymarch,
Silhouette Extrusion, Voxel Landscape, Glass Surface, Relief Reflections,
Volumetric Light, SDF Melt, Fractal Portal, and Path-Traced Diorama.

The extended worlds/materials suite adds Luminance Caverns, Black Hole Lens,
Thin-Film Iridescence, Subsurface Wax, Cone-Traced AO, Chromatic Prism Tracer,
Portal Hall, Image Fossil, Volumetric Cloud Sculpture, and Raymarched Maze. The
maze uses a connected binary-tree layout and derives a guaranteed route to the
exit in shader; keep that connectivity invariant if its wall logic changes.

- Keep shader loops compile-time bounded and use uniform-controlled early exits.
- Use `packages/ditherer-filters/src/utils/glSinglePass.ts` only for generic source-backed full-screen
  passes; filters continue to own their shader, controls, and uniforms.
- Filters that evolve procedural samples set `temporal` and `autoAnimate`.
  Path-Traced Diorama accumulates through its per-entry `_prevOutput` history.
- These filters are WebGL2-only and must pass `npm run test:gl`; the browser gate
  is the authoritative shader compile, enum-branch, and real-draw validation.

### Filter Chains

Filters compose into chains (max 16 entries). The chain is the unit of work — the package runtime runs each enabled entry sequentially, feeding one output into the next, while `FilterContext` supplies app-level caching and scheduling. State is serialized to URL hash and localStorage so users can share or save chains.

Curated chain presets live in `src/components/ChainList/presets.ts` (`CHAIN_PRESETS`). To add a preset, append an entry referencing existing filter `displayName`s — no code change needed. Its category says what one looks for; `Motion` is for what shows nothing on a still, and gets a moving picture. Then run `npm run looks`, which draws its picture for the looks browser.
`npm run images` makes the link preview, icons and screenshots again (`scripts/generate-images.mjs`).
Previews and thumbnails go through `src/utils/renderPreview.ts`, which runs them in a worker of
their own. Do not run filters for them on the main thread.

When auditing or pruning presets, run `npm run report:presets` first. The report flags exact duplicate preset signatures and surfaces high-similarity preset pairs so cleanup decisions are based on the current preset data rather than eyeballing the list.

### Directory Structure

```
packages/ditherer-filters/
  src/
    filters/          # Filter modules and canonical registry
    gl/               # Shared WebGL2 execution and texture pools
    palettes/         # Palette definitions and registry
    constants/        # Control and color-space tokens used by the engine
    utils/            # Core color, canvas, sampling, and buffer helpers
    wasm/rgba2laba/   # Rust/WASM RGB-to-Lab acceleration
    workers/          # Worker executor, RPC client, and wire types
    index.ts          # Public catalog/runtime entry
src/
  ui/                 # Component library, theme list, and filter controls
  components/
    App/              # App state and logic, audio mixer
    Shell/            # Layout, menu commands, transport, dialogs
    ChainColumn/      # Chain list with in-place settings
    ChainList/        # Chain editing logic, presets, thumbnails
    FilterPicker/     # Add or replace a filter (cmdk)
    LooksBrowser/     # Presets, saved chains, and filter browser
    SaveAs/           # Export dialog
  context/            # FilterContext — app bridge, scheduling, and dispatch
  reducers/           # App state reducer
  utils/              # App-only media, sharing, audio-viz, and policy helpers
  styles/             # Tokens (ui.css), skins (skins.css), global rules
docs/plan/            # Numbered implementation plans (010 = filter audit, etc.)
```

---

## Best Practices

### Test-Driven Development

Write tests when they protect behavior that could realistically regress. A good
test fails for the bug or missing capability, passes only when the intended
behavior works, and survives harmless refactors.

Write tests first for:

- **Bug fixes** — reproduce the user-visible failure before fixing it.
- **Pure functions** — color math, buffer operations, equalize, quantize, and
  deterministic state generation. Cover boundaries and meaningful branches.
- **Filter logic** — use small known buffers or signal patterns and assert the
  important output property or pixel values.
- **Reducers/state** — test action → externally observable state transitions.
- **Contracts** — verify registries resolve, serialized state round-trips, and
  backends agree where parity is promised.

Do not add a test merely to mirror edited literals or prove that a line of
configuration changed. Avoid assertions tied to private helper calls, exact
internal names, incidental ordering, or a fixed list of hand-picked records
unless that exact shape is a product contract. For data-only edits such as a
preset swapping one registered filter for another, prefer the existing
registry, signature, and end-to-end validation. Add a new test only when the
edit reveals an uncovered invariant worth protecting.

### Testing Pyramid

Keep the suite weighted toward fast, deterministic tests:

1. **Unit tests (most)** — pure utilities, reducers, option normalization,
   deterministic temporal state, and small-buffer filter math.
2. **Integration and contract tests (fewer)** — filter registration, chain
   execution, serialization, worker/main-thread parity, palette passes, and
   CPU/GL/WASM backend agreement.
3. **Browser end-to-end tests (few)** — WebGL shader compilation, real Canvas
   behavior, media playback/export, and critical user workflows that jsdom
   cannot represent.
4. **Visual and performance checks (targeted)** — reference images, signal
   metrics, and benchmarks for effects where appearance or throughput is the
   contract. Use tolerances and document the renderer/hardware.

Before adding an expensive browser test, ask whether a lower layer can protect
the same behavior. Before adding a unit test, ask whether it asserts a durable
outcome rather than restating the implementation. Use the smallest layer that
would have caught the regression.

Use Vitest for unit/integration tests and Playwright for real-browser behavior.
Tests live in `test/` mirroring `src/` structure.

**Fast loop.** `npm run check:quick` checks formatting, lint and types, and runs
the unit tests that your uncommitted changes can affect. `npm run test:e2e` runs
the browser specs except the GL sweep. `npm run check` is the full gate.

Keeping tests fast:

- Start a file with `// @vitest-environment node` unless it needs a DOM. Setting
  up jsdom costs more than most test files.
- Browser specs run against a production build made once per run, so editing
  source during a run is safe. `PLAYWRIGHT_DEV=1` runs them on the dev server
  instead, and is needed to use a server that is already running. Coverage runs always do, because they need one URL per source file.
- Never sleep. Wait for a condition, or call `installClock(page)` before
  `openApp` and skip ahead with `page.clock`; `settleEdit` gets past the undo
  delay. In Vitest use fake timers.
- Every browser test gets a fresh context. Specs run in parallel, so a test must
  not depend on another.

Coverage follows the same pyramid. `npm run test:coverage` measures the Vitest
layer; browser suites emit source-mapped V8 coverage for WebGL, WASM, workers,
media, and React integration; `npm run coverage:merge` combines both. CI uses
`npm run test:coverage:gate`. Do not remove a difficult module from the
denominator to raise the percentage—route it through the browser layer or
extract deterministic decision logic. A “does not throw” sweep is useful smoke
coverage, but it does not replace branch, failure-recovery, or output-contract
tests.

### Code Style

- **No premature abstraction.** Three similar lines > one clever helper.
- **Filters are self-contained.** Don't create cross-filter dependencies. Shared logic goes in `utils/`.
- **Data-driven UI.** Declare controls via `optionTypes`, don't create custom UI per filter.
- **Mutate buffers in place** for performance (image processing operates on `Uint8ClampedArray`). Clone canvases when you need a clean copy.
- **Keep filter functions pure** where possible — take a canvas, return a canvas. Side effects (async dispatch) are the exception, not the rule.

### Component Guidelines

- Build from `@src/ui`. Add a primitive there before styling a one-off control.
- For a tooltip use `data-tip`, never `title`. Do not put one where it would cover the
  next thing to click.
- Every control needs an accessible name. Use `Field` for a visible label.
- Colours, fonts, radii and shadows come from `--ui-*` tokens, so every skin works.
  Put a `data-part` on anything a skin needs to restyle.
- New actions go in `Shell/commands.ts`, which makes them searchable.
- Touch targets are at least 44px on phones. Text meets WCAG AA in every skin.
- Motion uses `--ui-quick`, `--ui-ease`, `--ui-spring` and `--ui-bounce`. For motion that
  follows the pointer use `src/ui/spring.ts`, and check `hasMotion` first. Skins may set the time to
  zero, and reduced motion must skip it.
- `solid` is the button for the one main action on a surface.
- CSS Modules for component styles. Global styles only in `src/styles/`.
- Keep the `FilterControls` switch on option type flat.

### Performance

- Image processing is CPU-bound. Keep filter hot loops tight — avoid allocations, use typed arrays.
- WASM for expensive color math (Lab distance). JS fallback must exist.
- Memoize expensive conversions (e.g., `wasmRgba2labaMemo`).
- `requestAnimationFrame` for video frame processing — don't block the main thread.
- **WebGL2 benchmarks default to swiftshader (software renderer)** — GL numbers are slower than real GPU hardware. When benchmarking GL vs WASM, use `_webglAcceleration: false` to isolate the WASM path. The GL fast path is still correct and will outperform WASM on a real GPU; swiftshader results do not indicate a regression for end users.
- **A real GPU is reachable** — `PLAYWRIGHT_GPU=1 PLAYWRIGHT_ANGLE=gl` routes Playwright through Mesa's d3d12 driver to the actual adapter, headless, with nothing needed in your shell. Required for any question a software rasterizer can't answer (register pressure, occupancy, "fast enough for video"), because swiftshader and llvmpipe model none of it. **Print `UNMASKED_RENDERER_WEBGL` and read it before trusting a GL number** — limits differ enough to mislead you (`MAX_FRAGMENT_UNIFORM_VECTORS` is 4096 on swiftshader, 1024 on an RTX 3080). Wall-clock GL timing measures the readback, not the shader; use `EXT_disjoint_timer_query_webgl2`, report spread, and reproduce before believing a result. See [docs/gpu-benchmarking.md](docs/gpu-benchmarking.md) for the method, the traps, and a worked example of getting it wrong.
- **WASM load timing**: `wasmIsLoaded()` returns false until the async WASM init resolves. Benchmarks that run immediately after page load will see JS fallback numbers for all WASM-accelerated filters. Always wait for WASM before measuring (see `bench.ts` for the pattern).

---

## Plans

Implementation plans live in [docs/plan/](docs/plan/). Numbered chronologically:

- 001 — modernization (complete)
- 002 — gamma-correct pipeline
- 003 — wide-gamut color
- 004 — js → ts migration (complete)
- 005 — realtime perf
- 006 — filter list organization
- 007 — filter chaining
- 008 — algorithm optimization
- 009 — temporal filters (pipeline shipped, several filters built)
- 010 — filter audit (descriptions, blue noise, 11 new temporal filters, presets)
- 011 — export dialog (SaveAs)
- 125 — modern UI: component library, single layout, and skins
- 126 — iteration speed: prebuilt browser suite, cheaper checks, App split into hooks
- 127 to 129 — paint and text, filter areas, drawing
- 130 — camera, history, projects, batch export, print separations
- 131 — branching chains (complete)
- 132 — live shows: output window, pads, decks, mapping (queued)

When making non-trivial changes, write a plan first under `docs/plan/NNN-name.md` and reference it from the commit.
