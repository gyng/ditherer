# ditherer

Browser-based image and video creation for dithering, palette reduction, glitch art, print simulation, temporal effects, and filter-chain experimentation.

Audio-reactive too: drive visuals with live microphone or tab audio through a mixer for one filter, the whole chain, or the slideshow.

Also useful for lightweight VJing and live visuals too: swap sources, keep output framing stable, and drive filters from live audio.

[Live Site](https://gyng.github.io/ditherer/) · [Gallery](docs/gallery/GALLERY.md)

|                                                                            |                                                                                   |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| ![Video Feedback](docs/gallery/filters/animated/filter-video-feedback.gif) | ![Floyd-Steinberg](docs/gallery/filters/animated/filter-floyd-steinberg.gif)      |
| ![Cyberpunk Preset](docs/gallery/presets/animated/preset-cyberpunk.gif)    | ![Traffic Trails Preset](docs/gallery/presets/animated/preset-traffic-trails.gif) |

## What it does

- Build filter chains in the browser and reorder them with drag and drop
- Process still images, video clips, a webcam or phone camera, or a live capture of a screen, window or tab
- Move filter settings with live audio or a MIDI controller
- Share looks through URL state or exported JSON, and keep projects in the browser or in one file
- Pick a minimal modern look, a palette such as Solarized or Dracula, or a retro skin: Windows 98, XP, Aero or Mac OS X Aqua
- Export processed output as images, GIFs, or video, many pictures at once, or as plates for printing
- Install it as an app that also opens without a network, and draw with a mouse, a pen or fingers
- Explore a large built-in library of filters, palettes, and curated presets

## Highlights

- **300+ registered filter entries** spanning dithering, color, stylize, distort, glitch, blur, temporal, simulation, and analysis workflows
- **Image-driven raymarching and tracing** with heightfield relief, silhouette extrusion, voxel terrain, refractive glass, relief reflections, volumetric light, SDF melting, 3D fractal portals, and a progressively accumulated path-traced diorama
- **Raymarched worlds and optical materials** including luminance caverns, gravitational lensing, thin-film color, subsurface scattering, cone-traced occlusion, spectral prisms, recursive portal halls, fossils, cloud sculpture, and a connected procedural maze
- **129 curated chain presets** for looks like VHS pause, cyberpunk, lo-fi webcam, CRT, print, anime, and glitch-art variants
- **Temporal pipeline** with previous-frame input/output buffers, EMA history, and frame index injection for motion- and persistence-based effects
- **Worker offload** for non-temporal chains so the UI stays responsive
- **Gamma-correct pipeline** with optional linear-light processing
- **Palette tooling** including built-in retro/art palettes plus adaptive and extracted palettes
- **Audio-reactive modulation** from a microphone, a tab, the open video, an audio file or a steady beat, with suggested mixes and a mixer that shows which sounds move each setting
- **MIDI control** in browsers with Web MIDI: link a knob or fader to any numeric setting
- **WASM + WebGL2 acceleration** for the heavier filters, with a shared `packages/ditherer-filters/src/gl/` pipeline (single context, pooled textures, JS-y sampling helpers) so new ports only need a shader + orchestration. Current consumers: rgbStripe (GL + WASM), Gaussian Blur (GL + WASM), Facet (WASM, 140× over JS via spatial-grid Voronoi), Bit Crush (WASM LUT), plus older WASM filters (Floyd-Steinberg, Ordered, Quantize, Levels, etc.). Each backend can be toggled from Menu → Settings; filters fall through cleanly on unsupported devices or when the palette isn't shader-portable
- **Rich export flows** for PNG, JPEG, WebP, GIF, animated PNG, frame sequences, WebM, and browser-dependent MP4 recording paths
- **Static gallery generation** from the live filter/preset registries

## Audio and MIDI

Sounds such as the level, bass, beat, or tempo phase can move any numeric filter setting, for one filter, the whole chain, or the slideshow. Open the mixer with the Mixer button in the bottom line. The Slideshow button beside it opens a window with a live preview of the looks to come.

<p>
  <img src="docs/screenshots/patch.png" alt="Audio mixer beside the image" width="564" style="max-width: 100%; height: auto;" />
</p>
<p>
  <img src="docs/screenshots/screensaver.png" alt="Slideshow settings beside a live preview" width="564" style="max-width: 100%; height: auto;" />
</p>

- Listen to the microphone, a shared tab or system audio, the open video, or an audio file. Steady beat needs no sound at all. Browsers ask before sharing tab or system audio, and not all of them can
- Press the link icon beside a setting and pick a sound, then set how strongly it moves the setting
- Press Filters to add, drag or remove filters without closing the mixer
- Switch to Graph to see the mix as lines, and drag from a sound to a setting to connect them
- Use the eye to switch a connection off without losing its strength
- Let Suggest a mix connect sounds for you, and repeat that whenever the chain changes
- Pick MIDI knob or fader from the same list, then move the knob to link it. Links are kept in the browser and need Web MIDI, which Safari does not have

## Examples

Representative animated previews from the generated gallery:

- [Video Feedback](docs/gallery/filters/animated/filter-video-feedback.gif)
- [Floyd-Steinberg](docs/gallery/filters/animated/filter-floyd-steinberg.gif)
- [Cyberpunk preset](docs/gallery/presets/animated/preset-cyberpunk.gif)
- [Traffic Trails preset](docs/gallery/presets/animated/preset-traffic-trails.gif)

## Gallery

- Browse the generated gallery in [docs/gallery/GALLERY.md](docs/gallery/GALLERY.md)
- Regenerate gallery previews with `npm run gallery`

## Filter library

The React-independent browser engine is prepared for distribution through
GitHub Packages as `@gyng/ditherer-filters`; source and authenticated install
instructions live in
[`packages/ditherer-filters`](packages/ditherer-filters/README.md).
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

## Development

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
- `npm run gallery` to regenerate `docs/gallery/GALLERY.md` and preview assets

## Build output and deployment

`npm run build` writes a static build to `build/`. The app uses `base: "./"` in Vite, so the output can be hosted from a subdirectory or copied to a static host without extra routing setup.

## Architecture and contributing

- [AGENTS.md](AGENTS.md) covers architecture, filter registration, the temporal pipeline, and contribution expectations
- [`packages/ditherer-filters/src/filters/index.ts`](packages/ditherer-filters/src/filters/index.ts) is the registry for filter metadata and worker-visible entries
- [`packages/ditherer-filters/src/runtime.ts`](packages/ditherer-filters/src/runtime.ts) owns reusable chain execution and temporal state
- [`src/context/FilterContext.tsx`](src/context/FilterContext.tsx) connects the library runtime to React, sharing, audio modulation, previews, and worker orchestration
- [docs/plan/](docs/plan/) contains numbered implementation plans
