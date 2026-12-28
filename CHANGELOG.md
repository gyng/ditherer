# What’s new in Ditherer

[Open Ditherer](https://gyng.github.io/ditherer/) · [Filter library changelog](packages/ditherer-filters/CHANGELOG.md)

## 2026-12-28 · Wplace palettes

Making pixel art for Wplace? Open the palette picker in a dithering filter and search for **Wplace**. Under **Pixel Art**, choose **WPLACE_SIMPLE** for the 31 free colors or **WPLACE_COMPLETE** to include unlockable colors. Thanks to [Conobi for both palettes](https://gist.github.com/Conobi/7ecc872804ff13a7c8e4067e3fdd8770/).

## 2026-12-27 · A new editor, drawing tools and live shows

You can now keep the picture in view while you build a filter chain, paint an effect onto just part of it, or turn the same chain into a live show.

### Find your way around the new editor

- **Open a picture** by dropping it onto the editor or clicking the file name at the bottom. **Export** is on the same bar.
- **Edit a filter** by clicking its name on the right. Drag it to reorder the chain, or click the line between two filters to insert another.
- **Find a command** by pressing `/` and typing its name. Try **Browse looks** to preview presets on your picture or **Save as a look** to reuse your chain.

![A watercolor and ink effect built on two branches beside the picture](docs/screenshots/editor.jpg)

### Combine filters and paint by hand

Try putting watercolor on one branch and ink lines on another. Blend them where the branches meet, then adjust the strength of the ink without changing the wash.

For a smaller change, use the filter brush to paint an effect over a patch of sky or a single face. **Paint and text** also lets you draw on layers, keep lettering above the filters and animate a drawing frame by frame.

### Keep a project or share a look

**Copy link to filters** shares the chain. To keep the picture and its layers too, choose **Save project to a file**. Open the resulting `.ditherer` file to carry on editing.

- **Export many pictures** applies your chain to a batch in one go.
- **Print separations** gives you a plate for each ink.
- For video, add keyframes to change a setting over time and mark the section you want to export.

### Make a still picture move to music

Open **Live → Sound**, choose an audio source and connect the bass to a filter setting. You can try this while editing, before you start a show.

![A still photo pulses and splits into colors on the beat](docs/screenshots/beat.gif)

For an audience, choose **Start show**. Put looks and clips on pads in **Media**, switch between them or mix two decks in **Play**, and open a separate projector window in **Setup**. The controls stay on your screen.

### Before opening a shared project

Ditherer now asks you to review code in **Program** and **Custom shader** filters before it runs. Only approve code you trust. A Program filter can access your data and the network.

### Fixes

- Autosave now keeps changes made only in the audio mixer.
- Saving stops if another app has changed the project file since you opened it.
- If you open two sources in quick succession, the last one you chose stays open even if the first takes longer to load.
