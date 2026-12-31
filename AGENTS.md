# Ditherer — Agent Guidelines

## Project Overview

Ditherer processes pictures and video in the browser with configurable filter chains, palette extraction and URL sharing.

**Stack:** React 19, Vite, TypeScript, Rust/WASM (color space conversions), Radix UI + cmdk behind an in-repo component library (`src/ui`).

**Quick reference:** `npm run dev` (dev server) · `npm run build` (production build to `build/`) · `npm run test` (Vitest) · `npm run test:e2e` (Playwright) · `npm run check:quick` (before you commit) · `npm run lint` (oxlint, plus Biome CSS checks via `npm run lint:css`).

---

## Before pushing

Every push to `main` deploys the app. Before each push, review the outgoing changes
and update [CHANGELOG.md](CHANGELOG.md) in the same push for anything users will
notice. Put the newest date first. Keep release highlights short and record additions,
behavior changes, fixes and removals in the detailed changelog. For catalog changes,
check the outgoing filter, look and palette names against the previous build.
Explain where to find new features, how saved work may change and what replaces
removed options. Skip internal-only work.
For changes to the published filter library, also update its
[package changelog](packages/ditherer-filters/CHANGELOG.md) under Unreleased.

## Compatibility and archives

Prefer backward-compatible changes. Keep shared URLs, saved looks and projects
readable when options change. Migrate old names and defaults on load and test an
older example alongside a fresh round trip. Check shared links in a clean browser
so local state cannot hide a missing field.

Before replacing a major version, prefer archiving the last working build and
tagging its source commit. Keep its assets together under a versioned path,
isolate its service worker and storage from the current app, and verify the
archive opens old links. Document the archive location and any migration limits
in the changelog. Do not overwrite older archives.

## Architecture

### Component Hierarchy

The image fills the stage. The filter column opens settings in a separate
inspector in Compact or in place in the inline layout. Default to Compact above
960px and inline on narrower screens. Keep explicit preferences, pins and
scroll positions local to the browser. The bottom line holds the file name,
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
`Field`, `TextField`, `RadioGroup`, `ProgressBar`, `Chips` (the pills of long lists), `FavoriteStar`. The loading screen in `index.html` uses the
styles of `ProgressBar` too.
Radix supplies focus, keyboard and dismissal behaviour.

**Showcase** — `/ui.html` on the dev server shows every component in any theme.

**Filter controls** — `src/ui/controls/`: `FilterControls` turns `optionTypes`
into controls, including palettes, colours, curves and threshold previews. `ThemePicker` lists
the palettes. A new palette category goes under a pill in `paletteGroups.ts`, and `palettes/names.ts` (package) has the
names that cannot be made from the key.

**App sections** — `src/components/`:

- `App` — joins the state to `Shell`. Its logic is in hooks beside it:
  `useSourceMedia`, `useVideoTransport`, `useOutputFullscreen`, `useHistory`
  (undo), `useAudioMapping` and `useSlideshow`. `useSourceMedia` also starts and
  stops the camera and live screen capture (`src/utils/liveVideo.ts`)
- `Shell` — stage, transport, bottom line, dialogs, and `commands.ts`, the one
  list of actions behind the Menu
- `ChainColumn` — the chain list. `ChainList/useChainEditor.ts` has its logic.
  `Inspector` shows the selected filter and pinned settings from other steps in
  Compact. Target pins by entry ID so reordering cannot redirect edits.
- `useSortable` (`src/ui`) — drag to reorder, used by both chain lists
- `ChainPopover` — the chain without settings, used from Mixer
- `FilterPicker` — searchable filter list for adding and replacing
- `LooksBrowser` — presets, saved looks and filters with live previews
- `favorites.ts`, `FavoriteStar` — favorite filters and looks. A list option cannot hold a button, so the star is
  for the pointer only; always offer the same for the keyboard
- `SaveAs` — image and video export. Video files are decoded frame by frame
  (`export/sourceFrames.ts`), never by seeking a player, so that no frame is lost
- `App/AudioMixer`, `App/AudioGraph`, `App/useMidiLinks`, `AudioVizControls` — sound and MIDI
  mappings in Mixer. Sound analysis is `src/utils/audioAnalysis.ts`, and the inputs
  are opened in `src/utils/audioSources.ts`
- `ChainColumn/EntrySettings` — a filter's settings, with its strength, mask (`MixControls`) and
  keyframes (`src/utils/keyframes.ts`, `src/ui/controls/RangeField`, `Shell/SeekKeys`)
- `ChainColumn/PictureHandles` — dots over the picture that drag what a filter places in it. A filter gets one for
  each pair of settings such as `lightX` and `lightY` (or `x` and `y`) that go from 0 to 1, colored by `lightColor`
- `Shell/useCameraDrag`, `utils/camera.ts` — a drag with the right button turns the camera of a 3D filter. The filter
  names its two settings in `camera`. A press without a drag must still open the menu
- `Shell/useZoom`, `Shell/useZoomGestures` — zoom and pan of the picture on the stage
- `Shell/QualityButton` — scale, frame rates and the resolution each filter works at,
  which `App/useAdaptiveQuality.ts` chooses while it is on Auto. Anything that saves the picture must first await
  `holdQuality`, or it may save a reduced one
- `Shell/PanelMenu` — Filters, Layers, History, Mixer and Live share the column
- `Shell/LivePanel` controls the session owned by App (`src/live/session.ts`). It outlives panel
  switches. Send only completed result pixels to `live/output.ts`. Keep the audience surface
  free of controls, errors and cursor. End show releases the window, frames and MIDI input.
  `live/show.ts` owns clock, cues, signal overrides and takeover. Use the same signals for editing and shows.
  Keep the clock and show out of undo and projects. Only a show needs output and wake lock. Extend `webmcp/live.ts` with each
  stage so an agent can run it without sound or precise call timing.
- `LiveDialog` keeps Play, Sound, Media and Setup mounted under the monitor and safety keys.
  Route show commands via `liveTabs.ts`. Send `audio-chain` and `audio-filter` to Mixer.
  Read mappings through `getSignalSnapshot`, input through `getAudioVizSnapshot`.
  `live/mappings.ts` changes copies. Only explicit project edits outside a show persist.
  Agent pads and files stay temporary until kept by a person. Only a person can explicitly replace unread pads. Protect unread files.
- `utils/pictureFrames.ts` schedules picture work in the visible output window when available.
  Use it for video, filter and mapping loops so pending work migrates with the projector.
- LivePads, WebMCP and MIDI share cues. In live/, notes.ts binds notes, sets.ts stores sets,
  media.ts bounds decoding, capture and playback. `live/looks.ts` resolves chains and beat ramps using the shared WebMCP chain reader.
  `live/program.ts` commits only completed frames from its own renderer. Keep editor actions
  out of this path and dispose all show resources when the session ends.
  `live/budget.ts` skips slow steps only for the audience. Report them in Live and liveState.
  `live/automation.ts` handles beat LFOs, bar energy and rotation. Validate `livePassage`
  before publishing. Auditions use a separate worker. Keep manual overrides above LFOs
  and preserve personal rotation on takeover.
  Keep deck draws independent (live/decks.ts, fader.ts). Mix before safety in transitions.ts.
  Run live/deckProbe.ts on hardware. Gear uses midiClock.ts, lights.ts and setlist.ts.
  projector.ts and warp.ts map only the output before safety. Keep scan.ts local and opt-in.
  Select ports explicitly. Protect personal lists and review code before scheduling.
  Run the WebMCP soak with `LIVE_SOAK_SECONDS` (8 by default).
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
- `src/webmcp/` — the tools browser agents use (`npm run test:e2e:webmcp`, Chrome with WebMCP testing enabled). Drawing is in
  `drawing.ts`. `WebMCPAccess` owns the default-on device setting shared by Settings, Menu and Live.
  Keep it outside agent control. Pass the registration signal to downloads and check it
  after waits before making changes. Switching off cancels agent work and preserves takeover.
  A new feature that agents could use needs a tool or a field there. Return a failure as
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

The package runtime owns chain order and temporal state. `FilterContext.tsx` supplies persistent maps
(`prevOutputMapRef`, `prevInputMapRef`, `emaMapRef`) and manages workers, caches, dispatch and frame scheduling. Keep side effects out of the reducer.

### Filter System

The picker has 404 filters (405 catalog entries including `None`). A filter is a module in `packages/ditherer-filters/src/filters/` exporting:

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
  history: { prevOutput: true }, // optional, only if read (see below)
};
```

The `optionTypes` declaration drives the UI — the `FilterControls` component reads it and renders the matching control for each option. This is a **data-driven UI** pattern: filters declare what controls they need, the framework renders them. Every option should have a `desc`, shown behind an info icon. A choice in an `ENUM` can have its own `desc`, shown under its name; add one when the name does not explain it. Set `rate: true` on a `RANGE` that the place in time is worked out from, such as a speed: it cannot have keyframes.

**IDs:** the `id` of a filter or look never changes once released, and a new one is never reused. Whatever is kept (links, saved work, favorites, pads, MIDI links, thumbnails) names filters by it, through `src/utils/filterIds.ts`. The shown name can change at any time. When a released name goes to another filter, add it to `FORMER` there.

**Control types:** `RANGE`, `BOOL`, `ENUM`, `STRING`, `TEXT`, `COLOR`,
`COLOR_ARRAY`, `CURVE`, `PALETTE`, `ACTION` and `THRESHOLD_MAP_PREVIEW`. Each maps
to a control in `src/ui/controls/FilterControls.tsx`.

**Adding a new filter:** Create a new file in `packages/ditherer-filters/src/filters/`, define `optionTypes`, `defaults`, and the filter function, then import it and add a `catalog` entry with `id`/`displayName`/`category`/`description` in `packages/ditherer-filters/src/filters/index.ts`. This builds both `filterList` and the worker registry `filterIndex`. A filter that is one shader needs only options and GLSL: use `shaderFilter` (`utils/shaderFilter.ts`), as `kintsugi.ts` does. With `shape: true` it can ask how near a place is
(`nearAt`) and where it faces (`normalAt`), guessed by `utils/shape.ts`; add `SURFACE_OPTION` so that a depth map works too. The UI controls are generated automatically from `optionTypes`. Then run `npm --prefix packages/ditherer-filters run generate`, which lists it for the package, and `npm run looks`, which draws its picture for the filter list (`npm run looks -- --all` after changing how filters look).

Only JavaScript in Program requires exact, in-memory approval in `utils/codePolicy.ts`.
Only a person may grant it via CodeEditor. Never trust serialized flags or agent requests.
Validate custom GLSL automatically and keep it in workers, including previews and exports.

### GPU color passes

WebGPU is a browser preference in Settings. Library callers opt in with `webgpu: true`. Add fixed WGSL passes in `gpu/`, register supported settings and extend the parity cases in `scripts/bench-webgpu.mjs`. Return null for unsupported variants. Register discontinuous thresholds in `hardDecisions` so the worker checks upstream samples exactly. Keep playback comparisons after the frame reply and allow only one at a time. Keep editable shaders outside the compute path.

Run `npm run report:webgpu` to check catalog and preset eligibility, then run `npm run bench:webgpu`, `WEBGPU_LOOKS=1 npm run bench:webgpu`, `WEBGPU_TRANSITIONS=1 npm run bench:webgpu` and `npm run bench:color` on real hardware. Use `WEBGPU_HD=1 WEBGPU_LOOKS=1 npm run bench:webgpu` to check cuts at 720p.

Check manual CRT Degauss pulses and camera sizing with `WEBGPU_CAMERAS=1 npm run bench:webgpu`. For Motion Vectors compare the actual fields and the rendered frames with `WEBGPU_MOTION=1 npm run bench:webgpu`. Check startup and steady timings with `WEBGPU_PLAYBACK=1 npm run bench:webgpu`. Add `WEBGPU_UHD=1` for 1080p and 4K. Check WebGL fallback with `npm run test:gl`. The browser coverage gate also runs `npx playwright test test/e2e/webgpu.smoke.spec.ts` on SwiftShader for pixel checks and device recovery. See [coverage and selection](docs/plan/167-webgpu-coverage.md).

For specialized playback checks, run `npm run bench:webgpu` with one of `WEBGPU_LIVE=1`, `WEBGPU_PALETTES=1`, `WEBGPU_PIXELSORT=1`, `WEBGPU_SCOPE=1`, `WEBGPU_JPEG=1` or `WEBGPU_VECTOR=1`. Add `WEBGPU_HD=1` for 720p. Use `WEBGPU_SOFTWARE=1` and `WEBGPU_FALLBACK=1` in separate runs to check software and missing adapters. Run benchmarks one at a time so their timings are meaningful.

Use `WEBGPU_CATALOG=1 npm run bench:webgpu` to compare changing frames for every eligible picker default. For dithering changes, use `WEBGPU_DITHERS=1 WEBGPU_HD=1 npm run bench:webgpu` for default playback decisions, reduced working sizes and pinned previews. Use `WEBGPU_DIFFUSION=1 WEBGPU_HD=1 npm run bench:webgpu` for repeatability, custom palettes and gradient checks. Parallel feedback is for video playback only. Check exact palette membership and alpha, local tone and edge contrast. Keep original scan order for stills and frame-by-frame exports. Screenshots and real-time recording use the displayed result. Test temporal changes across skipped frames, discarded trials and device loss, committing history only after a successful draw.

Verify the algorithm on a known input before comparing renderers. They can share a bug. For direct parallel diffusion, check the requested method against samples of the input in `gpu/diffusionQuality.ts`. Keep the quality check outside the timed draw. Report why a renderer ran or was declined with that step's `webgpuReason`. Use `WEBGPU_COLOR_CONTRACTS=1`, `WEBGPU_DISTORT_CONTRACTS=1`, `WEBGPU_SIMULATE_CONTRACTS=1` or `WEBGPU_ADVANCED_CONTRACTS=1` with `npm run bench:webgpu` to check individual families against known signals.

Playback omits intermediate outputs by default. Honor each entry’s `previewSize` without changing later pixels. Keep those display images separate from the still cache and the buffers used by temporal effects. When `shareFinalOutput` is set, treat the final buffer as read-only and transfer it only once. A bitmap response replaces the final pixel buffer. Close it even when the frame is superseded. For temporal feedback, use the worker’s `worked` pixels when present so strength, branch compositing and resizing cannot feed back into the next frame.

For a stateless, alpha-preserving point transform, declare `colorOperation` on the filter. Return a typed `ColorOperation` or undefined when its settings require a separate pass. Keep shader code and numeric packing in `utils/colorPass.ts` and eligibility rules in `utils/colorFusion.ts`. Never fold a mask, temporal effect, branch, resolution change or nonidentity palette into these passes. Compare actual pixels with separate draws in the GL smoke suite. Run `npm run bench:color` to compare worker throughput, including readback, and report the renderer. New picker defaults that differ from legacy defaults must serialize explicitly.

### Temporal Pipeline

Filters can read state from previous frames via injected options:

| Option              | Type                        | Description                                                          |
| ------------------- | --------------------------- | -------------------------------------------------------------------- |
| `_prevOutput`       | `Uint8ClampedArray \| null` | This filter's output pixels from the previous frame                  |
| `_prevInput`        | `Uint8ClampedArray \| null` | This filter's input pixels from the previous frame                   |
| `_ema`              | `Float32Array \| null`      | Exponential moving average of input pixels (α=0.1, ~10-frame window) |
| `_mediaTime`        | `number`                    | Source frame timestamp in seconds, or frame number for capture       |
| `_playbackTime`     | `number`                    | Playhead or animation clock in seconds, sampled with the input       |
| `_frameIndex`       | `number`                    | Global frame counter                                                 |
| `_isAnimating`      | `boolean`                   | Whether the animation loop is running                                |
| `_linearize`        | `boolean`                   | User has gamma-correct mode on                                       |
| `_wasmAcceleration` | `boolean`                   | User has WASM accel on                                               |
| `_chainIndex`       | `number`                    | Current place in the chain                                           |
| `_chainEntryId`     | `string`                    | Entry ID. Check before reusing state when a slot changes owner       |

Declare the buffers a filter reads in `history` (`prevOutput`, `prevInput`, `ema`).
For conditional buffers, use `usesHistory(options)` to skip them all or `historyFor(options)` to select a subset. Keep the full static declaration for callers without options.
The runtime uses `getFilterHistory`. The editor carries history across worker
frames and only commits it with a successful result. A built-in with no history
declaration gets no history buffers. See Motion Detect and Custom shader.

### WASM Module

`packages/ditherer-filters/src/wasm/rgba2laba/` contains a Rust crate compiled to WASM for performance-critical color space conversions (RGB to CIE Lab). Loaded via dynamic import with JS fallback if WASM fails to load.

The page and workers use `gl/lifetime.ts` to reject frames interrupted by context loss.
Use `linkProgram` for lazy restoration and `resetWithGL` for private GL caches.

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
- These filters use WebGL2 as their reference renderer and must pass `npm run test:gl`. The browser gate
  is the authoritative shader compile, enum-branch, and real-draw validation.

### Filter Chains

Filters compose into chains (max 16 entries). The chain is the unit of work — the package runtime runs each enabled entry sequentially, feeding one output into the next, while `FilterContext` supplies app-level caching and scheduling. State is serialized to URL hash and localStorage so users can share or save chains.

Curated chain presets live in `src/components/ChainList/presets.ts` (`CHAIN_PRESETS`). To add a preset, append an entry with an `id`, referencing existing filter `displayName`s — no code change needed. Its category says what one looks for; `Motion` is for what shows nothing on a still, and gets a moving picture. Then run `npm run looks`, which draws its picture for the looks browser.
`npm run images` makes the link preview, icons and screenshots again (`scripts/generate-images.mjs`).
Previews and thumbnails go through `src/utils/renderPreview.ts`, which runs them in a worker of
their own. Do not run filters for them on the main thread.

When auditing or pruning presets, run `npm run report:presets` first. The report flags exact duplicate preset signatures and surfaces high-similarity preset pairs so cleanup decisions are based on the current preset data rather than eyeballing the list.

### Directory Structure

`packages/ditherer-filters/src/index.ts` exports the filter catalog and runtime.
Its siblings cover filters, GL execution and pools, palettes, constants, core utilities,
WASM and workers (RPC client, wire types and executor). App code lives in `src/`
under components, ui, context, reducers, live, utils and styles.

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
- **Text people read** goes through `t` from `@src/i18n`, in whole sentences with `{places}`, and counts through
  `plural`. Never translate a value that code compares. A `memo` component with text calls `useLanguage()`. After
  changing text run `npm run i18n` and translate what is new in `src/i18n/locales/`: `test/i18n.test.ts` fails until
  every language has it. The lists name the places of each text. Explain an ambiguous one in `src/i18n/notes.json`.
  When one word needs two translations, add what it means after `##`, as in `t("Play##tab for performing")`: it is never
  shown. Join lists with `list()`.
  See [Languages](docs/plan/180-languages.md).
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
- **Real GPU** — Use `PLAYWRIGHT_GPU=1 PLAYWRIGHT_ANGLE=gl` (headless Mesa d3d12) for register pressure, occupancy and video speed. **Print and read UNMASKED_RENDERER_WEBGL before trusting numbers**. Limits vary (1024 vs 4096 fragment uniforms). Wall time measures readback. Use `EXT_disjoint_timer_query_webgl2`, report spread and reproduce. See [GPU benchmarking](docs/gpu-benchmarking.md).
- **WASM load timing**: `wasmIsLoaded()` returns false until the async WASM init resolves. Benchmarks that run immediately after page load will see JS fallback numbers for all WASM-accelerated filters. Always wait for WASM before measuring (see `bench.ts` for the pattern).

---

## Plans

[docs/plan/](docs/plan/) is chronological. In 132, output, pads, the Live/Mixer
merge, Staying up, AI VJ, the VJ kit, decks, gear, projection mapping and Live tabs passed review.

When making non-trivial changes, write a plan first under `docs/plan/NNN-name.md` and reference it from the commit.
