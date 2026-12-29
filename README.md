# Ditherer

**Turn photos and videos into something else.** Dither them, paint over them, print them in two inks, fill them with snow, or make them move with music. It is free, runs in your browser and needs no account.

### [Open Ditherer →](https://gyng.github.io/ditherer/)

[What’s new in Ditherer](CHANGELOG.md) · Release notes and changelog

![The app turns one photo into one look after another: dithered, risograph, watercolor with ink lines, Gameboy green, neon and stained glass, with the filters of each beside it](docs/screenshots/hero.gif)

Drop in a picture or video, pick a look, change what you like, and export it. Ditherer processes your pictures on your own device. Only approve code you trust. A Program filter can access your data and the network.

## What you can make

### Pictures with a style of their own

![One photo of a butterfly in eleven looks, among them blue noise dithering, Gameboy green, risograph, pen and wash, stained glass and snow](docs/screenshots/styles.jpg)

Choose from 194 ready-made looks and 384 filters, including dithering, old computer palettes, print, film, CRT and VHS, glitches, paint, weather, light and 3D. Stack them, blend them on branching lines, or paint one onto just a part of the picture.

![A photo as watercolor with ink lines, and the two filters on branching lines beside it](docs/screenshots/editor.jpg)

Open **File** in the Menu for media and projects, **Edit** for filter steps and drawing tools, and **Looks** for presets and saved chains. **Audio & Live** groups Mixer, Live and Slideshow. **Help** includes keyboard shortcuts and the changelog.

**Menu → Settings → General → Startup picture** lets you start with a local image, video or blank white 1080 × 1080 canvas. Choose **Use sample** to remove the saved file and restore the bundled video. This setting stays in the browser.

Missing a palette or filter from an older version? In **Menu → Settings**, turn on **Show archived palettes** or **Show archived filters**. Both are off by default. Shared links and projects can still use archived entries.

Search settings inside a filter, or use the arrows on a closed step to replace it. Switching between compatible dithers keeps your palette. Type input and output scales above the chain.

For instant changes when adding or switching filters, turn off **Menu → Settings → General → Fade between filters**. File opening and Live transitions keep their own behavior.

Desktop opens in **Compact** with separate scrolling for the chain and settings. Narrow screens open with settings inline. Use the layout icon beside **Output** to switch. Your browser remembers your choice. In Compact, the picture icon toggles filter thumbnails. Use **Pin** to keep controls from one filter handy while editing another. Click the pinned filter’s name to jump back. **Menu → View** and **Settings → Filter list** share controls for layout, previews, step numbers, visibility buttons and timings.

Use **Alt+A** to add, **Alt+R** to replace, **Alt+Shift+D** to duplicate and **Alt+Shift+R** to reset the active filter. Use **Alt+S** to search settings, **Alt+B** to add a branch and **Alt+P** to toggle previews. **Alt+C** copies the active filter, **Alt+Shift+C** copies the chain and **Alt+V** pastes after the active filter. On a Mac, use Option for Alt. Remap these in **Keyboard shortcuts**.

### Drawings and pixel art

![A boat at sunset is painted stroke by stroke, and then shown in Gameboy green, as a risograph and as stained glass](docs/screenshots/painting.gif)

Pencil, ink, watercolor, gouache, oil, chalk and more. Filters work on what you paint, too. Mirror your strokes, or draw an animation frame by frame.

![A photo with layers: text and paint blended into it, an area with a filter of its own, and stickers above the filters](docs/screenshots/layers.jpg)

Layers hold paint, text, pictures and stickers. Blend them, keep some above the filters, or cover everything in glitter.

![A picture decorated with stickers and a glitter frame, with its layers beside it](docs/screenshots/draw.jpg)

### Videos, GIFs and prints

![Moving looks: skaters as neon trails, skaters followed by their echoes, a butterfly over flames, and a lake with rolling waves](docs/screenshots/motion.gif)

- Change settings over the length of a video, and export only the part you mark.
- Save as PNG, JPEG, WebP, GIF, animated PNG, WebM or, in browsers that can, MP4. Every frame is kept, even if the filters are too slow to play live.
- Run the same filters on many pictures at once, or split one into a plate for each ink.

### Live visuals, with or without music

![A photo bulges and its colors split on every beat, with its sound mappings beside it](docs/screenshots/beat.gif)

Open **Mixer** beside the filter chain to connect bass or another signal to a setting. For a single filter, choose **Audio mixer** from its menu. Use a microphone, a browser tab, a music file or the video’s sound. Choose a steady beat or move settings with MIDI knobs. To tap a tempo, open **Live → Sound → Clock**. None of this starts a show.

Open **Projects** on the bottom bar (folder icon on phones, Shift+O on a keyboard). Name the project, then use **Project library** to add the current filters, a saved look, palette, brush or self-contained Live set file. Choose **Use** to apply an item to another picture. For a set, download it and open it in **Live → Media**.

In **Compact**, click a filter name to replace it, or its dot or thumbnail to edit settings. Press backslash to hide or restore the side panel. Alt+Shift+1 through 5 selects Filters, Layers, History, Mixer or Live.

**Copy link to filters** shares the chain, branches, Mixer mappings, normalization, suggestion settings and beat swaps. Choose your own sound source after opening the link. **Save project to a file** includes the picture and layers. Use **Live → Media → Save set** for pads, media, setlist, meter, manual tempo and built-in transitions. Large media may need the original local files.

For a show, open **Live** and press **Start show**. **Sound → Open Mixer** edits the playing mix for that show only. Assign looks and clips to pads in **Media**, then switch to **Play** to launch them, mix two decks or run a setlist. Write your own shader for a filter or transition. In **Setup**, open a clean projector window, line up flat surfaces by hand or with a camera, and connect MIDI gear.

To rehearse a mix, assign a look in **Media**, then choose **Play → Cue pad → Cue to B**. Check the B preview. **Auto to B** starts on the next beat, **Cut to B** switches immediately, and the crossfader lets you blend by hand. **Launch** sets the timing for pad presses. Private cues load immediately. A and B on a pad show matching deck content, and Q means queued. Use **Cancel auto** before the next beat to keep the current deck playing.

In a browser with WebMCP, an external agent can rehearse and queue a set. **Take over** stops the agent’s control of the show. Turn off WebMCP in **Setup** or **Settings** to disable the tools.

![A full-screen slideshow in which one random look dissolves into the next](docs/screenshots/slideshow.gif)

For a party or a stage, run a full-screen slideshow of random looks in time with the music.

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
