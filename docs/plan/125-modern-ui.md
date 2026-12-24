# Modern UI

Replace the interface with one minimal layout. Modern is the default look, and
Windows 98, Windows XP, Windows Aero and Mac OS X Aqua are skins on the
same layout.

Chosen mockups: `docs/ui/screenshots/16-pilot-d.png` (shell) and
`docs/ui/screenshots/17-compose-2.png` (chain list).

## Design rules

- The image is the interface. At rest there is the image, one line of text and
  the chain list.
- Modern is monochrome. No gradients or decorative icons. Dropdowns and menus get
  a subtle shadow, and a slightly lighter panel in dark mode; nothing else does. The only borders are on
  surfaces that float over the image, and on text fields.
- Geist Sans does nearly everything. Geist Pixel is for the wordmark and every
  heading: the open filter, look names and dialog titles. Geist Serif was dropped.
- State is shown with type: struck through is off, pixel type is open.
- Secondary text meets WCAG AA. Touch targets are at least 44px on phones.

## Layout

- **Line** (bottom): wordmark, Slideshow, Mixer, file name, Menu, Export. Phones
  leave out the middle ones, which are in the Menu.
- **Transport**: a second line, only for video.
- **Column** (right): the chain. The open filter shows its settings in place and
  a More menu. Add is the last row. On phones the column sits under the image.
- **Menu**: one searchable list of every action, grouped under Looks, Source,
  View, Audio, Slideshow, Share and Settings.

## Cut

- Floating canvas windows, Lock and Reset positions. Window management takes
  space and attention from the image, and side by side covers seeing both.
- The Source, Compose, Preview and Export steps. Everything is on one screen.

Merged: the three routes to presets into Looks, Save As into Export, and the
status row into View.

## Architecture

- `src/ui/` is the component library: Radix behaviour, CSS Modules, and only
  `--ui-*` tokens for colour, type and shape.
- `src/styles/ui.css` defines the tokens for modern light and dark.
- `src/styles/skins.css` holds every other look. `<html>` carries
  `data-skin` (which set of rules) and `data-theme` (which palette). A skin
  replaces token values and restyles elements marked with `data-part`. It never
  changes layout or markup.
- `src/ui/skin.ts` lists the themes. `index.html` applies the stored one before
  first paint, and `test/ui/skin.test.ts` keeps the two in step.
- `App` keeps the state and logic and hands it to `Shell`.
- Users with a saved theme keep it. New users get modern, following the system
  light or dark setting.

## Component contract (`src/ui`)

Everything is exported from `src/ui/index.ts` (import as `@src/ui`). Props are
the contract; markup and CSS are private to each component.

```ts
Button: button props & { variant?: "text" | "outline" }        // default "text"
Dialog: { title; onClose; children; footer?; size?: "small" | "medium" | "large";
          initialFocusRef?; dismissible?: boolean }            // mounted = open
Menu: { trigger: ReactElement; children; align?; label: string }
MenuItem: { onSelect; children; disabled?; danger?; shortcut? }
MenuSeparator
Popover: { trigger: ReactElement; children; label: string; open?; onOpenChange?;
           align?; side? }
Tabs: { label; value; onChange; tabs: { value; label; content }[] }
Select: { label; value: string; onChange(value: string); disabled?;
          options: (Option | { label; options: Option[] })[] } // Option = {value,label}
Slider: { label; value; min; max; step?; onChange(value); disabled? }
Switch: { label; checked; onChange(checked); disabled? }
TextField: input props & { label: string }                     // label is aria-label
Field: { label; children; hint?; onReset?; stacked? }          // muted label, control right
```

`label` is always an accessible name. `Field` renders the visible label.

`src/ui/controls` exports `FilterControls`, driven by `optionTypes`.

## Palettes, settings and showcase

- `src/styles/themes.css` holds ten well-known palettes. They set colors on the modern look and nothing else. Arcade was removed: it was the
  only theme that was neither an OS nor a palette.
- Settings (Menu → Settings) has the theme picker, which draws each theme in its
  own colors, then the preferences. On wide screens it docks at the side, so a
  theme can be judged on the real image.
- The wordmark flickers through Geist Pixel's shapes on load and on hover, unless
  the system asks for reduced motion.
- The audio mixer lists settings, and under each one the sounds that move it. This
  replaced a two-column patch panel joined by draggable lines. Those took a drag
  or two precise presses to make, crossed each other in any real mix, and did not
  fit phones. Mockups: `docs/ui/screenshots/18-mixer-l.png`, option 1.
- The mixer covers the chain column, so its Filters button (`ChainPopover`) adds,
  moves, switches off and removes filters in place.
- The mixer's Graph view (`AudioGraph.tsx`) draws the same mix as lines. It shows
  only the sounds in use, each beside what it moves, and a line can also be made
  by picking both ends, which is how it works on touch and with the keyboard.
  Mockups: `docs/ui/screenshots/19-graph.png`, option 1. MIDI links stay in List.
- MIDI knobs and faders link to settings from the same list (`src/utils/midi.ts`,
  `useMidiLinks.ts`). A link names the filter, its place among equal filters and
  the setting, because step ids change with undo. Links stay in the browser and
  are not part of shared looks. Buttons, pads and endless encoders are ignored or
  unsupported for now.
- Audio analysis lives in `src/utils/audioAnalysis.ts`, apart from the browser
  objects in `audioVizBridge.ts`, so tests can play it synthesized sound. All of
  it runs on timestamps. The earlier detector assumed 23 ms between samples while
  browsers delivered 33, which put every tempo about a quarter low, and its beats
  fired on a fixed 260 ms gap instead of on the music.
- Tempo comes from how onsets repeat over the last ten seconds, between 60 and 180
  BPM, preferring what people would tap. So 75 BPM can read as 150, and 174 as 87.
- Normalize is 0 in silence. It was 1, which pushed settings to their limit.
- The slideshow window has a live preview beside a Settings and a Sound tab. The
  preview picks its own looks, so it shows the kind of thing to expect and not the
  exact order. "Same as BPM" is gone, because choosing beats and setting the tempo
  by hand does the same.
- While the slideshow runs, a button for its details shows when the pointer moves
  and hides again when idle.
- Random looks that come out blank are replaced after 300 ms, up to three times.
- Suggested mixes keep a setting inside its range at half volume, and skip seeds,
  quality, iteration counts and animation speed.
- Sound can also come from the open video, an audio file or a steady beat, for when
  a microphone or shared tab is not wanted.
- Live capture is a video source without an end. Its tracks stop when another file
  replaces it. The browser asks each time, by design.
- The image is drawn in a layout effect. As an ordinary effect it could run after
  the first filter pass, which left links with several filters blank.
- Motion is short and only on entry: menus grow from what opened them, new filters
  slide in, a filter turned off is struck through, and a new look dithers in over
  the last. Win98 and XP have none, and reduced motion turns it off.
- Options have an info icon, and choices that need it an explanation under the name.
- Filter timings are off until chosen in Menu, View.
- `/ui.html` on the dev server shows every `src/ui` component in any theme.

## Filter fixes and additions

Every option in the catalog was changed in turn to see whether the picture changed.
These did nothing, or did the wrong thing, and now work. Saved looks that use them
will render differently.

- **Octree**: "Reduce mode" has two real modes. Merging keeps rare colors, and
  popularity drops them.
- **Line art, FDoG**: measures across a line and then averages along it, so lines
  join up instead of breaking into specks.
- **Error diffusion**: "Random" rows are random. The old pattern is now called
  Thue-Morse, which is what "Bit Reverse" computed. Stripe (Horizontal) no longer
  offers row directions, which cannot affect it.
- **Glitch**: PNG never decoded, because it was written without its zlib wrapper,
  and browsers cannot write BMP or ICO at all. PNG and BMP now work and ICO is gone.
  Quality is used. New: where hits land, their size, dropped chunks, shifted rows,
  swapped channels, and damage that holds still.
- **Slit scan**: the live slice can be in the center or at either end.
- **CRT degauss**: a luma spike needs the picture to get brighter, not just change.
- **Fax**: the default palette no longer turns yellowed paper back to white.
- **Median Cut**: the GPU rounds like the CPU, so ties land on the same color.

New filters: Vectorscope, Vectorscope (Black Glass), a cockpit display of the
image's color, and Liquid Glass, which bends the image through a dock, a lens, tiles
or drops shaped by the image's own bright areas. Vector Display redraws
the image with beam strokes: it joins the outlines of a few shades into long lines
(`utils/contours.ts`), so corners and trails behave as on a real one.

## Physics

Things that follow the pointer have a little weight (`src/ui/spring.ts`). A dragged
filter leans with its speed and nudges its neighbours as it lands. A slider's thumb
stretches when moved fast and gives a little past the ends. A wire in the mixer's graph
hangs, snaps to a port, swings once connected, and reels in when dropped on nothing.
It is only for the eye: values and drop positions do not depend on it. Reduced motion
and skins with `--ui-quick: 0ms` have none of it.

## Second pass

- **Chain**: a line joins the filters like stops on a transit map, on the left. A stop
  is filled when its filter is on and larger when open. Clicking one opens or closes
  the filter, and dragging one moves it. A stop turns red when its filter is the one
  making the video slow (`Shell/useSlowStep.ts`).
- **Add** has a second half that adds a random filter. Beside it are Looks and a
  random chain. An empty chain offers eight featured looks.
- **Bottom line**: file, resolution, zoom out, zoom level, zoom in, fit and Quality on
  the left; Slideshow, Mixer, Share, Export and Menu on the right. The resolution goes
  first when space runs out, then the zoom.
- **Zoom** (`Shell/useZoom.ts`) changes only the view, never the result. The wheel
  zooms at the pointer, a touchpad pans and pinches, and a drag, Space and drag, or the
  middle button pans. Opening another file fits it again.
- **Quality** holds the input and output scale, both frame rates, and a resolution for
  each filter. A filter at 50% takes a smaller copy and its result is scaled back up
  (`utils/resolution.ts` in the package), so the picture keeps its size. Left on Auto,
  `utils/adaptiveResolution.ts` lowers the slowest filters until the video reaches the
  chosen frame rate, or its own if that is lower. A change of size or settings starts the
  measurement afresh, and a filter that got no faster is tried again later. Sizes set in pixels, such as a blur's radius, look larger at a lower
  resolution. Exports wait for full quality
  (`holdQuality`). Its dot has its space reserved, so nothing shifts when it shows.
- **Right-click menus** on filters, the picture and palette colors repeat actions that are
  in the interface already. Text fields and touch keep the browser's own.
- **Zoom** glides to its target, closely behind a pinch. Skins without motion jump.
- **Tooltips** are ours: put `data-tip` on an element, never `title`. Names and trash
  icons in the chain have none, because a tooltip there covers the next row.
- **Threshold maps** are drawn in their dropdown, not in a row of their own.
- **Previews in Looks and the slideshow run in a second worker** (`utils/renderPreview.ts`),
  so that compiling shaders does not freeze the page or hold up the picture.
- **A video opened by hand holds its first frame** until it has loaded, its result shows and
  the loading screen and dissolve are done (`utils/holdPlayback.ts`). Slideshow changes and
  live capture start at once.
- **Stops on the chain line** show what their filter took, beside them so that no row is
  covered.
- **A playing video is not drawn while a frame is being filtered**, since that frame would
  be replaced before its turn.
- **Filters** have pictures in `public/looks/filters.webp`, shown in the filter list and in
  Looks until the live ones are drawn. They come from the same `npm run looks`.
- **Premade looks** have pictures in `public/looks/atlas.webp`, drawn by `npm run looks`.
  Only chains that changed are drawn again.
- **Glitch**: names and headings change shape under the pointer (`ui/glitch.module.css`),
  through the variable axis of Geist Pixel. The loading screen hands its title over to
  the app's the same way.
- **View transitions** are used for a change of theme, side by side and removing a
  filter. Adding and moving keep their springs, which can be interrupted.
- **Animate** replaced Play / Stop, and shows only on filters that move by themselves.
- **Export** opens with a format, a live picture and Render. It keeps every frame at the
  rate of the source; the rest is under Advanced settings (`ui/Disclosure.tsx`).
  - `export/sourceFrames.ts` reads the file and decodes it in order, never by seeking a
    player. The demuxer cannot read `blob:` addresses, so it is given the file itself;
    passing the address was why the earlier WebCodecs export never worked. Colors follow
    the player, since the two guess differently for files that do not state theirs.
  - `export/renderVideoFrames.ts` waits for the filters on each frame, so how slow they are
    only changes how long it takes. A file that cannot be decoded is seeked, and the
    result says so.
  - Delays come from rounded times, not rounded lengths, so GIF and Animated PNG keep the
    length of the video. GIF has no frame shorter than 20 ms and says how many it left out.
  - `test/fixtures/numbered-frames.webm` shows the number of each frame as 8 blocks, which
    the browser test reads back from every format.
  - A frame held for long, as in a screen recording, is cut to the chosen range. Shorter
    ones are whole or left out. The last frame is held to the end of the video.
  - Removed: Offline as opposed to WebCodecs, Frame rate limit, Settle frames and Strict
    validation, which worked around seeking, and GIF palette, which the encoder ignored.
- **Titles** use `Heading`, which glitches in and again under the pointer.

## Later changes

- Each filter in the chain has an eye that turns it on or off, in place of the arrow that hid its
  settings. The dot on the line, and Hide settings in the menu, do that.
- **Show original**, beside the file name, shows the picture without the filters.
- The seek bar makes one even run to the end as a browser animation, so a slow chain does not make
  it step. It is put right only when it is off by more than 0.12 s. The video waits while the bar
  is held, and pausing moves nothing in the bar.
- The picture can be dragged at any size. A part of it stays in view, and Fit centers it.
- Removed as duplicates or too weak: Despeckle (its threshold is now in Median filter), FFT
  Log-Polar, Woodcut (Ukiyo-e), and the looks Phase Drift, Phase Painter, Spectral X-Ray, Aperture
  Grille Monitor, Turing Mitosis and Wallpaper (Hex). A saved chain leaves out a removed filter.
- Dragging and zooming are painted on the picture itself, and React follows now and then. What a
  video frame changes goes through `useFilter`; the filter column uses `useCalmFilter` and
  `useSteady`, so it is not drawn again for each frame.
- The Menu has a Processing group for scale and quality. What has a button of its own is found by
  search only. Share is a menu.
- A crash, or files that do not load, shows a message with Reload in place of an empty page.
- Project files, and pictures from other pages, can be dropped.
- The bottom line is `BarActions`, which takes the Menu's commands through `useSteadyTree`, so a
  playing video does not draw it again. The filter list opens with its first two categories, and
  makes the rest after that.
- Copying a video frame for the filters costs 2 to 4 ms and cannot be made much cheaper: without
  `willReadFrequently`, or with `VideoFrame.copyTo`, reading it back costs about as much.
- Progress is a bar of characters (`progressBar.css`). Its motion is `transform` and `translate`, which
  go on while the page is busy.
- A filter worker gets 30 seconds for its first answer, as it is also loading its code.
- The export window keeps its height for every format and tab: rows that come and go have a place
  of their own. Only Advanced settings, a large-export warning and phones under 320 px move it.
- One pair of marks (`utils/marks.ts`, held by `useVideoTransport`) is the export range of every
  format. It is set from the seek bar (`Shell/SeekBar`, also in the export window) with a right
  click, or with I and O. A new video clears it. A playing video repeats that part too
  (`App/useMarkedLoop`), and its ends can be dragged.
- A slider only drags with the main button, as a context menu swallows the release of the other.
- A docked dialog lies exactly over the filter column (`--ui-column`) and ends above the lines at the
  bottom (`Shell/useDockBottom`), so opening it moves nothing.
- Each filter has a strength and a mask by brightness or color (`utils/mix.ts` in the package, mixed
  after the filter runs, on the main thread and in the worker). They are in a closed section of its
  settings. A filter that keeps its last output still gets its own, not the mix.
- A number setting, and the strength, can have keyframes over a video (`utils/keyframes.ts`), started
  with Animate behind its label. `FilterContext` resolves them for the time of each frame, live and
  in exports, before sound is added. Still images and live capture ignore them.
