# 179. Do the simulations behave like the real devices?

Check every filter in Simulate against how the device, film or print works, from
published sources where there are any. Fix or rebuild what is wrong, add what is
missing, and list what could be retired. Nothing leaves the picker without a
decision, and retired filters must still open in saved work.

## Method

- Name the traits that define the device and find a source for each.
- Test each trait with a known signal, not by comparing renderers.
- Compare WebGL with WebGPU over several frames where there is history.
- Contracts are in `src/gl-smoke/contracts/device*.ts`.

## Tubes

- Each scanline of **CRT emulation** and **Scanline** carries one row of the
  signal. Its spot is a Gaussian that grows with the current and keeps its light.
- The raster and interlace follow the curvature. The mask belongs to the glass.
- **Vintage TV** makes up for the light lost between lines. In PAL a phase error
  weakens color, in NTSC it turns the hue.
- **Phosphor decay** has the slow tail of P22 green and blue.
- Not modeled: the phosphor primaries and the bandwidth of the signal.

## New

Autochrome, Wet Plate, Two-Color Cinema, Storage Tube, Event Camera, Satellite
Radar, Film Stock and CCD Camera.

- **Film Stock** gives density from a curve per stock and keeps middle gray. The
  spread of the grain follows granularity through a 0.048 mm hole and the size of
  the film (Selwyn's law). Tri-X 400 (17) and Kodachrome 64 (10) are from Kodak.
  The others, the curves and the colors are estimates.
- **CCD Camera** counts electrons behind a Bayer filter, clips, then smooths
  color and sharpens as the camera would. The size of the well, the noise and the
  strength of the smear are estimates. No datasheet with figures was found.

## Reviewed groups

- **Screens**: 20 filters, 11 changed. **Print and instruments**: 23, 11 changed.
  **Cameras and film**: 21, 16 changed. **Video**: 14, 12 changed.
- Loose effects stay as they are: Film burn, Light leak, Slide Projector, Hologram,
  Vector Display, Ink Bleed, Paper Texture. Their descriptions claim no accuracy.
- No source found: Bokeh, Digicam Flash, Polaroid densities, Nokia colors, Kaleido
  filter strength, split-flap and flip-dot speeds.

## Tape formats

**VHS / NTSC** models the composite signal, the tape and the decoder, so the formats
are there. Each scales the bands of VHS SP by its rated lines of resolution.

- Sources: [Sencore on VCR formats](https://xdevs.com/doc/Sencore/Sencore_Tech_Tips/TT189p%20-%20Comparison%20Of%20VCR%20Formats.pdf),
  [Betamax](https://en.wikipedia.org/wiki/Betamax), [a U-matic deck](https://umatic.palsite.com/vo5800spec.shtml),
  [LaserDisc](https://en.wikipedia.org/wiki/LaserDisc) and, for noise, [a personal page](https://modeemi.cs.tut.fi/~leopold/AV/VideoFormats.html).
- No ratings were found for LP and EP. Their noise is estimated from the width of
  their tracks, 3 and 4.8 dB over SP.
- Estimates: dropout rates, the loss of each copy and the head switch of 8 mm tape.
- Hi8 uses the luma band of S-VHS. Not compared with captures from real decks.
- **VHS emulation** stays, as only it has flagging, bounce and ghosting.

## WebGPU

Every new or changed filter has a WebGPU version. Filters that read one earlier
frame share their GLSL (`gpu/historyEffects.ts`). Rolling Shutter searches for motion
and Wavelet Codec runs its transform in compute passes.

## Retired

The two-color **Risograph** is archived as **Risograph (legacy)**: it prints white
paper pink, and the multi-layer one, now shown as **Risograph**, covers it with two layers, apart from ink bleed and
threshold. Saved work still opens with it.

## 3D and optics

The filters that only had draw checks now have known answers: 16 in
`known3dOptics.ts` (Snell, Schwarzschild deflection, film interference, Beer-Lambert,
Perona-Malik) and 11 in `known3dScenes.ts` (an independent ray tracer for the diorama,
projected columns, escape times). 20 of the 27 had defects. Known limits: thin film is
two-beam interference, the prism spreads colors about 20 times wider than glass, and the
edge of the black hole aliases within a few pixels.

## Categories

There are 14. Simulate held 96 filters, now in Screens & TV, Cameras & Imaging, Print &
Paper and Nature & Materials. Advanced held 58 unrelated ones and keeps the frequency,
generative and code filters. The rest are in 3D & Light and Motion & Time, which also
takes filters from Stylize, Color and Distort. Stylize gave its paintings and
drawings to Paint & Drawing, and its prints and crafts to the groups they imitate. Categories are not saved, so links and
looks are not affected.

## IDs

Every filter in the catalog and every look has an `id` which never changes. Links, saved looks, projects,
favorites, recents, pins, MIDI links, Live pads and setlists, thumbnails and agent tools use it. A saved step has it as
`f`, beside `n`, the name that the filter runs by. Older work without `f` opens by its names. `src/utils/filterIds.ts` has the names that
went to another filter. Saved looks and palettes still go by the name that a person gave them. Live and MIDI data
from before is not converted.
