# Ditherer

**Turn photos and videos into something else.** Dither them, paint over them, print them in two inks, fill them with snow, or make them move with music. It is free, runs in your browser and needs no account.

### [Open Ditherer →](https://gyng.github.io/ditherer/)

![The app turns one photo into one look after another: dithered, risograph, watercolor with ink lines, Gameboy green, neon and stained glass, with the filters of each beside it](docs/screenshots/hero.gif)

Drop in a picture or video, pick a look, change what you like, and export it. Nothing is uploaded: all the work happens on your own device.

## What you can make

### Pictures with a style of their own

![One photo of a butterfly in eleven looks, among them blue noise dithering, Gameboy green, risograph, pen and wash, stained glass and snow](docs/screenshots/styles.jpg)

Nearly 200 ready-made looks and more than 350 filters: dithering, old computer palettes, print, film, CRT and VHS, glitches, paint, weather, light and 3D. Stack them, blend them on branching lines, or paint one onto just a part of the picture.

![A photo as watercolor with ink lines, and the two filters on branching lines beside it](docs/screenshots/editor.jpg)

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

### Visuals that follow music

![A photo bulges and its colors split on every beat, with the mixer beside it](docs/screenshots/beat.gif)

Connect any setting to a microphone, a browser tab, a music file, the video's own sound, a steady beat or MIDI knobs.

![A full-screen slideshow in which one random look dissolves into the next](docs/screenshots/slideshow.gif)

For a party or a stage, run a full-screen slideshow of random looks in time with the music.

## Make yourself at home

- **Themes:** light, dark and grey, palettes such as Solarized and Dracula, or Windows 98, XP, Aero and Mac OS X Aqua.
- **Keyboard:** press `/` to search everything the app can do. You can change the shortcuts in Settings.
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
