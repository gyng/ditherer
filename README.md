# Ditherer

**Turn photos and videos into something else.** Dither them, paint over them, print them in two inks, fill them with snow, or make them move with music. It is free, runs in your browser and needs no account.

### [Open Ditherer →](https://gyng.github.io/ditherer/)

[What’s new in Ditherer](CHANGELOG.md) · Release notes and changelog

![The app turns one photo into one look after another: dithered, risograph, watercolor with ink lines, Gameboy green, neon and stained glass, with the filters of each beside it](docs/screenshots/hero.gif)

Drop in a picture or video, pick a look, change what you like, and export it. Ditherer processes your pictures on your own device. Only approve code you trust. A Program filter can access your data and the network.

## What you can make

### Pictures with a style of their own

![One photo of a butterfly in eleven looks, among them blue noise dithering, Gameboy green, risograph, pen and wash, stained glass and snow](docs/screenshots/styles.jpg)

Choose from 266 ready-made looks and 404 filters, including dithering, old computer palettes, print, film, CRT and VHS, glitches, paint, weather, light and 3D. Stack them, blend them on branching lines, or paint one onto just a part of the picture.

![A photo as watercolor with ink lines, and the two filters on branching lines beside it](docs/screenshots/editor.jpg)

Open **File** in the Menu for media and projects, **Edit** for filter steps and drawing tools, and **Looks** for presets and saved chains. **Audio & Live** groups Mixer, Live and Slideshow. **Help** includes keyboard shortcuts and the changelog.

**Menu → Settings → General → Startup picture** lets you start with a local image, video or blank white 1080 × 1080 canvas. Choose **Use sample** to remove the saved file and restore the bundled video. This setting stays in the browser.

Missing a palette or filter from an older version? In **Menu → Settings**, turn on **Show archived palettes** or **Show archived filters**. Both are off by default. Shared links and projects can still use archived entries.

Search settings inside a filter, or use the arrows on a closed step to replace it. Switching between compatible dithers keeps your palette. Type input and output scales above the chain.

By default, the preview updates as soon as each result is ready. For a dithered transition when changing filters or looks, turn on **Menu → Settings → General → Fade between filters**. Adjusting a filter setting skips the fade. File opening and Live transitions are separate.

Desktop opens in **Compact** with separate scrolling for the chain and settings. Narrow screens open with settings inline. Use the layout icon beside **Output** to switch. Your browser remembers your choice. In Compact, the picture icon toggles filter thumbnails. Use **Pin** to keep controls from one filter handy while editing another. Click the pinned filter’s name to jump back. **Menu → View** and **Settings → Filter list** share controls for layout, previews, step numbers, visibility buttons and timings.

Use **Alt+A** to add, **Alt+R** to replace, **Alt+Shift+D** to duplicate and **Alt+Shift+R** to reset the active filter. Use **Alt+S** to search settings, **Alt+B** to add a branch and **Alt+P** to toggle previews. **Alt+C** copies the active filter, **Alt+Shift+C** copies the chain and **Alt+V** pastes after the active filter. On a Mac, use Option for Alt. Remap these in **Keyboard shortcuts**.

**Menu → Looks → Explore filters** shows your chain and eight variations on the same frame. Choose a card and **Vary selection** to keep exploring. Open **Variation settings** to choose a seed, vary palettes or lock individual controls. Switch **Mode** to sweep a single setting or capture A/B snapshots. Snapshots last until reload. In a named project, **Save to project** keeps the selected configuration even if you close without applying.

For a shader, search **Custom shader** with Cmd+K or Ctrl+K. **Copy AI prompt** copies the GLSL rules and an example. Add a description of the effect you want, paste the returned source into the editor and choose **Run code**. The editor checks the shader before applying it.

### Drawings and pixel art

![A boat at sunset is painted stroke by stroke, and then shown in Gameboy green, as a risograph and as stained glass](docs/screenshots/painting.gif)

Pencil, ink, watercolor, gouache, oil, chalk and more. Filters work on what you paint, too. Mirror your strokes, or draw an animation frame by frame.

![A photo with layers: text and paint blended into it, an area with a filter of its own, and stickers above the filters](docs/screenshots/layers.jpg)

Layers hold paint, text, pictures and stickers. Blend them, keep some above the filters, or cover everything in glitter.

![A picture decorated with stickers and a glitter frame, with its layers beside it](docs/screenshots/draw.jpg)

For a brighter fade, enable **Linear light** in **Strength and mask** or a branch’s **Join**. A half-strength mix of black and white gives a grey near 188 instead of 128. The switch is independent of **Processing → Gamma-correct**, which controls supported filters.

**Brightness/Contrast → High precision** is on when you pick a new adjustment. It keeps fractional values through compatible steps including Brightness/Contrast, Grayscale, RGB Invert, Levels, Curves, Sepia and Posterize. Switch it off to round at every step as in older links. Use **Deband** to smooth gradients that already have visible bands.

For video, try **Palette Optimizer → Image colors → Stability** to hold similar colors across frames. **Palette inspector → Tonal range** counts pixels at the limits of the RGB channels and plots luma for visible pixels.

**Glitch** starts with localized BMP shifts on video. Choose **New damage → Cumulative** to layer recent hits on the moving picture. **Rate** controls how often a pattern arrives. **Patterns kept** sets how many overlap. At four per second, keeping four gives one second of damage. Switch to **At a set rate** to replace each pattern as the next arrives.

**Settings → Performance → WebGPU acceleration** is on by default. The app checks speed and image quality on your device before switching most effects, including compatible branches, strength masks and custom palettes. Unsupported options and transparent images use the existing renderer. This setting applies to the next render and stays in this browser. Turn on **Menu → View → Show filter timings** or open **Quality → Frame profile** and hover a timing to see which renderer ran and why.

All 25 dithers can use WebGPU at their default settings in video playback. Parallel error diffusion can move individual dots while keeping the palette and local tone. This also works with both Wplace palettes in Floyd-Steinberg when the RGB match and the picture pass the color checks. Stills and frame-by-frame exports retain their scan order. Saving or copying the playing frame and recording in real time capture the dots on screen. Disable WebGPU for the original order during playback too. See [WebGPU coverage and benchmarks](docs/plan/167-webgpu-coverage.md).

**Filter previews** start off. Hover over a filter for a quick look or choose **Preview → Pin preview** from its menu. **View → Pin all previews** (Alt+P) toggles the whole list. During playback the worker returns only the previews you request. Stills keep a full-size cache so editing a later filter can skip earlier work.

For video, **Stable Dither → Optical flow** refines block tracking. Try a small **Temporal noise** value with Blue noise to vary the pattern across frames. **Gradient coverage** in palette extraction samples across tonal gaps. **Crop or resize → Scale everything → Preserve thin lines** boosts fine detail when shrinking a drawing.

**Export → Image → PNG** can also write 16-bit sRGB or Rec. 2020 PQ. PQ maps white to 203 nits. The preview stays SDR. Neither format recovers highlights or precision lost earlier in the chain.

Hold **Q** over a filter or select it first to compare its input and output. Open **Quality → Frame profile** for timings. **Fast previews** shares the video Auto setting and reduces slow filters while you drag a slider on a still. Releasing it restores full quality.

Use **Curves → Channel → Match reference image** to match the input’s color distribution to another picture. The saved settings contain three curves. The reference file stays local.

Try **OKLab diffusion** with a fixed palette or up to eight levels per channel. For video, **Hold still areas** reduces flicker while allowing gradual fades. In **Palette inspector**, choose **Check against** to preview a palette and **Save palette PNG** to restrict visible pixels to its colors. **Soft proof** estimates ink spread on paper and only affects the preview.

For a Display P3 photo, try **Processing → Map wide gamut to sRGB** immediately after opening the original. It reduces saturation where necessary to preserve brightness, using float16 readback where available. Undo restores the previous source. This is a conversion for still images. **Preserve hue in sRGB** reduces chroma at constant OKLab hue and lightness. **Export → Image → PNG → Color profile** offers embedded sRGB and Display P3 ICC profiles. For native Display P3, export a still at its original size with no layers and only compatible color steps. Check the export label. When a chain needs the sRGB result, converting to P3 cannot restore clipped colors. Shared filter links include mixing choices and omit source pixels.

In a palette picker, open **Extract**. Choose **Distinct colors** to keep small accents, **Image order** to read a swatch sheet left to right and top to bottom, **Top N by frequency** for common colors, or **LAB Median cut (average)** for smoother photo tones. Choose 1–256 swatches. Fully transparent pixels are skipped. Agents can use `exportImage` with `extractPalette: "DISTINCT"` and `colorCount` to read input swatches without changing the chain.

To limit materials, try **Palette Optimizer** after dithering. Choose image colors, Wplace Free, Wplace Economy or a list of hex codes. For example, enter `ff0000=3 0066ff=2` in **Costs** to favor cheaper inks. A budget of 60 keeps at most 60% of the visible pixels off the background unless locked colors require more. Leave **Minimum** at 1 to preserve deliberate dots. **Menu → Processing → Palette inspector** counts visible pixels and flags colors outside a target palette.

For cross-stitch, beads or mosaic tiles, use **Menu → Share → Counted pattern**. Choose the longest side and color limit. Open the downloaded HTML file to print the symbol key, material counts and numbered sheets. The key uses RGB hex colors. Match them to your own materials.

### Videos, GIFs and prints

![Moving looks: skaters as neon trails, skaters followed by their echoes, a butterfly over flames, and a lake with rolling waves](docs/screenshots/motion.gif)

- Change settings over the length of a video, and export only the part you mark.
- Save as PNG, JPEG, WebP, GIF, animated PNG, WebM or, in browsers that can, MP4. Every frame is kept, even if the filters are too slow to play live.
- Run the same filters on many pictures at once, or split one into a plate for each ink.

For a video file, open **Export → Video → Advanced settings → Loop seam**. Blend the last 10% or 25% of a clip or marked range into its opening frame. The audio stays unchanged. GIF, animated PNG and image sequence also offer **Ping-pong** for short clips. The reverse pass skips repeated endpoints.

### Live visuals, with or without music

![A photo bulges and its colors split on every beat, with its sound mappings beside it](docs/screenshots/beat.gif)

Open **Mixer** beside the filter chain to connect bass or another signal to a setting. For a single filter, choose **Audio mixer** from its menu. Use a microphone, a browser tab, a music file or the video’s sound. Choose a steady beat or move settings with MIDI knobs. To tap a tempo, open **Live → Sound → Clock**. None of this starts a show.

Open **Projects** on the bottom bar (folder icon on phones, Shift+O on a keyboard). Name the project, then use **Project library** to add the current filters, a saved look, palette, brush or self-contained Live set file. Choose **Use** to apply an item to another picture. For a set, download it and open it in **Live → Media**.

Click a filter row to edit its settings. To replace it, click the active name with the down arrow. On a fresh start, **Floyd-Steinberg** opens **All** filters. Edited or restored chains open the current filter’s category. Press backslash to hide or restore the side panel. Alt+Shift+1 through 5 selects Filters, Layers, History, Mixer or Live.

**Copy link to filters** shares the chain, branches, Mixer mappings, normalization, suggestion settings and beat swaps. Choose your own sound source after opening the link. **Save project to a file** includes the picture and layers. Use **Live → Media → Save set** for pads, media, setlist, meter, manual tempo and built-in transitions. Large media may need the original local files.

For a show, open **Live** and press **Start show**. **Sound → Open Mixer** edits the playing mix for that show only. Assign looks and clips to pads in **Media**, then switch to **Play** to launch them, mix two decks or run a setlist. Write your own shader for a filter or transition. In **Setup**, open a clean projector window, line up flat surfaces by hand or with a camera, and connect MIDI gear.

To rehearse a mix, assign a look in **Media**, then choose **Play → Cue pad → Cue to B**. Check the B preview. **Auto to B** starts on the next beat, **Cut to B** switches immediately, and the crossfader lets you blend by hand. **Launch** sets the timing for pad presses. Private cues load immediately. A and B on a pad show matching deck content, and Q means queued. Use **Cancel auto** before the next beat to keep the current deck playing.

In a browser with WebMCP, an external agent can rehearse and queue a set. **Take over** stops the agent’s control of the show. Turn off WebMCP in **Setup** or **Settings** to disable the tools.

![A full-screen slideshow in which one random look dissolves into the next](docs/screenshots/slideshow.gif)

For a party or a stage, run a full-screen slideshow of random looks in time with the music.

In **Mixer**, connect **Macro 1** to several settings, then open **Macros** and move one slider. Set a negative weight to move a setting in the opposite direction. The mappings travel with the mix. Slider positions are temporary. During a show, **Live → Sound → Macros** controls the show copy. **Release macros** returns control to the underlying signals.

## Make yourself at home

- **Themes:** light, dark and grey, palettes such as Solarized and Dracula, or Windows 98, XP, Aero and Mac OS X Aqua.
- **Keyboard:** press **Cmd+K** on Mac or **Ctrl+K** elsewhere to open the command bar. Search commands and filters, move with the arrow keys and press Enter to run. Press Escape to close or `/` to open the grouped Menu. You can change the shortcuts in Settings.
- **Phone and tablet:** it works by touch, and with a pen.
- **As an app:** install it from your browser. After the first visit it also opens without a network.

![Ditherer in its Windows 98 theme](docs/screenshots/windows-98.jpg)

## Questions

**Which browser should I use?**
Any current one. Chrome and Edge on a computer support the most: they can open and save files in place. Safari has no MIDI.

**Where is my work kept?**
In your browser, saved as you go. Clearing the browser's data deletes it, so save a project to a file to keep it safe or to move it to another device. Of videos over 400 MB, a project keeps only one frame.

**Why is my video slow?**
Some filters need a strong graphics card. Point at **Quality** to see which are slow. On Auto, it lowers the resolution while a video plays. Exports are always in full quality.

**Can I go back?**
Yes. Press Ctrl+Z, or ⌘Z on a Mac, or pick any earlier step in History.

**Something is broken or missing.**
Please [open an issue](https://github.com/gyng/ditherer/issues).

## For developers

Ditherer is open source under the [MIT license](LICENSE).

- [Development](docs/development.md): run, test and build the app
- [Filter library](packages/ditherer-filters/README.md): use the filters in your own app
- [AGENTS.md](AGENTS.md): how the code is organized, and how to add a filter

### Agent tools for creative work

Use `linearLight: true` on a filter or branch in `setChain` or `updateFilter`. The `mapGamut` tool changes a still’s source only when needed and reports the affected pixel count.

Call `ditherer.describeFilter` with `name: "Custom shader"` for examples and uniforms. Include `shaderDraft` for a static source check and knob labels. Use preview to compile and render in a worker. Only JavaScript in Program requires manual approval. Custom shaders can read `u_macro1` through `u_macro4`.

For color usage, pass `inspectPalette: true` to `ditherer.exportImage`. Pass `pattern: "Stitches"`, `"Beads"` or `"Tiles"` for a chart key. Use `returnDataUrl` for the printable file or `download` to save it.
