# What’s new in Ditherer

[Open Ditherer](https://gyng.github.io/ditherer/) · [Detailed changelog](#detailed-changelog) · [Filter library changelog](packages/ditherer-filters/CHANGELOG.md)

## 2026-12-29 · Project libraries, faster editing and Live cues

Open **Projects** on the bottom bar to keep filter configurations, looks, palettes, brushes and Live sets with your pictures. Only items you add to the library travel with the project.

Press **Cmd+K** or **Ctrl+K** to find a command or filter. In **Compact**, click a filter name to replace it or its thumbnail to edit it.

In **Live → Play**, cue the waiting deck immediately while launches stay on the beat. An accent outline shows which decks are on air.

In **Menu → Settings → Startup picture**, choose a local image, video or blank canvas. **Use sample** restores the original video. Your choice stays in this browser.

**Copy link to filters** now carries beat swaps and mix suggestions. You can also bring back [archived palettes and filters](#2026-12-29) without changing your usual picker.

## 2026-12-28 · Faster filter editing, Mixer and Wplace palettes

**Compact** now opens by default on desktop. Narrow screens keep settings inline. The layout icon beside **Output** switches between the two, and your saved choice takes precedence. **Pin** keeps controls from other steps within reach.

**Mixer** is back beside **Live**. Pick a sound source, connect sounds to settings or swap chains on the beat without starting a show. **Live → Sound** keeps the clock and links to Mixer. During a show, mapping changes apply only to the playing copy.

Making pixel art for Wplace? Open the palette picker in a dithering filter and search for **Wplace**. Under **Pixel Art**, choose **WPLACE_SIMPLE** for the 31 free colors or **WPLACE_COMPLETE** to include unlockable colors. Thanks to [Conobi for both palettes](https://gist.github.com/Conobi/7ecc872804ff13a7c8e4067e3fdd8770/).

## 2026-12-27 · A new editor, drawing tools and live shows

You can now keep the picture in view while you build a filter chain, paint an effect onto just part of it, or turn the same chain into a live show.

The picker now has **384 filters**. Try **Steady Handheld** for dots that follow a moving subject, **Pen and Wash** for watercolor under ink lines, or **Instant Replay** for a small, delayed copy of your video in the corner.

[All 77 new filters](#new-filters) · [Looks and palettes](#looks-and-palettes) · [GIF and video export](#gif-video-and-animation-export) · [Fixes](#bug-fixes) · [Removals and replacements](#removals-and-replacements)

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

### Export a smoother loop

A slow filter can make playback skip. For video files, leave **Match source frame rate** on in Export and Ditherer will work through every frame in order, even if rendering takes longer than the clip. Watch the preview as it renders.

For pixel art, GIF now keeps changes as small as a single blinking pixel. Choose animated PNG for full color and smooth transparency.

### Make a still picture move to music

Open **Mixer**, choose an audio source and connect the bass to a filter setting. You can try this while editing, before you start a show.

![A still photo pulses and splits into colors on the beat](docs/screenshots/beat.gif)

For an audience, choose **Start show**. Put looks and clips on pads in **Media**, switch between them or mix two decks in **Play**, and open a separate projector window in **Setup**. The controls stay on your screen.

### Before opening a shared project

Ditherer now asks you to review code in **Program** and **Custom shader** filters before it runs. Only approve code you trust. A Program filter can access your data and the network.

## Detailed changelog

### 2026-12-29

- In **Live → Play**, **Cue pad** now prepares the waiting deck immediately, even with **Launch** set to Next bar. An accent outline marks each deck on air. A private cue is blocked during a mix, while a mix is queued or when that deck feeds a projector surface. **Cancel auto** disarms a pending automatic mix. Pads show matching decks (A/B) and queued launches (Q).
- In **Live**, open the ⓘ beside **Add media** for storage limits or **Set files** for portability details. Help for transitions, signals and MIDI is beside the relevant controls.
- **Live → Media** groups clip timing and transition settings above **Assign pad**. Expand either to edit it. **Preload** shows the number of media slots in use, including playing clips. The preview shows the current output mode during Blackout, Freeze and Safe look.
- In **Live → Play**, use **Assign pads** to start an empty set. **Media** shows what’s already on the selected pad. **Cue pad** starts on the first assigned slot and keeps your choice if you clear it while other pads remain.
- **Live** now shows **Preview** until the audience window opens. Find output controls at the top of **Setup**, and pad assignments and set files in separate sections of **Media**. Active safety buttons stand out across tabs.
- The right side of the bottom bar keeps **Export**, **Menu** and **Apply** when needed. Find sharing options in **Menu → Share** and **Slideshow** in **Menu → Audio & Live** or press **Shift+P**.
- In **Menu**, **File** replaces Source and includes project saves. **Edit** groups filter steps and drawing tools. **Audio & Live** brings Mixer, Live and Slideshow together. Find the changelog and shortcuts in **Help**. **Settings → Filter list** shares the same controls as **View**, including Compact and previews.
- **Cmd+K** on Mac or **Ctrl+K** elsewhere opens the command bar. Search for a filter or action and press Enter to run it. Find it under **Menu → View → Command bar** or change its key in **Keyboard shortcuts**. The Menu button and `/` still open the grouped Menu.
- **Menu → Settings** opens with the app controls above Themes. Turn off **Fade between filters** to see each result as soon as it’s ready. The browser remembers this choice. Search Menu for **Theme** to jump to the active theme.
- Undo is available immediately after the first settings edit. Rapid slider changes still undo together.
- The editor can start with browser preferences blocked and keep working when storage is full. Damaged saved looks are skipped. If a palette cannot be saved, use **Palette actions → Export** to keep a file.
- Opening another filter picker immediately after a replacement keeps the new search focused. Mixer now opens by keyboard with an empty chain, and Menu fits on narrow phones.
- A drawing kept as a project can now leave it again. **Take out of project** puts the drawing in Recent drawings and leaves the library with the project.
- **Keyboard shortcuts** adds settings search (Alt+S), branches (Alt+B), previews (Alt+P) and the filter clipboard (Alt+C, Alt+Shift+C and Alt+V). Press **?** to customize these, assign keys to Compact, Grayscale, Clear marks, Fade between filters and project actions, or look up controls for a focused filter.
- **Compact** opens the replacement list with one click on any filter name. Click the dot or thumbnail to edit settings instead. The layout keeps filter actions evenly spaced, with room around the trash button and a single toolbar row on small phones.
- **Projects** is on the bottom bar, shown as a folder on narrow screens. Name your project to add filter configurations, saved looks, palettes, brushes and self-contained Live set files to its library. Copies and project files include only the library items you add. Applying a project palette keeps your current color distance algorithm in User/Adaptive. Older projects start with an empty library. When you open a project file, the browser saves its pictures and library together so a storage failure cannot leave a partial import.
- Hide or restore the side panel with the fold button or backslash. **Alt+Shift+1–5** opens Filters, Layers, History, Mixer or Live in that order. Change the keys in Shortcuts.
- **Startup picture** opens a saved file or a blank white 1080 × 1080 canvas on the next visit. Choosing it leaves your current work alone. Reopening a project or following a link with its own example takes priority.
- **Copy link to filters** and project files now keep the beat count, swap switch, sound normalization, suggestion style, amount and repeat setting. Beat swaps wait for a signal. Opening a link never starts a microphone or reconnects MIDI.
- **Live → Media → Save set** includes the meter, manual or tapped tempo, transition length and built-in effect. Loading a set respects an active MIDI clock. The default custom transition falls back to a fade. Older sets still open.
- Live shows pause editor chain swaps. Mixer changes made on the playing copy stay out of project links.
- **Archived palettes and filters** are available in **Menu → Settings**. Turn on **Show archived palettes** for 31 palettes, including the film variants, GBA and HyperCard. **Show archived filters** brings back Color Pop, Despeckle, FFT Log-Polar, Watercolor bleed, 18 dithering variants and Woodcut (Ukiyo-e).
- Shared links and projects can use archived entries with both settings off. Color Pop loads with its original controls. Edits already saved as Color threshold stay there. Older links with colors alone show DawnBringer 16 for the identical TIC80 swatches.
- Fixed a scrollbar that appeared when the **+** at the bottom of a short Compact chain grew or rotated.

### 2026-12-28

- Restored search inside filter and palette settings. Edit input and output scales directly above the chain.
- Open the replacement picker from a closed step. Switching between dithers with palette controls keeps the chosen palette and its colors.
- Added customizable shortcuts for adding, replacing, duplicating and resetting filters. View can show step numbers and keep visibility buttons on screen.
- Compact opens by default above 960px unless you’ve chosen a layout. A highlighted row identifies the filter in the separately scrolling inspector. The browser remembers the layout, pins, scroll positions and expanded strength and branch controls.
- The picture icon in Compact toggles thumbnails for each filter. Previews start off. Search and **Pin** stay in reach as you scroll. Click a pinned filter’s name to return to it.
- Fixed the selected step scrolling out of view when changing layouts and the Clear button getting clipped on narrow branches.
- Restored **Mixer** for chain and filter mappings, including the graph, suggested mixes and **Clear mix**. The Audio menu and each filter’s **Audio mixer** action open it directly.
- Moved mapping controls out of **Live → Sound**. Both panels share the input. Switching panels keeps the show running and returns you to the last Live tab.
- Fixed show mapping edits changing the project mix. Mixer now identifies the temporary copy during a show.
- Added the two Wplace palettes to **Pixel Art** and linked this changelog from **Menu → GitHub → What’s new** and **Settings → Version**.

### 2026-12-24 to 2026-12-27

Changes since the [October 15 build](https://github.com/gyng/ditherer/compare/f9608872...543fbfc4). The filter picker grew from 330 to 384 entries and **Browse looks** grew from 172 to 194 presets.

#### New filters

Search for these names when adding a filter. The groups below describe what you can make.

| Effect                                                    | Filters                                                                                                                             |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Dither moving footage                                     | Stable Dither                                                                                                                       |
| Layer video, remove a background or replay earlier frames | Chroma key, Transform, Delay, Picture in Picture                                                                                    |
| Paint and draw                                            | Brush Strokes, Impasto, Starry Swirls, Watercolor, Pointillism, Soft Pastel, Cubist, Ukiyo-e, Gold Leaf, Fresco, Crayon, Chalkboard |
| Print, stencil and illustrate                             | Stencil Spray, Linocut, Folded Poster, Manga Page, Speed Lines, Anime Sparkles                                                      |
| Turn pixels into objects and fabrics                      | Toy Bricks, Knitted, Woven Cloth, Sequins, Layered Paper, Bubble Wrap, Pin Art, Perforated Metal, Kintsugi, Circuit Board           |
| Draw with lines, tiles and particles                      | Guilloché, Spiral Line, Truchet Tiles, Iron Filings, Raked Sand, Chladni Plate, Ferrofluid                                          |
| Change the weather or put a scene underwater              | Ocean, Fire, Volumetric Clouds, Rolling Fog, Thunderstorm, Aurora, Snowfall, Underwater                                             |
| Bend light and distort the page                           | Liquid Glass, Fluted Glass, Rain on Glass, Frost, Heat Haze, Print Gallery, Page Curl, Mirror Ball                                  |
| Simulate screens and signs                                | Color E-Paper, Plasma Display, Handheld LCD, Split-Flap Board, LED Wall, Seven-Segment, Vector Display                              |
| Show damage and compression                               | Broken Screen, Macroblock Smear                                                                                                     |
| Recreate cameras and projection                           | Technicolor, Slide Projector, Pinhole Camera, Hologram                                                                              |
| Estimate depth and change the lighting                    | Relight, Depth Map, Normal Map, Autostereogram                                                                                      |
| Inspect color                                             | Vectorscope, Vectorscope (Black Glass)                                                                                              |
| Write a GPU effect or flash a color on the show clock     | Custom shader, Strobe                                                                                                               |

**Strobe can trigger photosensitive reactions.** Review effects before showing them to an audience.

#### Looks and palettes

- **Star filters and looks** to find them again. Save a chain as a look directly from the filter column. The browser previews looks on your picture and hides ones your device cannot run.
- **Pixel art** gained 44 palettes, including Sweetie 16, DawnBringer, Endesga, Resurrect 64 and the extended PICO-8 set. Palette previews now sample across the full range of colors.
- **Anime** gained eight 16-color palettes. Each animated film now has one palette spanning shadows through highlights.

<details>
<summary>90 look names added to Browse looks</summary>

- **Pixels & Dither** — Steady Handheld · Greenboy · Rose Handheld · Sweetie Sprites · Endesga Quest · Sunset Sea · Lantern Dungeon · Synthwave Dither · Blue Hour Dither · De Stijl Dither · CGA Adventure · Windows 16-color · Macintosh II · Classic Macintosh · Steady One-Bit
- **Print & Ink** — Zine Page · Matchbox · Street Corner · Midnight Halftone · Copper Plate · Shadows in Print · Proof Print
- **Paint & Craft** — Old Master · Summer in Arles · Sunday Afternoon · Travel Journal · Floating World · Golden Phase · Villa Wall · Paris, 1911 · Pen and Wash · Painted Relief
- **Anime & Manga** — Anime Cel · Nineties Cel · Golden Hour Anime · Neon City Anime · Magical Girl · Manga Page · Weekly Manga · Final Blow
- **Film & Photo** — Glorious Technicolor · Holiday Slides · Teenage Bedroom
- **Light & Depth** — Lamp in the Dark · Candlelight · Moonlit Night · Neon Sides · Liquid Gold · Liquid Chrome · Candy Shell · Saturday Night · Block World · Depth Scan · Game Texture · Magic Eye · Neon Outlines
- **Screens & Cameras** — Stadium Screen · Departures Hall · Help Me · Tempest Tubes · Asteroids Cabinet · Radar Room · Colorist Bay
- **Glitch** — Torn Bitmap · Broken Stream · Dropped Packets · Cracked Phone
- **Glass & Warp** — Liquid Droplets · Glass Tiles · Bathroom Window · Fractal Flame · Kaleidoscope Ghost
- **Motion** — Echo Dance · Late Colors · Only What Moves · Instant Replay
- **Weather** — Open Sea · Golden Hour at Sea · Heavy Weather · Thunder at Night · Up in Flames · Burning Outlines · Ghost Fire · Cumulus · Morning Fog · Northern Lights · First Snow · Blizzard · Shipwreck · Coral Reef

</details>

<details>
<summary>64 palette names added before Wplace</summary>

- **Anime** — ANIME_CHERRY_BLOSSOM · ANIME_GIANT_ROBOT · ANIME_GOLDEN_HOUR · ANIME_MAGICAL_GIRL · ANIME_NEON_CITY · ANIME_NINETIES_CEL · ANIME_RAINY_STREET · ANIME_SUMMER_SKY
- **Other palettes and consolidated film sets** — AAP_64 · AMMO_8 · APOLLO · ARNE_16 · BATHHOUSE · BERRY_NEBULA · BIGFUZZY · BLOODMOON21 · BROOMCOURIER · BUBBLEGUM_16 · CC_29 · CURIOSITIES · DAWNBRINGER_16 · DAWNBRINGER_32 · DEMICHROME · DREAMSCAPE8 · ENDESGA_16 · ENDESGA_32 · ENDESGA_64 · FANTASY_24 · FUNKYFUTURE_8 · HARVEST_MEMOIR · HOLLOW · ICE_CREAM_GB · ISLAND_JOY_16 · JOURNEY · KIROKAZE_GAMEBOY · LOST_CENTURY · LUX2K · MARINA_MANOR · MIDNIGHT_ABLAZE · MIST_GB · MONITOR_GLOW · NA16 · NIGHT_VISION · NYX8 · OIL_6 · PICO8_EXTENDED · POLLEN8 · RADAR · RESURRECT_64 · ROSY_42 · RUST_GOLD_8 · SALTSPRITE · SHELTZY32 · SKYCASTLE · SLSO8 · STEAM_LORDS · SWEETIE_16 · THERMAL · TWILIGHT_5 · VINIK24 · WAVERATOR · WOLFSHADOW · XRAY · ZUGHY_32

</details>

#### GIF, video and animation export

- **Video files** are decoded frame by frame. Match the original rate or choose a different one, and use the in and out marks to render a short section. A progress preview shows the frames as they finish.
- **GIF** keeps the original RGB values when the whole animation uses up to 255 visible colors. Larger sets share one palette across frames. Opaque loops store only the changed region, and a frame with no changes still holds for its full duration.
- **Animated PNG** preserves full color and alpha. Use it for soft edges, translucent layers or gradients that would lose detail in a GIF.
- **WebM and MP4** export options depend on browser support. The export dialog warns when the browser cannot include the source audio.
- **Drawn animations** use the frame strip for timing. Paint, text and layers appear on the appropriate frames during export.
- **Batch and print** tools apply a chain to multiple files or generate separate plates for each ink.

#### Editor, drawing and projects

- Insert a filter between steps, pin previews along the chain, copy settings or whole branches, and drag lights and other position controls directly on the picture.
- Adjust strength per filter, mask by brightness or color, and animate settings with keyframes. The History panel lets you return to an earlier edit.
- Start a blank canvas, paste a picture as a layer, or select part of a layer to move, rotate or resize. Crop or extend the canvas together with the drawing.
- Save brushes, draw with dither patterns, smudge paint, mirror a stroke or repeat it as a tile. Add stickers, glitter and animated frames.
- Tap with two fingers to undo or three to redo while drawing. Hold to sample a color. After using a pen, pan with a finger.
- Keep several pictures in one project and switch between them in the strip under the image. Autosave restores a drawing after a reload. Supported browsers can save back to the original project file.
- Open the camera or share a screen, install Ditherer for offline use, remap keyboard shortcuts and switch skins, including Windows 98, XP, Aero and Mac OS X Aqua.

#### Sound and live shows

- Drive settings with a microphone, tab audio, a music file, video sound or MIDI. A still image now redraws as the sound changes.
- Cue looks and clips on pads, crossfade between decks, follow MIDI clock or run a setlist. Map projector output to surfaces manually or with a camera.
- In browsers with WebMCP, agents can preview chains, edit drawings and rehearse shows. **Take over** returns control to you. Disable WebMCP in Settings to turn off agent tools.

#### Changes to existing filters

- **Ordered** mixes the two palette colors around each pixel. Its pattern is clearer in dark areas. **Pixelate** averages each block to reduce flicker.
- **Glitch** and **Glitch blocks** change with the source frame by default. Set a fixed rate from 1 to 60 fps or change on each redraw.
- **Relight** estimates surface shape from a flat picture. Existing effects including Heightfield Raymarch, Voxel Landscape and Relief Reflections can use that estimate too.
- **Anime Tone Bands, Anime Ink Lines, Anime Sky and Anime Rim Light** have new shading, outlines, clouds and highlights. Existing looks may render differently.
- **Pencil sketch, Stained glass, Sumi-e, Stipple and Mezzotint** have revised strokes, outlines or shading. Stained glass follows the shapes in the image and no longer has a Color mode setting.
- Palette matching, motion tracking and several color filters now use GPU acceleration. Error diffusion, Riemersma, Pixelsort and palette extraction also run faster.

#### Bug fixes

- **Saving** now keeps mixer-only changes and stops before overwriting a project changed by another app. If a layer image is missing, the rest of the project opens with a warning.
- **Opening files** respects the last choice even if a camera or video finishes loading late. A slow paste cannot land on the next picture.
- **Drawing** keeps the first stroke after renaming a layer. Frame menus act on the visible frame during playback. Moving or undoing a layer keeps its paint.
- **Video and GIF** exports keep single-pixel edits and frames that playback could skip. Delay now uses the correct history in exports. Stopping playback keeps the displayed frame.
- **Transparency** survives Ordered, Pixelsort, K-means, Voronoi and many other filters. Painted edges around cut-outs no longer pick up black fringes.
- **Brightness/Contrast and Posterize** no longer force two levels per channel by default. Set the palette to two levels to reproduce the old result.
- **Frame history** stays separate when a filter appears twice. Opening a new picture or changing size no longer leaves stale frames or black output in affected filters.
- **Long videos** keep noise moving in glitch, camera and display effects. Camera Shake and CRT Degauss no longer shift a still frame by one pixel when idle.
- **Palettes** now include the correct CGA brown and Atari ST colors, plus the full Amstrad CPC, Master System and NES sets.
- **Menus and previews** keep submenus open as the pointer enters them. Slideshow timing starts once the preview has rendered.

#### Removals and replacements

| Previous entry           | What to use now                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Atkinson (Mac)           | Atkinson                                                                                                         |
| Named dithering variants | Choose the base filter and its palette, or search **Browse looks**. Saved chains with these variants still load. |
| Color Pop                | This release opened Color Pop as **Color threshold**. The archive restores the original filter.                  |
| Despeckle                | **Median filter** with a threshold                                                                               |
| FFT Log-Polar            | **FFT Magnitude Plot** for a similar spectrum view                                                               |
| Watercolor bleed         | **Kuwahara** followed by **Paper Texture**                                                                       |
| Woodcut (Ukiyo-e)        | **Woodcut** with custom ink and paper colors. **Ukiyo-e** is a separate new filter.                              |
| TIC80                    | **SWEETIE_16** has the corrected colors.                                                                         |

The lists below track names that left the built-in pickers. Some designs were renamed or folded into other entries.

<details>
<summary>18 dithering variants removed from the filter picker</summary>

- **Atkinson** — Atkinson (Macintosh II color test) · Atkinson (Mondrian)
- **Floyd-Steinberg** — Floyd-Steinberg (CGA test) · Floyd-Steinberg (Synthwave) · Floyd-Steinberg (Vaporwave test)
- **N-Candidate** — N-Candidate (Knoll) · N-Candidate (Yliluoma 2) · N-Candidate (EMA-Constant) · N-Candidate (CGA, luma-weighted)
- **Ordered** — Ordered (Blue Noise 1-bit) · Ordered (Bayer Subject) · Ordered (Amber CRT) · Ordered (Cream Detective) · Ordered (Fallwell Greenboy) · Ordered (Gameboy) · Ordered (PICO-8) · Ordered (Windows 16-color) · Ordered (White Noise 1-bit)

</details>

<details>
<summary>68 look names removed from Browse looks</summary>

- **Dithering** — Octree Palette · Riemersma Mono
- **Color** — Acid Trip · Cutout · Hue Bands · Photo Pro · Shop Photo · Solarized · Zine Cover
- **Anime & Paint-over** — Anime Clean · Anime Ink Grade · Graphic Anime Palette · Luminous Sky Base
- **Blur & Edges** — Ghost
- **Advanced** — Band Pass · Spectral Ghost · Phase Drift · Phase Painter · Spectral X-Ray · Autocorrelation Halo · Horizontal Strip · Weave Killer · Phase Skeleton · Illumination Flatten · Turing Spots · Turing Mitosis · Smoke Trails · Velocity Field · Flow Painting · Fractal Overlay · Meeting Meltdown · Motion Compass · Stargate · Traffic Trails
- **Distort** — Heat Shimmer · Iso Stack · Tunnel Wrap · Anamorphic Mirror · Fractal Flame (Swirl) · Fractal Flame (Horseshoe)
- **Glitch** — Checksum Storm · Legacy LUT Collapse · Panorama Glitch
- **Stylize** — ASCII Art · Cel Panel · Etching · Ghost Dance · Lo-fi Print · Neon Afterglow · POV Display · Sprite Sheet · Bevelled Emblem · Silk Flow · Wallpaper (Hex)
- **Simulate** — CMOS Phone Video · Degauss Ritual · Aperture Grille Monitor · Broadcast CRT · Frame Diff · Metadata Mistake · Motion Rain · Privacy Mode · Retinal Burn · Shutter Smear · Surveillance Wall · Thermal · Wavelet Breakdown · Vinyl Record

</details>

<details>
<summary>31 palette names removed or consolidated</summary>

- **Retired** — BRUTALIST · GBA · HYPERCARD · LUNAR · TELETEXT_CEEFAX · TIC80 · TINTYPE
- **Consolidated by film** — BATHHOUSE_BUBBLEBATH · BATHHOUSE_SOOTSHIFT · BATHHOUSE_TRAINRIDE · BIGFUZZY_CAMPHOLLOW · BIGFUZZY_PILLOWFORT · BIGFUZZY_RAINYPATH · BROOMCOURIER_MIDNIGHTDROP · BROOMCOURIER_PASTRYBOX · BROOMCOURIER_SIGNPAINT · HARVEST_MEMOIR_AFTERNOON · HARVEST_MEMOIR_DAYBOOK · HARVEST_MEMOIR_DUSK · MARINA_MANOR_AFTER_DARK · MARINA_MANOR_MIST · MARINA_MANOR_MOODY · SALTSPRITE_ABYSSBUBBLE · SALTSPRITE_CANDYFOAM · SALTSPRITE_TIDEPOP · SKYCASTLE_ENGINE_ROOM · SKYCASTLE_POSTCARD · SKYCASTLE_STORMSIGNAL · WOLFSHADOW_BLUSH · WOLFSHADOW_EMBERROOT · WOLFSHADOW_IRONBARK

</details>
