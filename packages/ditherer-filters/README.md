# `@gyng/ditherer-filters`

Browser-native image filters extracted from Ditherer. The package is
React-independent and operates on `HTMLCanvasElement` or `OffscreenCanvas`.

## Install from GitHub Packages

GitHub's npm registry requires authentication for installs. Create a classic
personal access token with `read:packages`, expose it as
`GITHUB_PACKAGES_TOKEN`, and add this to the consuming project's `.npmrc`:

```ini
@gyng:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_PACKAGES_TOKEN}
```

Then install the package:

```sh
npm install @gyng/ditherer-filters
```

```ts
import { createFilterSession } from "@gyng/ditherer-filters";

const session = createFilterSession([
  { id: "mono", filter: "Grayscale" },
  { id: "dither", filter: "Floyd-Steinberg" },
]);

const { canvas } = await session.process(inputCanvas);
outputContext.drawImage(canvas, 0, 0);

session.dispose();
```

Use a session for video or temporal filters: it owns the previous-frame and
moving-average state associated with each chain-entry ID. For a one-off chain,
`runFilterChain(input, chain)` is also available.

Await each `session.process()` before submitting another frame; overlapping calls
reject instead of racing the session's history. `reset()`, `dispose()`, and
`setChain()` invalidate pending processing at its next cancellation checkpoint,
so stale work cannot write history into the changed session. As with
`shouldAbort`, the pending call returns the steps completed before cancellation.

For a small application that only needs one filter, import its stable subpath
without loading the complete registry:

```ts
import grayscale from "@gyng/ditherer-filters/filters/grayscale";

const output = await grayscale.func(inputCanvas, grayscale.defaults);
```

The serializable metadata catalog and lazy loader are separate entries:

```ts
import { filterCatalog } from "@gyng/ditherer-filters/catalog";
import { loadFilter } from "@gyng/ditherer-filters/lazy";

const definition = await loadFilter("Floyd-Steinberg");
```

`filterCatalog` contains picker metadata but no executable definitions. The
lazy entry emits one chunk per public filter module in modern bundlers. See
[`examples/filter-library`](../../examples/filter-library) for direct, lazy,
session, worker, WASM-readiness, and cleanup usage against a packed artifact.

The package is the source owner for the complete engine: the filter catalog,
palettes, Canvas2D/WebGL implementations, worker executor and client, and the
optional RGB-to-Lab WASM module all live under this package's `src/` tree.

Public entries:

- `@gyng/ditherer-filters` — catalog, palettes, utilities, and chain/session runtime
- `@gyng/ditherer-filters/client` — browser worker RPC client and wire types
- `@gyng/ditherer-filters/worker` — worker request executor for custom worker hosts
- `@gyng/ditherer-filters/wasm-bindings` — low-level generated WASM bindings
- `@gyng/ditherer-filters/catalog` — implementation-free picker metadata
- `@gyng/ditherer-filters/lazy` — on-demand canonical filter loading
- `@gyng/ditherer-filters/filters/*` — direct per-filter module imports

The client entry owns its module-worker URL, so bundlers copy and resolve the
worker asset with the installed package. Applications that only execute on the
main thread do not need to import it.

The first release target is a modern browser bundler. WebGL-only filters report
`requiresGL` in their definition; `glAvailable()` can be used for capability
checks. `wasmReady` resolves after the optional acceleration module initializes.

See [CHANGELOG.md](./CHANGELOG.md) for release notes and [RELEASING.md](./RELEASING.md)
for the verified GitHub Packages release procedure.

### Worker rendering and previews

Pass `webgpu: true` to allow the worker to use compatible compute shaders. Unsupported settings and devices fall back to the existing renderer. Each worker learns which chains are faster on this device. The decision is local to that worker. For separate WebGL draws during comparisons, set both `autoFuse` and `webgpu` to `false`. When using Vite, set `worker: { format: "es" }` to let the worker load WebGPU on demand. A single-file worker bundles the optional renderer up front.

When `isAnimating` and `hasVideoInput` are both true, the default diffusion scans may use parallel sections. Their dot positions can differ from the original sequence. For a single diffusion step, calibration checks legal colors and alpha on every pixel, then checks local tone and texture against a scalar scan of the input using the requested settings. Use `webgpu: false` when exact scan order matters. See [renderer coverage](../../docs/plan/167-webgpu-coverage.md).

Worker calls return full step outputs by default. For a read-only consumer, set `shareFinalOutput: true` to let the last step and `result.imageData` use the same buffer. Treat both as immutable and transfer a shared buffer only once.

To keep playback light, pass `stepOutputs: false`. Set `previewSize` on just the entries you want to see. For example, `previewSize: 200` returns an RGBA8 image up to 200 pixels on its longest side in `result.previews?.[entry.id]`. The maximum is 1024 pixels. Keep these display images separate from `prevInputs`, `prevOutputs` and `emaMaps`. For each returned `prevOutputs` entry, send `frame.worked ?? frame.imageData` as that step’s previous output in the next request. This gives feedback effects their own pixels before resizing or mixing.

With `runFilterChain`, pass `retainStepCanvases: false` to release intermediate canvases as you go. To inspect a step that would otherwise be combined with the next color operation, set `previewStep: id => id === selectedId`. Copy the pixels you need during `onStep`. The canvas can be reused as soon as that callback returns.

During playback with `isAnimating: true` and `stepOutputs: false`, the worker sends the frame before running optional WebGPU comparisons. It runs at most one comparison at a time. If `result.bitmapEligible` is true, this video chain has a hardware path ready to benchmark with browser images. Keep sending pixels when the flag is absent.

The `stepTimes` array reports the backend and time in milliseconds for each step. A combined WebGPU draw reports its total on the first step, with `groupSize` covering the whole group. If you adapt quality, use `budgetMs ?? ms` per step to attribute that cost to the slowest member. A reduced draw can include `resizeMs`, the part of `ms` spent shrinking and restoring the picture. Wait briefly while `calibrating` is true before judging a new renderer.

The optional `webgpuReason` on each timing explains the decision for that draw. For example, `adapter` means the worker could not obtain an adapter, `playback` means the parallel scan needs moving video, `checking` means a comparison is underway, and `speed` means WebGPU missed the speed target. Use `backend` to identify what rendered the frame. A missing reason does not indicate failure.

Video callers may transfer an `inputBitmap` with an empty `imageData` buffer. The worker consumes the input. When a result has a `bitmap`, draw it and call `close()` even if a newer frame arrived. Otherwise read `imageData` as usual. Pixel-only requests always return pixels.

### Temporal history allocation

Built-in filters declare the previous-frame buffers they consume through
`history: { prevInput: true, prevOutput: true, ema: true }`, selecting only the
needed fields. Built-ins without a declaration need no injected history; their
animation clock and internal simulation state continue to work normally.
Worker step previews are retained separately from temporal history.

Custom filter definitions without `history` retain all three buffers for
compatibility. Set `history: {}` for a stateless custom filter, or enable only the
buffers it reads. This avoids unnecessary pixel readbacks, allocations, and EMA
updates. To select different buffers by mode, provide `historyFor(options)`.
`getFilterHistory(filter, options)` checks `usesHistory(options)` first. A false
result skips all buffers. Otherwise it uses `historyFor` when available.
`getFilterHistory(filter)` without options returns the static requirements.

Both frame runners supply `_chainEntryId`, the entry’s ID, alongside its current
position in `_chainIndex`. Use the ID to check whether a different entry has
taken over a position before reusing simulation state.

Idle canvases are cached up to 64 MiB of estimated RGBA storage and 64 canvases
across all dimensions. `clearCanvasPool()` releases only idle backing stores;
`disposeSharedFilterResources()` also clears this cache. Checked-out canvases
remain owned by their callers.
