# Ditherer

**Turn photos and videos into something else.** Dither them, paint over them, print them in two inks, fill them with snow, or make them move with music. It is free, runs in your browser and needs no account.

### [Open Ditherer →](https://gyng.github.io/ditherer/)

![One photo of a butterfly in eleven looks, among them blue noise dithering, Gameboy green, risograph, pen and wash, stained glass and snow](docs/screenshots/styles.jpg)

Your pictures are never uploaded. All the work happens on your own device.

## Try it in a minute

1. **Drop in a picture or video.** You can also paste one, use your camera, share your screen, or start with an empty canvas.
2. **Press Looks** and pick one of nearly 200 ready-made styles. Not sure? The dice pick for you.
3. **Make it your own.** Change the settings beside the picture, add more filters, or drag them into another order.
4. **Press Export** to save it, or **Share** to copy a link that opens your look.

![The looks window, where each look is shown on the open picture](docs/screenshots/looks.jpg)

## What you can make

### Pictures with a style of their own

Choose from more than 350 filters: dithering and halftones, old computer palettes, film, CRT and VHS, glitches, painting and printmaking, weather, light, glass and 3D.

- **Stack filters** and see what each one does by pinning its preview.
- **Branch the line** to run filters side by side, then blend the results. Below, ink lines are laid over a watercolor.
- **Filter only a part** by painting it with the filter brush, or by masking the lights, the darks or a color.
- **Copy and paste** filters and their settings between pictures, and save what you like as a look.

![A photo as watercolor with ink lines, and the two filters on branching lines beside it](docs/screenshots/editor.jpg)

### Drawings and pixel art

Paint with pencil, ink, watercolor, gouache, oil, chalk and more, on layers. Add text, stickers and glitter, mirror your strokes, or draw an animation frame by frame.

![A picture decorated with stickers and a glitter frame, with its layers beside it](docs/screenshots/draw.jpg)

### Videos, GIFs and prints

![Moving looks: skaters as neon trails, skaters followed by their echoes, a butterfly over flames, and a lake with rolling waves](docs/screenshots/motion.gif)

Some looks follow what moves in a video. Others bring a still photo to life.

- Change a filter's settings over the length of a video, and export only the part you mark.
- Save as PNG, JPEG, WebP, GIF, animated PNG, WebM or, in browsers that can, MP4. Every frame is kept, even if the filters are too slow to play live.
- Run the same filters on many pictures at once.
- Split a picture into one plate for each ink, for screen printing or risograph.

### Visuals that follow music

Connect sound to any setting. It can come from a microphone, a browser tab, a music file, the video itself or a steady beat, and MIDI knobs work too. For a party or a stage, run a full-screen slideshow of random looks in time with the music.

![The mixer, where sounds are connected to the settings of filters](docs/screenshots/mixer.jpg)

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
