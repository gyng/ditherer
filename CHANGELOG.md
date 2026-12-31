# What’s new in Ditherer

[Open Ditherer](https://gyng.github.io/ditherer/) · [Detailed changelog](#detailed-changelog) · [Filter library changelog](packages/ditherer-filters/CHANGELOG.md)

## 2026-12-31 · Ditherer in fifteen languages

Press the **globe** beside Menu to use Ditherer in 简体中文, 繁體中文, 日本語, 한국어, Español, Français, Deutsch, Português (Brasil), Русский, Italiano, हिन्दी, Bahasa Indonesia, Tiếng Việt or Türkçe. Ditherer starts in English. If your browser prefers one of these languages, it asks once whether to switch. Menus, settings and explanations are translated. Names of filters, looks and palettes stay English, so guides and shared links still match. The translations are by AI, marked in the list, and no native speaker has checked them yet.

## 2026-12-31 · Find a palette faster

Open **Theme** under any palette: the list now has pills, favorites and recent palettes like the filter list, and proper names such as **Neon Map**. Hover a palette for its story and number of colors. The filter list also finds filters by their internal names.

## 2026-12-31 · Film, cameras and screens that behave like the real thing

Load a **Film Stock**: color negative, slide, tungsten movie film or black and white, on anything from Super 8 to medium format. **CCD Camera** takes the picture with a small digital camera of around 2000. **Autochrome**, **Wet Plate** and **Two-Color Cinema** go back to the start of photography and color film.

**VHS / NTSC** can now record on VHS, S-VHS, Betamax, Video8, Hi8, U-matic or LaserDisc, each with its own sharpness, color, noise and faults. Raise **Copies** for a copy of a copy.

**CRT emulation**, **Ultrasound**, **Rolling Shutter**, **Lenticular**, **E-ink** and about 50 more were corrected or rebuilt from how the device works. Saved looks with them will change. **Simulate** and **Advanced** are now sorted into clearer groups, such as **Screens & TV**, **Motion & Time** and **3D & Light**. [See every change](#simulations).

## 2026-12-31 · Printed maps, real inks and historic palettes

Turn a picture into a map with **Survey Map**: engraved hachures, a 1920s touring map, Swiss relief, a sea chart, the geological map of 1815 and more. Bright parts are high ground, and **Water** floods the dark ones. **Fine Print** prints like photogravure, rotogravure, collotype, lithograph or aquatint. **Byzantine Mosaic** and **Neoplastic Grid** build the picture from gold stones or primary-colored planes.

**City Map** lays streets over the picture: pop with pink motorways and squiggled parks, hot pink neon, a pastel beach town, a street atlas or an early web map. **Retro Pattern** draws it in patterns from gold deco fans to diner laminate, op art, seventies wallpaper and arcade carpet.

**CMYK halftone** can now print with real process inks and five dot shapes. Find more than 60 new looks in **Looks**, and 60 palettes under **Maps**, **Print Inks**, **Pigments & Dyes**, and one group for each decade from the **1900s** to the **2020s**. [See the details](#maps-prints-and-palettes).

## 2026-12-31 · Turn 3D scenes with the mouse, and more accurate filters

Drag over the picture with the **right mouse button** to turn the camera of a 3D filter such as **Voxel Landscape**, **Fractal Portal** or **Mode 7**. A right click without dragging still opens the menu. Five more scenes now have **Yaw** and **Pitch** sliders. **Path-Traced Diorama** starts with mirror balls and picture cubes on the floor. Set **Balls and cubes** to change how many.

Another 136 filters were checked against known answers. Some saved looks will change, most visibly those with **Emboss**, **Zigzag**, the **LUT** tone maps, **Dither gradient** and **Edge-aware Dither**. [See every change](#filters-checked-against-known-answers).

## 2026-12-31 · Steadier Glitch and more accurate dithering

Add **Glitch** to a video for short horizontal shifts that change four times a second. Choose **New damage → Cumulative** to build up damage while the picture keeps moving. **Floyd-Steinberg** keeps more of the original color in shadows and saturated areas with limited palettes.

**Firefox** can now benefit from WebGPU. It was waiting about 100 ms for every result, so nearly every filter stayed on its older renderer. Some edits to still pictures were slow too.

Wondering why a filter uses WASM, WebGL or WebGPU? Hover its timing to see what ran and why. [See the rendering fixes](#2026-12-31) for changes that can affect existing looks.

## 2026-12-30 · Faster dithering and playback

Every dithering filter can now try WebGPU during video playback. Ditherer checks the picture and speed before switching. Parallel diffusion can place individual dots differently. Stills and frame-by-frame exports keep the original scan order. Live captures keep the dots on screen. Turn off **Settings → Performance → WebGPU acceleration** to keep that order during playback too.

## 2026-12-29 · Faster playback, pixel art and motion

**WebGPU acceleration** starts on in supported browsers. Ditherer checks performance and color accuracy on your device. To see which renderer ran, hover the dot beside a filter or turn on **View → Show filter timings**.

**Explore filters** in **Looks** compares variations of your chain on one frame. Use **Palette Optimizer** to fit a pixel budget and **Share → Counted pattern** to print a chart. Four macros link settings across filters in Mixer and Live.

## 2026-12-29 · Project libraries, faster editing and Live cues

Open **Projects** on the bottom bar to keep filter configurations, looks, palettes, brushes and Live sets with your pictures. Only items you add to the library travel with the project.

Press **Cmd+K** or **Ctrl+K** to find a command or filter. In **Compact**, click a row to edit its settings or the active name with the down arrow to replace it.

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

Ditherer asks you to review JavaScript in **Program** before it runs. Only approve code you trust. A Program filter can access your data and the network.

## Detailed changelog

### 2026-12-31

#### Languages

- Added **繁體中文**, **Italiano**, **हिन्दी**, **Bahasa Indonesia**, **Tiếng Việt** and **Türkçe**.
- Corrected thousands of texts in the first eight languages, most of them words that had been translated for the wrong place or too literally.
- The app now starts in English instead of the language of the browser. On the first visit a hint at the globe offers yours. A language you chose before is kept.
- The language list marks every translation as **AI**.
- After **Copy branch**, the paste command is now translated too.
- Translated what still showed in English: drag and tap gestures and pad shortcuts in **Keyboard shortcuts**, parts of **Live**, hints in **Export**, and the printed pattern chart.
- Corrected about 2,000 more texts in all 14 languages.
- About 40 settings have clearer names in English too, such as **Board color** in **Chalkboard**, **Side color** in **Isometric Extrude** and **Photo of a screen** in **Moiré / Aliasing**. Saved looks and links are not affected.
- Clearer help for **Copies** in **VHS / NTSC**, **Background** and **Stability** in **Palette Optimizer**, and **Shadow** in **Caustics**.

#### Palettes

- The **Theme** list of a palette is sorted like the filter list. Pick a pill such as **Computers**, **Decades** or **Nature** to narrow it, and press the star, or **Shift+Enter**, to keep a favorite at the top. Palettes have proper names, such as **Neon Map** in place of NEON_MAP, and searching for the old ones still works. Hover one for its story, number of colors and group. It opens at the palette in use, and a search also shows matches from other groups.

#### Simulations

- **Simulate** is split into **Screens & TV**, **Cameras**, **Print & Paper** and **Nature & Craft**. Searching for “simulate” finds these four. **Motion Analysis**, **Delay**, **After-image** and **Time Median** are under **Motion & Time**.
- **Advanced** keeps the frequency, generative and code filters. The others are in the new **3D & Light** and **Motion & Time**, or under **Blur & Edges** and **Distort**. **Motion & Time** also has filters such as **Slit scan**, **Stop Motion** and **Strobe** from other categories.
- **Stylize** is smaller: paintings and drawings are in the new **Paint & Drawing**, printed looks under **Print & Paper**, and mosaics, bricks and textiles under **Nature & Craft**.
- **Film grain**, **Halation** and **Flip-Dot Display** moved next to the cameras and screens.
- Added the filters **Film Stock**, **CCD Camera**, **Autochrome**, **Wet Plate**, **Two-Color Cinema**, **Storage Tube**, **Event Camera** and **Satellite Radar**.
- Added the looks **Super 8 Summer**, **Pushed Street Film**, **Lamp Film at Night**, **Pocket Digicam 2003**, **Tin Portrait**, **Album of 1865**, **Two-Color Newsreel**, **Storage Terminal**, **Phone Under a Loupe**, **Orbital Pass** and **Robot Eye**.

Filters that were checked against the real device and look different, also in saved looks:

- **CRT emulation** and **Scanline**: lines bend with the glass, each shows one row of the picture, and bright ones grow wider. Middle tones keep their brightness. **Vintage TV** no longer darkens between lines, and in PAL a tuning error weakens color instead of turning it. **Phosphor decay** leaves a faint blue-green tail.
- **LCD display**: PenTile and diamond layouts show a neutral white, and black no longer glows. **Nokia LCD**: dark areas no longer turn into stripes at some sizes.
- **Gameboy Camera** uses the dither pattern of the camera and stronger edges.
- **E-ink** has softer blacks and leaves traces that fade slowly. **E-ink (color)** simulates the printed color filter, so pages are darker and paler.
- **DLP Color Wheel**: every turn of the wheel leaves its own fringe. **PLATO Plasma** shows the middle of the picture instead of squeezing it.
- **Split-Flap Board** turns through all its cards in order, and **Flip-Dot Display** shows one side of a dot or the other.
- **Laser Speckle Projector** has finer grain that differs by color. **Lenticular** shows one view under each lens, and its lenses are finer. **Moiré / Aliasing** prints the right amount of ink.
- **CCD Charge Smear** draws a streak from top to bottom. Set **Kind** to **Blooming** for charge that spills along the column.
- **Rolling Shutter** bends moving things instead of showing them twice. **After-image** leaves the opposite color without lighting up black.
- **Mavica FD7** adds noise and smear before the JPEG, and reaches white.
- **Film grain** follows the density of the film and leaves black clean. So does the grain of **Polaroid** and **Projection film**, whose scratches now stay in place for a few seconds.
- **Halation** glows red around white and red lights, no longer around green ones. **Bokeh** blurs light into the shape of the lens opening.
- **Night vision** is the yellowish green of a real tube. **Thermal camera** fills the gaps between its detectors; turn off **Smooth** for blocks.
- **Daguerreotype** sees red as dark. **Infrared photography** makes leaves glow more. **Pinhole Camera** bends the picture as round paper does.
- **Technicolor** grays are more neutral, and **Digicam Flash** darkens all corners alike.
- **Newspaper** prints solid blacks, with real dot gain. **Photocopier** darkens edges and leaves large black areas paler inside. **Thermal printer** has the 384 dots of a small receipt printer.
- **Risograph (multi-layer)** is now just **Risograph**. The older two-color one is archived as **Risograph (legacy)**, as it printed white paper pink. Use **Risograph** with **Layers** at 2 in its place. It has no **Ink bleed** or **Threshold**. Saved looks, projects and links with the old one still open. **Menu → Settings → Show archived filters** brings it back. The **Zine Page** look now uses the new one.
- Saved looks, links, projects, favorites, recent filters and pins now remember filters and looks by a permanent ID, so they keep working when a name changes. What you saved before still opens. **Live** pads, setlists, set files and MIDI links use IDs too. Assign MIDI links again if any stopped working.
- **Browser agents** get an `id` with every filter and look, and can use it in place of the name.
- **Risograph** lays transparent inks over each other, so shadows are dark and white stays paper. **Screen Print** keeps white clean and black solid. **Cyanotype** keeps its middle tones.
- **Ultrasound** shows things where they are, in gray, with shadows behind bright ones. Turn on **Amber** for the previous color. **Radar PPI** spreads echoes into arcs, and **Scanning Electron Micrograph** has bright edges.
- **VHS / NTSC** keeps flat colors true, is softer, and looks the same at any picture size. **Tape speed** is now **Format**, and older looks keep the speed they had. New settings are **Dropout**, **Dropout compensation**, **Copies**, **Signal size** and a separate (S-Video) color signal. Set **Signal size** to **One sample per pixel** for the previous sampling.
- **VHS emulation** smears color as far as real tape does, and always to the same side.
- **PAL / SECAM** and **Apollo Slow-Scan TV** have the sharpness of the real signal at any picture size.
- **CGA Composite** and **Apple II HGR** show solid artifact colors, and CGA has its real 16 colors.
- **PXL-2000** is sharper and has its black border. Turn off **Border** for a full picture.
- **Baird Televisor** shows 30 unbroken lines. **Analog static** has softer snow, and a black bar when the picture rolls.
- **Teletext** follows the rules of real pages: the page is black, and changing color uses up a character. **Fax machine** puts noise and errors on the lines it scanned.
- **Camera Monitor** false color marks exposure zones on a gray picture.
- **Wavelet Codec** blurs and ripples like JPEG 2000. **Metadata Mismatch Decode** shifts color the right way, and can show washed-out levels.

#### Maps, prints and palettes

- Added the filters **Survey Map**, **City Map**, **Retro Pattern**, **Fine Print**, **Byzantine Mosaic** and **Neoplastic Grid**.
- **CMYK halftone** has new settings for **Dot shape**, **Inks** (pure, offset, newsprint or a single ink of any color), **Dot gain**, **Black ink** and **Misregister**. A newly added one starts with offset inks and euclidean dots. Set **Inks** to **Pure**, **Dot shape** to **Round**, **Dot gain** to 0 and **Black ink** to 1 for the previous picture.
- **Halftone Line → Follow the edges** lets lines swell along their way instead of in blocks. It is on in a newly added one.
- A newly added **Halftone** has larger dots that meet, so the picture is brighter. Set **Size multiplier** to 1 for the previous size.
- Saved looks, projects and links with these filters keep their picture.
- Added looks: **Touring Map**, **Old Survey**, **Layered Highlands**, **Alpine Relief**, **Quadrangle Sheet**, **Lit Contours**, **Harbor Chart**, **Strata of 1815**, **Photogravure**, **Picture Weekly**, **Collotype Postcard**, **Trade Card**, **Aquatint**, **Magazine Page**, **Sunday Comics**, **One-Ink Poster**, **Swelling Lines**, **Ravenna**, **De Stijl**, **Broadway Grid**, **The Great Wave**, **National Park**, **Painted Cave** and **Red Figure Greek**.
- Added looks of the 1980s, 1990s and 2000s: **Pink Highways**, **Neon City Map**, **Neon Contours**, **Beach Town Map**, **Glovebox Atlas**, **Printed Directions**, **Eighties Laminate**, **Paper Cup**, **Arcade Carpet**, **Rave Flyer**, **Beachfront Dusk**, **Cable Cartoon**, **Coffeehouse Mural**, **Late Night Lounge**, **Silhouette Poster**, **Party Photo 2006** and **Fresh Glass Desktop**.
- Added looks of the other decades since 1900: **Starch Plate**, **Enamel Sign**, **Recruiting Poster**, **Silent Picture**, **Ballroom Fans**, **Constructivist**, **Ocean Liner**, **Pulp Cover**, **Newsreel**, **Diner Counter**, **Drive-In 3D**, **Op Art**, **Ballroom Poster 1967**, **Live from the Moon**, **Seventies Wallpaper**, **Supergraphic**, **Low Poly**, **Flat Interface**, **Streaming Duotone** and **Grainy Gradient**.
- Added 39 palettes for the decades, such as **Jazz Age**, **Diner**, **Paper Cup** and **Glossy Aero**, and **Pink Highways** under **Maps**.
- Added palettes for maps (Ordnance Survey, Bartholomew's layers, Swiss relief, USGS, sea charts, William Smith's strata, fire insurance atlases, river courses, the Underground), print inks and historic pigments. Offset and newsprint inks follow the printing standard. The others are matched by eye to descriptions of the originals.

#### 3D scenes, light and glass

These were checked against the physics and look different, also in saved looks:

- **Glass Surface** bends light by the law for real glass, red least, and its droplets are round.
- **Relief Reflections** shows true mirror images without speckle, and **Roughness** now blurs them.
- **Black Hole Lens** bends light by the exact angle near the hole, and its disc no longer turns into noise after a while.
- **Thin-Film Iridescence** has the interference colors of the chosen thickness, and no film at **Intensity** 0.
- **Chromatic Prism Tracer** refracts and reflects at its real faces. The colors are spread much wider than by real glass, so that they show.
- **Volumetric Light**: the fog drifts instead of flickering. **Subsurface Wax** lets less light through where it is thicker. **Cone-Traced AO** keeps nearby creases at a wide radius.
- **Black Hole Lens**, **Image Fossil** and **Infinite call windows** keep cut-outs transparent. **Relight** with only full room light no longer changes flat areas. **Color gradient noise** no longer repeats at seed 0.

- **Heightfield Raymarch** casts shadows as long as its relief is high, and lights slopes by their true angle.
- **Path-Traced Diorama** hangs the picture in its own shape instead of stretching it.
- **Raymarched Maze** no longer squeezes its walls. **Journey** at 1 with **Speed** at 0 stands at the exit, which glows in one direction only.
- **SDF Melt**: outlines run down together with the colors. **SDF Boolean Sculpt** draws an even outline around stretched circles and diamonds.
- **Voxel Landscape** keeps its far corners with small columns on large pictures. **Luminance Caverns** keeps the rock off the camera, and **Silhouette Extrusion** reaches its full 64 pixels.

#### 3D cameras and the diorama

- Drag with the **right mouse button** to turn the camera in **Voxel Landscape**, **Fractal Portal**, **Mode 7**, **Heightfield Raymarch**, **Luminance Caverns**, **Portal Hall**, **Raymarched Maze**, **Volumetric Cloud Sculpture** and **Path-Traced Diorama**. The selected filter goes first, then the last one in the chain that is on. Settings with keyframes get a new one. On a phone or with the keyboard, use the sliders.
- The last five have new **Yaw** and **Pitch** settings. They start at 0, the view they had before.
- **Path-Traced Diorama → Balls and cubes** puts up to eight mirror balls and cubes with your picture on the floor. New ones start with six. Saved looks keep an empty room.

#### Filters checked against known answers

These change the default look or are easy to see in saved looks:

- **Emboss** is lit from its angle, as in **Relief Map**. Raised and sunken areas swap. Add 180° to the angle for the previous picture. This also changes the **Embossed Metal** look.
- **Zigzag** keeps its lines whole and puts down the right amount of ink, so dark areas are darker.
- **LUT**: **ACES**, **Reinhard** and **Hable** follow their published curves in linear light. They are brighter. The other looks are unchanged.
- **Dither gradient** and **Edge-aware Dither** follow the linear light setting, which is on by default. Middle grays had come out too bright. Turn the setting off for the previous tone. Dither gradient also sits half a pixel differently.
- **Displacement map XY** no longer reads its map upside down when **Blur** is on.
- **Video feedback → Color shift** turns the hue by the degrees shown and keeps the brightness. This also changes the **Infinite Tunnel** look.
- **Pointillism** takes its colors from under each dot, **Linocut** cuts along contours and **Ukiyo-e** keeps its colors inside the lines.
- **Cluster Quantize** and **Palette Optimizer** keep the true average color of busy pictures, which came out slightly dark. Palette Optimizer also stays within its limit with locked colors.
- **Octree Quantize** gives a more accurate palette with fewer than 8 levels, and keeps a picture that already has few enough colors.
- **Broken Screen** moves the picture only along cracks you can see. **Split-Flap** orders its letters by how much ink they have. **Deband** smooths a step equal to its threshold.
- FFT plots show every frequency at any picture size, and their waves no longer vanish. **FFT Radial Profile** averages the whole ring, so its **Samples** setting is gone. **FFT Polar Heatmap** and **FFT Cepstrum** change slightly. The archived **FFT Log-Polar** no longer comes out plain yellow.
- **Vector Display** is no longer slightly stretched, **Optical Flow Trails** and **Motion Brush** fade out fully, and **Temporal AA** settles exactly on a still picture.

These only show with some settings or pictures:

- **Isometric Extrude**, **Mirror Ball**, **Print Gallery**, **Truchet Tiles**, **Spiral Line**, **Gold Leaf**, **Manga Page**, **LED Wall**, **Toon** (widths between whole pixels), **Luma Matte**, **Line art** (wide blurs), **Flow field**, **Deep fry**, **FFT Bandpass**, **FFT Angular Wedge**, animated **Noise generator**, **POV Bands**, **Freeze frame** and **Fire** follow their settings more closely.
- **Rain on Glass**, **Underwater**, **Snowfall**, **Thunderstorm** and **Anime Sparkles** show nothing when their amount is 0.
- Transparent pictures keep their color at the edges in **Grain merge**, **Dilate / Erode**, **Kuwahara**, **Layered Paper**, **Pixel art upscale**, **Chronophotography** and **Toy Bricks**.
- **Time-warp Displacement → Direction** had its two names the wrong way round. The pictures stay the same.
- Corrected the descriptions of settings in several filters.

#### Glitch on video

[Try the video default](https://gyng.github.io/ditherer/#!z:eJw1TT0LwjAQ_S9vzqI4ZVOU4lAQHEUklqQJpA1cLnYI-e8ehC73Pu69u4of9FFh8ias0K8KmRhi4MlDIYiYBRN0hUu0GBbnPp6H2-cyPmRjiRJl6IMcEf4s38yBC1toZ2K23fXBSZGpiF7tdjWLmSUBMhJUHfSptbeSd3sx7o2tk_YHCOM21w) · [Try Cumulative](https://gyng.github.io/ditherer/#!z:eJw1jkELwjAMhf_LO_ei7NSbogwPA8GjiMTRbYVukzTdDqX_3cjYJcl7yftIxgJ7NGgH8hPsM0Mr6uClHWDgVfTaZ9iMbuaRRJ1bc6qv73Nz141jnjnCHhSi8yN9onhJ4mA7CtFt7uA7DQon1ZNbLzRSrxdo05gCiV-copj-qcrgSyKOJ6VWpbyMfrCzwg5Zt6H8AH_MPbk)

- **New damage → Cumulative** layers recent hits on the current frame. Choose **Rate** and **Patterns kept** (2–12). The oldest pattern drops out as a new one arrives. At four per second, the default of four patterns keeps a second of damage. Seeking and frame-by-frame export rebuild the pattern from the playhead. BMP gives the steadiest result because compressed formats can change even between hits.
- Adding or resetting **Glitch** on a video starts with **BMP**, 12 hits, **Shift rows** on and **Scramble data** off. **New damage → At a set rate** changes the damage four times per second. Adjust **Rate** or turn on **Hold still** to keep the pattern fixed while the subject moves.
- BMP edits run faster without WebGPU. Fixed an issue where Glitch could leave a frame untouched after another filter handed it a bitmap.
- To get the previous effect, choose **JPEG**, set **Errors** to 30, turn on **Scramble data** and choose **Every video frame**. Still images start with JPEG. Saved looks, links and projects keep their settings, even when you change the source.

#### Playback and timings

- The filter timing, preview and **Quality → Frame profile** explain the renderer choice, including when WebGPU is still measuring, unavailable, slower or unable to preserve the picture. **Settings → Performance** can also report when the browser offers WebGPU but supplies no graphics adapter.
- **Firefox** no longer waits about 100 ms for each WebGPU result, so more filters can use WebGPU during playback. **Invert** and **Grayscale** respond sooner on still pictures.
- For a single parallel diffusion filter, Ditherer checks the requested algorithm on samples of your picture, including the palette, direction, tone and dot texture. Different dot positions are allowed. Playback switches after the result passes and WebGPU measures at least 5% faster. Stills and frame-by-frame exports keep the sequential scan.
- Fixed stale WebGL labels after disabling acceleration and timing explanations that could move to another filter when a step was skipped. VHS now respects the WebGL switch.
- WebGL filters that share a draw now show a combined timing. A cached step without its own measurement says **Cached**.

#### Dithering and palette fixes

- **Median Cut** can now build its palette on WebGPU during video playback. Choose **RGB** or **Lab** with **Mid**, **First** or **Average** as usual. Ditherer checks speed and image quality before switching. Existing links and projects keep their settings.
- **Floyd-Steinberg** and related scans no longer carry an unlimited color error through regions a palette cannot reproduce. Parallel scans start at the image edge without adding artificial noise. **Riemersma** respects its memory length. Changing the palette while using temporal voting no longer leaves old colors behind.
- **Riemersma** still dithers the picture while WASM is loading or when you turn WASM off.
- **Ordered**, **Stable Dither**, **Random** and **Triangle dither** keep exact palette levels intact, including rounded grays. Fixed repeating threshold patterns, uneven blue noise, and differences in tone between two levels and the matching black and white palette. Blue noise patterns and individual dots in existing looks can move.
- Fixed rounding in **Halftone**, **Posterize**, and effects that apply a palette in the shader. A one-level palette produces black. **Quantize (No dithering)** keeps linear RGB matching when the palette grows beyond 64 colors.
- **Halftone** now averages the whole cell, so fine stripes no longer disappear into solid black or white at large sizes. Custom palettes apply to the finished dots.
- When **N-Candidate** has to reduce a Nearest palette to 64 colors, it now picks levels from the requested ramp. For example, five levels no longer produce grays that belong only to a four-level palette.

#### Other rendering fixes

- **Curves** keeps small adjustments near black. **Brightness/Contrast** no longer reverses shadows or turns overexposed highlights dark. Color filters that read the previous step directly now work with bitmap video frames. Several effects preserve transparency more accurately.
- **Pixelate** averages the full cell, including partial cells at the edge and translucent pixels. Fixed **Motion blur** centering, **Bokeh** offsets, and border sampling in convolution, edge and emboss filters.
- Fixed seams in **Polar transform** and palette gaps in unwarped areas, the **Mode 7** sky, **Ultrasound** and **Projection film** highlights. **Speed Lines** and **Perforated Metal** can use depth maps again.
- Fixed wraparound, diagonal runs and boundaries in **Pixelsort**, brightness locking in **Palette Index Drift**, clipped values in **Jitter**, and incorrect bit masks in **Bitplane Dropout**.
- **Stop Motion**, **ABA Bounce** and **Long Exposure** keep frames separate across steps, seeks and retries. Returning to the shutter after blending starts a new exposure. Fixed threshold ties in **Pixel outline** and empty or half-turn frequencies in **FFT Phase Only** and **FFT Dephase**.

### 2026-12-30

#### Editing filters

- Filter and look changes now appear without a fade by default. Turn on **Menu → Settings → General → Fade between filters** to restore it. Your browser keeps your existing choice. Adjusting a filter setting interrupts any fade so you can see the result right away.
- In **Compact**, clicking another row switches to its settings. Click the active name with the down arrow to replace the filter. The **Replace** button on an inactive row and **Alt+R** still open the list directly.
- On a fresh start, click **Floyd-Steinberg** to browse **All** filters. Once you edit the chain or load one, replacing a filter opens its own category as usual.

#### Acceleration

- WebGPU can run all 25 dithering filters at their default video settings. Atkinson, Burkes, False Floyd-Steinberg, Floyd-Steinberg, Jarvis, Sierra (full, lite and two-row), Stucki and Riemersma can process parts of the picture in parallel. Ditherer checks ink colors, transparency, local tone and texture before switching.
- N-Candidate can search larger palettes faster on WebGPU, including Wplace Simple and Complete. It keeps the original color order for ties.
- Stable Dither can now run motion search, feedback and the final pass together. Other accelerated video effects include Delay, Rolling Shutter, Scene Separation, Motion Relief, Poster Hold, Ink Drying and Video feedback. History follows completed frames across renderer changes.
- Added hardware paths for K-means matching, Histogram equalization, Line art, Contour map, Radial blur and the FFT effects. More drawing, lighting and material filters can stay on the GPU together, including Watercolor, Pencil Sketch, Relight, Liquid Glass and CRT emulation.
- **Mavica FD7** can use WebGPU with the original camera white balance and JPEG compression settings. **CRT Degauss** can accelerate a manual pulse with its default palette. The filters still use their usual renderer for unsupported settings.
- **Motion Vectors** can use WebGPU during playback for **Luma** with the default 12-pixel grid and 6-pixel search radius. The renderer keeps the same arrows, smoothing and trails when it switches. Only the two Trails modes keep a copy of the previous output for the next frame.
- Output palettes can stay on WebGPU for effects including Anime Tone Bands, Gradient Map and Gaussian Blur. Live checks whether transferring complete frames as bitmaps is faster on this device.
- WebGPU can also handle pixel sorting, the seeded BMP mode in Glitch, Flip-Dot Display, ASCII, Voronoi, Delaunay triangulation, Pixel art upscale and Matrix rain. Oscilloscope, Vector Display and both vectorscopes can use the GPU for their traces or glow while keeping their original markings.
- Reaction-Diffusion, Stable Fluids, Cellular automata and Infinite call windows can switch renderers without restarting the animation. K-means can reuse its starting colors, and more chains can sample a palette after an earlier step.
- For Floyd-Steinberg with **Wplace** colors, choose **RGB** or **RGB (perceptual approx.)** to allow a parallel scan during playback. Ditherer keeps the original scan when the palette or picture would shift the local colors too far.
- **View → Show filter timings** and **Quality → Frame profile** show the renderer in use. Close results get extra timing checks. Ditherer checks both renderers again after a sustained slowdown so it can recover from brief device contention. Unsupported settings and transparent inputs keep their usual renderer. Your browser keeps its existing WebGPU preference.

#### Rendering fixes

- After an update, reopening the app or a shared example uses the installed page if the browser still has an older copy. Close all Ditherer tabs to let an update take over.
- WebGPU now matches how the browser rounds colors when blending filters at partial strength. This fixes small color shifts where several branches meet, including chains with **Delay**.
- Switching quickly between project pictures or dropping a new file keeps the last completed frame visible. Previously, Ditherer could clear that frame too early and stop drawing.
- Bundled examples opened from a link or the menu now reopen offline after the first visit, even if installation finishes while the file is loading. Seeking continues to work when playback switches from the network to the offline copy.
- Opening the app or a sample picture no longer downloads an extra random picture in the background. The default examples still work offline.
- Live keeps each step’s history when it temporarily bypasses a slow filter. Changing the source or replacing a filter clears old feedback. A replacement starts with its own speed measurements.
- Live no longer shows a discarded frame later through **Delay**. When a retry is too slow or a new cue interrupts a draw, effects with their own frame queues restart. Live and previews now apply strength once to feedback effects such as Phosphor decay.
- Replacing a filter or moving it into another step’s position no longer carries over the previous step’s pictures, motion or simulation. This affects Delay, Slit Scan, Time Mosaic, Stable Dither, Motion Vectors, several glitch effects and other filters that use earlier frames.
- In **CRT Degauss**, the **Degauss** button now reaches the filter worker. A busy worker no longer cuts the pulse short. Press again to restart it. Two copies respond independently. Between pulses, a still stops redrawing and a reduced-resolution step leaves the original picture sharp.
- Filter timings drop a group's old total if an edit splits it or removes a filter. Cached pictures remain available.
- Stained glass keeps the same panes while Ditherer checks renderer speed. A test image could previously change their shape during playback. A few pixels along the lead can vary between renderers.
- Auto quality gives a renderer comparison time to finish before dropping resolution. A slow first draw or a costly frame copy could previously leave playback at half size. At lower resolutions, Ditherer can check a single parallel diffusion filter, Cluster Quantize, Palette Optimizer, N-Candidate or Fax machine again. Pinned previews show the restored picture. Auto also accounts for the cost of resizing when it decides whether to raise quality.
- Large video dithers can start sooner. Ditherer gives the fast scan a moment to load before starting a much slower JavaScript scan on the first frame.
- When a browser has no worker support, an interrupted Live frame no longer changes the running average used by the next frame. Previews skip unnecessary pixel copies in this mode.
- A solid title card no longer rules out faster diffusion for the rest of a video. Jarvis keeps its usual scan for solid fills near one-third coverage to avoid a change in texture.
- A Live cue can now recover sooner when a filter was bypassed during a WebGPU speed check. Slow test frames stay off the audience display.
- A single filter’s timing includes the wait for its finished pixels. WebGL could show only a few milliseconds even when the frame took much longer to arrive.
- Playback keeps rendering while a comparison runs. A denied or stalled device can release the worker to continue on the previous renderer. Comparisons leave your history and intermediate previews alone.
- Reduced rounding differences in Rotate and Night vision. Anime Cel and Neon City Anime keep their original grading before ink detection so tiny color changes cannot create new outlines.
- Aligned gradient thresholds, histogram bins, texture suppression and octree palette ties. Some grain, scan-line offsets and lens samples now use consistent seeds or pixel centers across devices. This can change individual dots, streaks or highlights in saved looks. Existing links, projects and filter settings still load.
- Slit Scan replaces the current slice when a frame repeats and clears future slices when you seek back. Pop Art keeps dot edges smooth at the transition to paper holes. Ink Bleed, Bayer Sensor and JPEG artifact now sample more consistently across browsers.
- Palette Index Drift holds its place on a repeated frame and resets on a backward seek. Separate ABA Bounce steps keep their own history. Rolling Shutter and PXL-2000 now check transparency in a previous frame before reusing it.
- Fixed color shifts in Deep fry near gray highlights and kept Anime Sky on its original path before edge-sensitive effects. CMYK halftone and Newspaper use the same print screen alignment across renderers.
- Fixed missing light and depth samples when a motion filter had just drawn a frame. Lantern Dungeon can accelerate Stable Dither separately so tiny lighting differences do not shift the next frame’s dots. Screen Print and Contour map now use the same neighboring pixels to smooth their edges across devices.
- Ghost Self-Portrait can run as a complete chain on WebGPU. Ditherer checks repeating patterns before switching to keep FFT Dephase from reversing a pattern.
- Riemersma preserves more shadow and highlight detail on flat colors. Long memory with a custom palette or feedback above 1 keeps the original scan.
- Fixed a first-frame difference in ink outlines and a case where switching effects could reuse the wrong image. The editor and Live stop retrying a frame transfer that the browser repeatedly declines. They time transfers again when new settings settle.
- Reduced copying for diffusion and stopped splitting a chain after Pixel art upscale when the remaining filters ran faster together on the original renderer.

### 2026-12-29

#### Filters and creative tools

- **Dithering** adds **Edge-aware Dither**, **Cluster Quantize** and **Palette Optimizer**. Set relative costs and lock colors or try Wplace Free and Wplace Economy. Economy assigns unlockable colors three times the weight by default. Island cleanup is optional.
- **Blur & Edges → Deband** smooths steps in gradients while protecting edges. Filters that use the shared area sampler now weight colors by opacity to avoid dark fringes.
- **Stylize** adds **Optical Flow Trails**, **Falling Sand** and **Beat Slicer**. Beat Slicer uses the show clock when available and a manual tempo otherwise.
- **Tile Palette Restriction** is available under **Cluster Quantize → Scope → Tiles**. Find **Orphan Pixel Cleanup** under **Palette Optimizer → Mode** and **Motion Brush** under **Optical Flow Trails → Mode**. Links using the standalone names still open. To see them in the picker, enable **Settings → Archives → Show archived filters**.
- **Looks → Explore filters** adds seeded variations, locks, comparison of one setting and A/B snapshots. Full size shows the selected result at input resolution. Snapshots clear on reload. In a named project, save a variation to its library.
- **Mixer → Macros** and **Live → Sound → Macros** move several settings at once. Negative mapping weights reverse the direction. Mappings are saved with the mix and slider positions stay temporary.
- **Custom shader → Copy AI prompt** copies shader instructions and an example. Custom GLSL in links, Live and agent previews now runs in a worker without a permission prompt. The editor checks drafts before applying them. Shaders can still flash or slow down the GPU. JavaScript in **Program** still requires approval.

#### Palettes and counted patterns

- In the palette picker, **Extract → Method → Distinct colors** picks real swatches while favoring contrasting accents. **Image order** reads each swatch once in the order it first appears, row by row. **Top N by frequency** now picks common colors first. Median cut respects the count you enter, including 1, 3 or 5. Extraction skips fully transparent pixels and leaves your palette alone if nothing is visible.
- Try **Gradient coverage** when extracting colors, **Perceptual** for OKLab matching in Cluster Quantize and Palette Optimizer, and **Preserve thin lines** when reducing a picture under **Crop or resize → Scale everything**.
- **Processing → Palette inspector** shows the 64 most frequent colors, counts and percentages, plus the total outside a chosen palette. Transparent pixels do not count.
- **Palette Optimizer → Image colors → Stability** reduces flicker between frames. **Palette inspector → Tonal range** shows a histogram and counts pixels with channels at either limit. Choose a target palette to check exact membership.
- **Palette inspector → Check against** previews a target palette. **Save palette PNG** preserves opacity and snaps visible colors to the nearest palette entry. **Soft proof** simulates coated or uncoated paper for preview only.
- **Share → Counted pattern** creates printable HTML for cross-stitch, beads and tiles. Choose up to 320 cells on the long side and 32 colors. Every sheet uses the same symbol key.

#### Playback and WebGPU

- **Settings → Performance → WebGPU acceleration** starts on in supported browsers. It can speed up compatible branches, masks and effects including Ordered, Pixelate, Gaussian Blur and Temporal Edge. The app checks speed and pixel accuracy before switching most filters. During playback it sends the current frame to the editor first, then runs one check at a time. Transparent pictures and unsupported settings keep the existing renderer. This preference stays in your browser.
- **Color halftone (RGB)**, **Anime Rim Light**, **Oil painting**, **Lenticular** and **Woodcut** can also use WebGPU. The checks wait for detail in the picture so a blank opening frame cannot hide color differences later in a clip. On software adapters, multi-step samples must match exactly.
- Ordered, Quantize, Halftone and Pixelate can match custom palettes of up to 256 colors on WebGPU. Large images can also use WebGPU for **Top N by frequency** palette extraction.
- Compatible video chains can send frames as browser images when that’s faster. The app skips this test on software adapters and stops early if transfers slow playback. Fixed a case where a transparent opening frame could prevent acceleration for the rest of a clip.
- Compatible spatial filters can now keep pixels on the GPU between passes during playback. The picker prepares selected built-in shaders while idle. Rapid still edits skip superseded results, and the filter brush uses smaller temporary masks.
- **View → Show filter timings** and **Quality → Frame profile** name the renderer that processed the frame. Labels start off and move below the filter name on narrow screens. Hover the dot beside a filter to see its timing with labels off. Filters that run together share a time and show **Grouped** on the other steps. Fixed JavaScript fallbacks being labeled as accelerated.

#### Editing and previews

- **Pin all previews** stays off by default. Use **View → Pin all previews** to see every step. During playback, Ditherer requests only the step images you hover, pin or compare. Stills keep full-size results for faster edits.
- Hold **Q** over a filter to see its input and output. Change the key under **Shortcuts**. **Quality** also reports dropped input frames during video playback.
- Fixed blank step previews after pausing a video. **Compare** waits for both sides of the same video frame and shows the grayscale input to the first filter when **Processing → Grayscale** is on.
- Turn on **Quality → Fast previews** to lower the resolution of slow filters while dragging sliders on stills. It shares the video Auto setting. Edits can reuse earlier results across branch splits and chain changes.
- **Looks**, **Explore filters**, slideshow previews and agent previews now follow your grayscale and gamma settings. A/B snapshots keep the settings they were captured with.
- Fixed Looks previews that ran a branch in sequence or ignored the saved look’s grayscale and gamma settings.

#### Color and export

- Turn on **Linear light** in a filter’s **Strength and mask** or a branch’s **Join** for brighter fades. It affects strength and soft mask edges. Mask selection and blend modes stay the same. Older links and projects keep their previous mixing behaviour.
- Brightness/Contrast, Grayscale, RGB Invert, Levels, Curves, Sepia and Posterize can share GPU passes on opaque frames during playback and previews. Automatic fusion keeps the original rounding. New Brightness/Contrast picks also enable **High precision** to retain fractions through compatible steps. Existing links keep their earlier settings.
- **Curves → Channel → Match reference image** saves three channel curves so a look can travel without the reference photo.
- Error diffusion filters now offer **OKLab diffusion** for fixed palettes and up to eight levels per channel. **Hold still areas** reduces video flicker and refreshes pixels gradually during slow fades. Both options start off.
- **Stable Dither** offers **Temporal noise** with blue noise and **Optical flow** for finer motion tracking. Both start off so existing looks keep their motion.
- **Processing → Grayscale** now uses the same brightness calculation as the Grayscale filter in the editor and exports. Existing pictures with both Grayscale and Gamma-correct on can look brighter or darker. Turn off Gamma-correct to use the earlier channel average. This also changes how other gamma-aware filters process the image.
- **Processing → Map wide gamut to sRGB** compresses highly saturated colours in a Display P3 still before the filters run. Use it on the original before cropping or resizing. It keeps your layers, and Undo restores the previous source. The picture stays unchanged when all its colours fit. It requires Display P3 canvas support.
- **Processing → Preserve hue in sRGB** offers perceptual mapping for wide-gamut stills. **Export → Image → PNG → Color profile** can embed an sRGB or Display P3 ICC profile for printing. Native-size stills can retain Display P3 colors through compatible color steps on supported browsers. Export labels show when layers, resizing or other effects require conversion from sRGB.
- **Export → Image → PNG → Color profile** adds 16-bit sRGB and 16-bit Rec. 2020 PQ. The HDR export maps SDR white to 203 nits. An 8-bit source retains its original precision.
- **Export → Video → Advanced settings** adds **Loop seam** for video files. Blend the end into the opening frame or play short silent exports forward and back. Ping-pong keeps up to 96 MiB or 1,200 frames for the return pass. Existing exports still use a cut.

#### Rendering fixes

- **Contour lines**, **Anime Tone Bands** and **Facet / Crystalize Grid** draw more consistent edges across devices. Switching renderers preserves finer details in **Bilateral blur**, **Anisotropic diffusion** and **Anime Ink Lines**.
- Fixed **Thermal camera**, **Lenticular** and **Anime Rim Light** sometimes sampling a neighboring pixel at a boundary. **Droste spiral** and **Polar transform** now have a stable center pixel.
- Fixed **Pixelate** shifting a column or row into a neighboring block at some image sizes. **Halftone** now rounds dot sizes consistently and samples the same pixels along cell edges.
- **CLAHE** now rounds brightness values halfway between levels consistently on the CPU and GPU. Some pixels near those boundaries may look slightly different in saved chains.
- Fixed fractional colors turning black or reusing a neighboring swatch during conversion. Lab palette matching now uses the same reference white for the source and palette.

#### Projects, editing and Live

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
