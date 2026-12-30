# Development

For using Ditherer, see the [README](../README.md).
For the latest renderer changes and release checks, see the [handoff](handoff.md).

## Commands

```bash
npm install
npm run dev
npm run build
npm run preview
npm run lint
npm run typecheck
npm run test
```

If tooling fails to parse a source or configuration file, run
`node scripts/check-source-integrity.mjs` to detect NUL-byte corruption without
relying on npm.

Extra repo utilities:

- `npm run bench` to run performance benches
- `npm run bench:compare` to compare benchmark runs
- `npm run report:presets` to find duplicate or highly similar presets
- `npm run images` to make the link preview, app icons, README screenshots and install screenshots again
  after the app has changed how it looks. `npm run images -- link readme` makes only those kinds.
  Upload `docs/social-preview.png` by hand under the repository's Settings > General > Social preview,
  as GitHub has no other way
- `npm run looks` to draw the pictures of new or changed looks and filters
- `npm run gallery` to regenerate `docs/gallery/GALLERY.md` and preview assets. It is older than many of
  the filters

## Build output and deployment

A push to `main` deploys the site to GitHub Pages as soon as it builds. CI runs beside it, so a version that fails
its checks can already be live.

`npm run build` writes a static build to `build/`. The app uses `base: "./"` in Vite, so the output can be hosted from a subdirectory or copied to a static host without extra routing setup.

## Architecture and contributing

- [AGENTS.md](../AGENTS.md) covers architecture, filter registration, the temporal pipeline, and contribution expectations
- [`packages/ditherer-filters/src/filters/index.ts`](../packages/ditherer-filters/src/filters/index.ts) is the registry for filter metadata and worker-visible entries
- [`packages/ditherer-filters/src/runtime.ts`](../packages/ditherer-filters/src/runtime.ts) owns reusable chain execution and temporal state
- [`src/context/FilterContext.tsx`](../src/context/FilterContext.tsx) connects the library runtime to React, sharing, audio modulation, previews, and worker orchestration
- [docs/plan/](plan/) contains numbered implementation plans

## Filter library

The React-independent browser engine is prepared for distribution through
GitHub Packages as `@gyng/ditherer-filters`; source and authenticated install
instructions live in
[`packages/ditherer-filters`](../packages/ditherer-filters/README.md).
It exports the catalog, option metadata, palettes, Canvas2D/WebGL/WASM runtime,
stateful temporal sessions, capability checks, and a worker entry point.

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

Build and validate the distributable package with `npm run build:lib` and
`npm run test:lib`. The initial package target is modern browser bundlers and
accepts `HTMLCanvasElement` or `OffscreenCanvas` input.
