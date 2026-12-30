# 177. Known answers for the remaining filters, and cameras

## Known answers

[173](173-filter-contracts.md) covered about 45 filters. This checks the 136
that had no test against an independent answer, including the artistic ones.
Filters with no single right look are tested on what their name and settings
promise. Fix a defect even where the default look changes, if the result is
measurably more correct. Leave matters of taste.

The checks are in `src/gl-smoke/contracts/known*.ts`, one file for each family,
and run in the WebGL gate. Each fix has a check that failed on the old code.

Left as they are:

- **POV Bands above 720p** shows fewer moments than set. The strips need about
  83 MB at 1080p, over the 40 MB limit.
- **Temporal AA** lets a flicker of one level through when a video repeats
  each frame, as a repeated frame looks like a still.
- **FFT Log-Polar** reads one bin for each pixel, so it can skip some.
- **Cluster Quantize** is 1 to 2 levels dark with the default cohesion, as pixels
  copy their neighbors.
- **Palettes over a renderer's limit** (256 colors for Ordered and Stable Dither,
  64 for N-Candidate) can lose a rare color.
- **Anaglyph and Anime Ink Lines** draw a false border without WebGL.
- **Temporal Relief** may be lit from the opposite side. Read, not tested.

## Cameras

Dragging with the right button turns the camera of a 3D filter. The selected
filter goes first, then the last one in the chain that is on. A filter declares
its two settings as `camera`, so the interface has no list of filters.

- A press without a drag still opens the menu. macOS and Linux ask for it on
  the way down, so it waits until the button comes up.
- The sliders remain for the keyboard and touch. A setting with keyframes gets
  one where the video was when the drag began.
- Luminance Caverns, Portal Hall, Raymarched Maze, Volumetric Cloud Sculpture
  and Path-Traced Diorama gain **Yaw** and **Pitch**. Zero is the old view.
- The diorama starts its average again when the camera moves.

## Balls and cubes

Path-Traced Diorama can hold up to eight balls and cubes. The default stays at
none, so saved looks keep their picture. The picker sets six for a new one.
