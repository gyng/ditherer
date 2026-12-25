# Ditherer

Filter, paint and animate photos and videos, right in your browser. Free, with nothing to install and no account.

It began as a dithering tool, and that is still in the name. Now it has more than 300 filters, brushes and layers, frame-by-frame animation, projects, and visuals that move with music.

**[Open Ditherer](https://gyng.github.io/ditherer/)**

![Ditherer with a dithered photo of a butterfly, and its filters beside it](docs/screenshots/editor.jpg)

Your pictures stay on your device: everything runs in the browser, and nothing is uploaded.

## Getting started

1. Open the site and drop in a picture or video. You can also paste one, use your camera, share your screen or start with an empty canvas.
2. Press **Looks** to pick from 178 ready-made styles, or **Add** to choose from more than 300 filters. The dice pick for you.
3. Change the settings beside the picture. Filters run from top to bottom, and you can drag them into another order.
4. Press **Export** to save the result, or **Share** to copy a link to your look.

![The looks browser, with previews of the open picture](docs/screenshots/looks.jpg)

|                                                                            |                                                                                        |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| ![Video feedback](docs/gallery/filters/animated/filter-video-feedback.gif) | ![Floyd-Steinberg dithering](docs/gallery/filters/animated/filter-floyd-steinberg.gif) |
| ![The Cyberpunk look](docs/gallery/presets/animated/preset-cyberpunk.gif)  | ![The Traffic Trails look](docs/gallery/presets/animated/preset-traffic-trails.gif)    |

The [gallery](docs/gallery/GALLERY.md) has many more examples.

## What you can do

**Filters**

- Dithering, halftones, limited palettes, CRT and VHS, glitches, print and paint styles, distortion, 3D scenes and effects that react to motion
- Use the palettes of old computers and consoles, take one from a picture, or make your own
- Set how strongly each filter applies, limit it to part of the picture, or change its settings over the length of a video

**Drawing**

- Paint with pencil, ink, watercolor, gouache, oil, chalk and more. Add text, pictures, stickers and glitter on layers
- Use the filter brush to give one part of the picture filters of its own
- Draw pixel art, repeat strokes with symmetry, or animate frame by frame

![Drawing on a picture, with its layers beside it](docs/screenshots/draw.jpg)

**Projects and export**

- Keep several pictures in one project, each with its own filters and drawing. Projects save as you go, in your browser or in a file
- Save PNG, JPEG, WebP, GIF, animated PNG, WebM and, where the browser can, MP4. Every frame of a video is kept, even if the filters are too slow to play live
- Run the same filters on many pictures at once, or split a picture into plates for screen or riso printing

**Music and live visuals**

- Let sound move the settings: from a microphone, a tab, the video itself, a music file or a steady beat
- Turn the knobs of a MIDI controller
- Run a slideshow of random looks in time with the music, full screen

![The mixer, where sounds are connected to settings](docs/screenshots/mixer.jpg)

**Make it yours**

- Light, dark and grey themes, palettes such as Solarized and Dracula, or a trip back to Windows 98, XP, Aero and Mac OS X Aqua
- Shortcuts for nearly everything, which you can change in Settings
- Install it as an app from your browser. After the first visit it also opens without a network

![Ditherer in its Windows 98 theme](docs/screenshots/windows-98.jpg)

## Good to know

- **Browsers:** it is made for current browsers, and Chrome and Edge support the most. MIDI does not work in Safari, and opening and saving files in place needs Chrome or Edge on a computer.
- **Where work is kept:** projects are stored in your browser, and clearing its data deletes them. Videos over 400 MB are too large for that, so only one frame is kept. Save a project to a file to keep it safe or move it to another device.
- **Slow filters:** some need a strong graphics card. On Auto, **Quality** lowers the resolution while a video plays. Exports always use full quality.
- **Undo:** press Ctrl+Z, or ⌘Z on a Mac. History lists each step, so you can go back to any of them.

Something broken, or missing? [Open an issue](https://github.com/gyng/ditherer/issues).

## For developers

- [Development](docs/development.md): how to run, test and build the app
- [Filter library](packages/ditherer-filters/README.md): use the filters in your own app
- [AGENTS.md](AGENTS.md): how the code is organized, and how to add a filter
