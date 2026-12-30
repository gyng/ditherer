//! How a dithered pixel becomes a color the output may use.
//!
//! The loops of the error diffusion kernels wait for each answer before they can
//! go on, so what counts here is the time to one answer. Every shortcut gives
//! exactly what the plain computation in `Matcher::exact` or `quant_levels_channel`
//! gives: a dither carries each difference on to the rest of the picture.

use crate::lanes::F4;
use crate::{
    linear_thresholds, oklab_from_f32, oklab_nearest, quant_levels_channel,
    rgb_to_hsv, rgba2lab_inline, srgb_to_lin_lut, PAL_MODE_HSV, PAL_MODE_LAB, PAL_MODE_LEVELS,
    PAL_MODE_OKLAB, PAL_MODE_RGB_APPROX,
};
use std::sync::{Mutex, OnceLock};

pub trait Quantizer {
    /// The nearest color, on the scale of the pixel, and its bytes with red lowest.
    fn snap(&mut self, pixel: F4) -> (F4, u32);

    /// Signed error to share with the pixels still to come.
    #[inline(always)]
    fn residual(&self, pixel: F4, color: F4) -> F4 { pixel.sub(color) }
}

/// A loop that is compiled once for each kind of quantizer.
pub trait WithQuantizer {
    fn run(self, quantizer: &mut impl Quantizer);
}

pub struct ColorChoice<'a> {
    pub mode: u32,
    pub levels: u32,
    pub palette: &'a [f64],
    pub white: [f64; 3],
    pub linearize: bool,
}

/// Picks the quantizer for these settings. Does nothing without any color to use.
pub fn with_quantizer(choice: &ColorChoice, task: impl WithQuantizer) {
    if choice.mode == PAL_MODE_LEVELS {
        let intervals = choice.levels.clamp(1, 256) - 1;
        if intervals <= 1 {
            // A single level has only black. Two levels split at the
            // sRGB midpoint, including when the error is kept in light.
            let (threshold, high) = if choice.linearize {
                (linear_thresholds()[127], 1.0)
            } else {
                (127.5, 255.0)
            };
            return task.run(&mut TwoLevels {
                threshold: F4::splat(threshold),
                high: F4::splat(if intervals == 0 { 0.0 } else { high }),
                high_byte: if intervals == 0 { 0 } else { u32::MAX },
            });
        }
        if !choice.linearize {
            // Round the spacing upward once, so that multiplying an integer
            // level never puts an exact half step below the tie. The total
            // f32 error is <0.0001 at 255, and every other result is at
            // least 1/510 away from a tie. Saves a division per pixel.
            let spacing = 255.0 / intervals as f64;
            let mut rounded = spacing as f32;
            if (rounded as f64) < spacing { rounded = rounded.next_up(); }
            return task.run(&mut SrgbLevels {
                intervals: F4::splat(intervals as f32),
                spacing: F4::splat(rounded),
            });
        }
        let steps = Steps::new(|byte| quant_levels_channel(byte, intervals));
        let count = steps.count;
        return if count <= 9 {
            let level = |i: usize| (F4::splat(steps.values[i]), F4::splat(steps.bytes[i] as f32));
            task.run(&mut FewLevels {
                lowest: level(0),
                above: (1..count).map(|i| (F4::splat(steps.next[i - 1]), level(i))).collect(),
            })
        } else {
            task.run(&mut LinearLevels(steps))
        };
    }
    if choice.mode > PAL_MODE_OKLAB || choice.palette.len() < 4 {
        return;
    }
    let mut colors = PaletteColors::new(choice);
    task.run(&mut colors);
    colors.matcher.keep();
}

/// Splits linear light from 0 to 1 at the places where its sRGB byte, or what is
/// made of that byte, changes.
///
/// The changes of the byte are at least 3.0e-4 apart and a bucket is 2.4e-4 wide,
/// so at most one is inside a bucket: the start of the bucket and one comparison
/// give the step.
struct Steps {
    start: [u8; Steps::BUCKETS],
    /// Where the step after this one begins.
    next: [f32; 256],
    bytes: [u8; 256],
    /// The bytes in linear light.
    values: [f32; 256],
    count: usize,
}

impl Steps {
    const BUCKETS: usize = 4096;

    fn new(byte_to_byte: impl Fn(u8) -> u8) -> Steps {
        let thresholds = linear_thresholds();
        let lut = srgb_to_lin_lut();
        let mut steps = Steps {
            start: [0; Steps::BUCKETS],
            next: [f32::INFINITY; 256],
            bytes: [byte_to_byte(0); 256],
            values: [0.0; 256],
            count: 0,
        };
        let mut last = 0;
        for byte in 1..=255u8 {
            let to = byte_to_byte(byte);
            if to != steps.bytes[last] {
                steps.next[last] = thresholds[byte as usize - 1];
                last += 1;
                steps.bytes[last..].fill(to);
            }
        }
        steps.count = last + 1;
        for (value, &byte) in steps.values.iter_mut().zip(&steps.bytes) {
            *value = lut[byte as usize];
        }
        let mut step = 0;
        for (bucket, start) in steps.start.iter_mut().enumerate() {
            while steps.next[step] <= bucket as f32 / Steps::BUCKETS as f32 {
                step += 1;
            }
            *start = step as u8;
        }
        steps
    }

    /// The steps of the channels at the start of their buckets: the right ones, or
    /// the ones before.
    #[inline(always)]
    fn about(&self, pixel: F4) -> [usize; 3] {
        pixel.mul(F4::splat(Steps::BUCKETS as f32)).to_whole(Steps::BUCKETS as u32 - 1)
            .map(|bucket| self.start[bucket] as usize)
    }

    #[inline(always)]
    fn at(&self, pixel: F4) -> [usize; 3] {
        let ([r, g, b], [x, y, z, _]) = (self.about(pixel), pixel.to_array());
        let exact = |step: usize, light: f32| (step + (light >= self.next[step]) as usize) & 255;
        [exact(r, x), exact(g, y), exact(b, z)]
    }
}

/// One threshold for each channel, as with the default of 2 levels.
struct TwoLevels {
    threshold: F4,
    high: F4,
    high_byte: u32,
}

impl Quantizer for TwoLevels {
    #[inline(always)]
    fn snap(&mut self, pixel: F4) -> (F4, u32) {
        let bright = pixel.ge(self.threshold);
        let mask = bright.to_bytes();
        (bright.select(self.high, F4::splat(0.0)), mask & self.high_byte)
    }
}

/// A comparison for each level, which up to about 8 of them is quicker than a table.
struct FewLevels {
    lowest: (F4, F4),
    /// Where a level starts, its value and its byte.
    above: Vec<(F4, (F4, F4))>,
}

impl Quantizer for FewLevels {
    #[inline(always)]
    fn snap(&mut self, pixel: F4) -> (F4, u32) {
        let (mut value, mut byte) = self.lowest;
        for (start, (this_value, this_byte)) in &self.above {
            let reached = pixel.ge(*start);
            value = reached.select(*this_value, value);
            byte = reached.select(*this_byte, byte);
        }
        (value, byte.to_bytes())
    }
}

struct LinearLevels(Steps);

impl Quantizer for LinearLevels {
    #[inline(always)]
    fn snap(&mut self, pixel: F4) -> (F4, u32) {
        let steps = &self.0;
        let [r, g, b] = steps.at(pixel);
        (
            F4::new(steps.values[r], steps.values[g], steps.values[b], 0.0),
            u32::from_le_bytes([steps.bytes[r], steps.bytes[g], steps.bytes[b], 0]),
        )
    }
}

/// Preserve fractional input, but spread error against an actual output
/// color. For example a 7-level palette ends at 255 even with temporal bleed.
struct SrgbLevels {
    intervals: F4,
    spacing: F4,
}

impl Quantizer for SrgbLevels {
    #[inline(always)]
    fn snap(&mut self, pixel: F4) -> (F4, u32) {
        let half = F4::splat(0.5);
        let full = F4::splat(255.0);
        let legal = pixel.max(F4::splat(0.0)).min(full);
        let level = legal.mul(self.intervals).div(full).add(half).floor();
        let value = level.mul(self.spacing).add(half).floor();
        (value, value.to_bytes())
    }
}

struct PaletteColors {
    matcher: Matcher,
    /// Only in linear light: pixels are matched by their sRGB bytes.
    steps: Option<Steps>,
    values: Vec<F4>,
    bytes: Vec<u32>,
}

impl PaletteColors {
    fn new(choice: &ColorChoice) -> PaletteColors {
        let matcher = Matcher::for_choice(choice);
        let lut = srgb_to_lin_lut();
        let value = |byte: u8| if choice.linearize { lut[byte as usize] } else { byte as f32 };
        PaletteColors {
            steps: choice.linearize.then(|| Steps::new(|byte| byte)),
            values: matcher.colors.iter()
                .map(|&[r, g, b]| F4::new(value(r), value(g), value(b), 0.0)).collect(),
            bytes: matcher.colors.iter()
                .map(|&[r, g, b]| u32::from_le_bytes([r, g, b, 0])).collect(),
            matcher,
        }
    }
}

impl Quantizer for PaletteColors {
    // A palette may have no ink that can absorb a channel's error. Limit
    // the residual to the largest possible one-pixel difference so a long
    // out-of-gamut region cannot erase a channel in the next one.
    #[inline(always)]
    fn residual(&self, pixel: F4, color: F4) -> F4 {
        let range = if self.steps.is_some() { 1.0 } else { 255.0 };
        pixel.sub(color).max(F4::splat(-range)).min(F4::splat(range))
    }

    #[inline(always)]
    fn snap(&mut self, pixel: F4) -> (F4, u32) {
        let nearest = match &self.steps {
            Some(steps) => self.matcher.nearest_in_cell(
                steps.about(pixel),
                || steps.at(pixel).map(|byte| byte as f32),
            ),
            None => {
                let [r, g, b, _] = pixel.to_array();
                let inside = |v: f32| (0.0..256.0).contains(&v);
                if inside(r) && inside(g) && inside(b) {
                    self.matcher.nearest_in_cell([r as usize, g as usize, b as usize], || [r, g, b])
                } else {
                    self.matcher.nearest([r, g, b])
                }
            }
        };
        (self.values[nearest], self.bytes[nearest])
    }
}

/// Finds the nearest palette color, the first of equal ones.
///
/// `exact` is the definition, and shares its arithmetic with the JS fallback. It
/// is slow, mostly from the powers and cube roots of Lab and OKLab. `nearest` first
/// measures with f32 and tables, and has the answer if one color is nearer than the
/// others by more than the error of that. Only close calls go on to `exact`.
///
/// Before that, `cells` knows the parts of the sRGB cube where all is nearest to one
/// color. This is one lookup, where a loop over the colors keeps the next pixel
/// waiting. The parts are filled in as they are needed, and kept for the next frame.
struct Matcher {
    mode: u32,
    white: [f64; 3],
    palette: Vec<f64>,
    /// `UNKNOWN`, `MIXED` or the color plus `FIRST_COLOR`, for each cell.
    cells: Vec<u16>,
    colors: Vec<[u8; 3]>,
    /// The colors in the space they are compared in.
    exact: Vec<[f64; 3]>,
    /// The same, four at a time. Unused places are very far away.
    rough: Vec<[F4; 3]>,
    /// The squared length of each color, where distances are straight lines.
    lengths: Vec<F4>,
    distances: Vec<F4>,
    tables: Option<&'static RoughTables>,
}

const UNKNOWN: u16 = 0;
const MIXED: u16 = 1;
const FIRST_COLOR: usize = 2;
/// How wide a cell is, in steps of a channel.
const CELL: usize = 8;
const CELLS: usize = 256 / CELL;

static LAST_MATCHER: Mutex<Option<Matcher>> = Mutex::new(None);

impl Matcher {
    fn for_choice(choice: &ColorChoice) -> Matcher {
        let last = LAST_MATCHER.lock().ok().and_then(|mut last| last.take());
        last.filter(|last| {
            last.mode == choice.mode && last.white == choice.white && last.palette == choice.palette
        })
        .unwrap_or_else(|| Matcher::new(choice.mode, choice.palette, choice.white))
    }

    /// The next frame has most likely the same palette.
    fn keep(self) {
        if let Ok(mut last) = LAST_MATCHER.lock() {
            *last = Some(self);
        }
    }

    fn new(mode: u32, palette: &[f64], white: [f64; 3]) -> Matcher {
        let colors: Vec<[u8; 3]> =
            palette.chunks_exact(4).map(|c| [c[0] as u8, c[1] as u8, c[2] as u8]).collect();
        let exact: Vec<[f64; 3]> = palette.chunks_exact(4)
            .map(|c| match mode {
                PAL_MODE_LAB => rgba2lab_inline(c[0], c[1], c[2], white[0], white[1], white[2]),
                PAL_MODE_HSV => rgb_to_hsv(c[0], c[1], c[2]),
                PAL_MODE_OKLAB => oklab_from_f32(c[0] as f32, c[1] as f32, c[2] as f32),
                _ => [c[0], c[1], c[2]].map(|v| v as u8 as f64),
            })
            .collect();
        let rough = exact.chunks(4)
            .map(|four| core::array::from_fn(|axis| {
                let at = |i: usize| four.get(i).map_or(1e15, |color| match (mode, axis) {
                    (PAL_MODE_HSV, 0) => color[0] / 180.0,
                    _ => color[axis],
                }) as f32;
                F4::new(at(0), at(1), at(2), at(3))
            }))
            .collect::<Vec<[F4; 3]>>();
        // The bend of Lab, in `fill_cell`, is only known for this white.
        let has_cells = palette.len() / 4 < u16::MAX as usize - FIRST_COLOR
            && match mode {
                PAL_MODE_LAB => white == [95.047, 100.0, 108.883],
                _ => true,
            };
        Matcher {
            mode,
            white,
            palette: palette.to_vec(),
            cells: vec![if has_cells { UNKNOWN } else { MIXED }; CELLS * CELLS * CELLS],
            distances: vec![F4::splat(0.0); rough.len()],
            lengths: exact.chunks(4)
                .map(|four| {
                    let at = |i: usize| four.get(i)
                        .map_or(1e30, |c| (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]) as f32);
                    F4::new(at(0), at(1), at(2), at(3))
                })
                .collect(),
            tables: matches!(mode, PAL_MODE_LAB | PAL_MODE_OKLAB).then(rough_tables),
            colors,
            exact,
            rough,
        }
    }

    /// `channels` give the cell. `color` is only asked for if that is not enough.
    #[inline(always)]
    fn nearest_in_cell(&mut self, channels: [usize; 3], color: impl Fn() -> [f32; 3]) -> usize {
        let [r, g, b] = channels.map(|channel| channel / CELL);
        let cell = (r * CELLS + g) * CELLS + b;
        let mut winner = self.cells[cell];
        if winner == UNKNOWN {
            winner = self.fill_cell([r, g, b]);
            self.cells[cell] = winner;
        }
        if winner == MIXED { self.nearest(color()) } else { winner as usize - FIRST_COLOR }
    }

    /// Whether one color is nearest to all of a cell, sides included.
    ///
    /// The places nearer to one color than to another are on one side of a plane, so
    /// it is enough to look at the corners, except in HSV. In Lab and OKLab the cell is bent, by up
    /// to `bend` from what lies between its corners, and so is the difference in
    /// `PAL_MODE_RGB_APPROX`, by up to 16.
    #[cold]
    #[inline(never)]
    fn fill_cell(&self, cell: [usize; 3]) -> u16 {
        // Hue has no value on the greys, and any value next to them.
        if self.mode == PAL_MODE_HSV && cell.iter().max() <= cell.iter().min().map(|low| low + 1).as_ref() {
            return MIXED;
        }
        let mut corners = [[0.0; 3]; 8];
        for (i, corner) in corners.iter_mut().enumerate() {
            let [r, g, b] =
                core::array::from_fn(|axis| ((cell[axis] + (i >> axis & 1)) * CELL) as f32);
            let Some(position) = self.rough_position(r, g, b) else { return MIXED };
            *corner = position.map(|v| v as f64);
        }
        let winner = match self.mode {
            PAL_MODE_HSV => self.winner_of_hsv(&corners),
            _ => self.winner_between(&corners, cell_bend(self.mode, cell)),
        };
        winner.map_or(MIXED, |winner| (winner + FIRST_COLOR) as u16)
    }

    fn winner_between(&self, corners: &[[f64; 3]; 8], bend: f64) -> Option<usize> {
        let first = self.lowest(|color| self.exact_distance(corners[0], color));
        let winner = self.exact[first];
        let alone = corners.iter().all(|corner| {
            let lowest = self.exact_distance(*corner, winner);
            self.exact.iter().enumerate().all(|(i, color)| {
                let apart = color.iter().zip(&winner)
                    .map(|(a, b)| (a - b) * (a - b)).sum::<f64>().sqrt();
                let room = match self.mode {
                    PAL_MODE_RGB_APPROX => 17.0,
                    _ => 2.0 * apart * bend + 1e-6,
                };
                i == first || self.exact_distance(*corner, *color) - lowest > room
            })
        });
        alone.then_some(first)
    }

    /// Hue, saturation and value each have their lowest and highest at a corner, as
    /// they only rise or only fall along each channel. So the cell is inside the box
    /// of those, and there each of the three parts of a distance can be judged alone.
    fn winner_of_hsv(&self, corners: &[[f64; 3]; 8]) -> Option<usize> {
        // In half turns. Hues are turned to be near the one of the first corner.
        let near = |hue: f64, to: f64| hue - ((hue - to) / 2.0).round() * 2.0;
        let range = |of: &dyn Fn(&[f64; 3]) -> f64| {
            corners.iter().map(of)
                .fold((f64::MAX, f64::MIN), |(low, high), v| (low.min(v), high.max(v)))
        };
        let hues = range(&|corner| near(corner[0], corners[0][0]));
        let (saturations, values) = (range(&|corner| corner[1]), range(&|corner| corner[2]));
        let middle = |(low, high): (f64, f64)| (low + high) / 2.0;
        let turned = |hue: f64, color: &[f64; 3]| near(hue - color[0] / 180.0, 0.0).powi(2);
        let first = self.lowest(|color| {
            turned(middle(hues), &color)
                + (middle(saturations) - color[1]).powi(2)
                + (middle(values) - color[2]).powi(2)
        });
        let winner = self.exact[first];
        // Where the hue is furthest from the winner, and its distance stops rising.
        let furthest = near(winner[0] / 180.0 + 1.0, middle(hues));
        // Not `clamp`, whose panic message brings 25 KB of number formatting.
        let furthest = furthest.max(hues.0).min(hues.1);
        let alone = self.exact.iter().enumerate().all(|(i, color)| {
            let hue = [hues.0, hues.1, furthest].map(|at| turned(at, color) - turned(at, &winner));
            let least = |(low, high): (f64, f64), axis: usize| {
                let behind = |at: f64| (at - color[axis]).powi(2) - (at - winner[axis]).powi(2);
                behind(low).min(behind(high))
            };
            let behind =
                hue[0].min(hue[1]).min(hue[2]) + least(saturations, 1) + least(values, 2);
            i == first || behind > 1e-5
        });
        alone.then_some(first)
    }

    #[inline(never)]
    fn nearest(&mut self, [r, g, b]: [f32; 3]) -> usize {
        // The rough way only pays off for slow conversions or many colors.
        if self.tables.is_none() && self.colors.len() <= 8 { return self.exact(r, g, b); }
        let Some([x, y, z]) = self.rough_position(r, g, b) else { return self.exact(r, g, b) };
        let (px, py, pz) = (F4::splat(x), F4::splat(y), F4::splat(z));
        let mut lowest = F4::splat(f32::INFINITY);
        for ((distance, [cx, cy, cz]), length) in
            self.distances.iter_mut().zip(&self.rough).zip(&self.lengths)
        {
            *distance = match self.mode {
                PAL_MODE_RGB_APPROX => {
                    let (dx, dy, dz) = (px.sub(*cx), py.sub(*cy), pz.sub(*cz));
                    let mean = px.add(*cx).mul(F4::splat(0.5 / 256.0));
                    let red = F4::splat(2.0).add(mean).mul(dx).mul(dx);
                    let green = F4::splat(4.0).mul(dy).mul(dy);
                    let blue = F4::splat(2.0 + 255.0 / 256.0).sub(mean).mul(dz).mul(dz);
                    red.add(green).add(blue)
                }
                PAL_MODE_HSV => {
                    let (dx, dy, dz) = (px.sub(*cx), py.sub(*cy), pz.sub(*cz));
                    let turn = dx.abs();
                    let dx = turn.min(F4::splat(2.0).sub(turn));
                    dx.mul(dx).add(dy.mul(dy)).add(dz.mul(dz))
                }
                // Without the length of the pixel, which is the same for each color
                // and would drown the rest when an error has grown large.
                _ => {
                    let along = px.mul(*cx).add(py.mul(*cy)).add(pz.mul(*cz));
                    length.sub(along.add(along))
                }
            };
            lowest = lowest.min(*distance);
        }
        let (room, share) = self.doubt(x.abs() + y.abs() + z.abs());
        let limit = lowest.lowest().mul(F4::splat(1.0 + share)).add(F4::splat(room));
        // Without a branch for each color, as which one is near is hard to foresee.
        let mut found = None;
        for (group, distances) in self.distances.chunks(16).enumerate() {
            let mut near = 0u64;
            for (four, distance) in distances.iter().enumerate() {
                near |= (limit.ge(*distance).to_bits() as u64) << (four * 4);
            }
            if near != 0 {
                if found.is_some() || near & (near - 1) != 0 { return self.exact(r, g, b); }
                found = Some(group * 64 + near.trailing_zeros() as usize);
            }
        }
        found.unwrap_or_else(|| self.exact(r, g, b))
    }

    /// How much further than the lowest a rough distance may be and still turn out to
    /// be the lowest: a fixed part, and a share of the lowest. `size` is the sum of the
    /// coordinates of the pixel.
    ///
    /// Several times what the rounding and the tables can do to a distance:
    /// `rough_distances_stay_within_the_doubt` measures it.
    #[inline(always)]
    fn doubt(&self, size: f32) -> (f32, f32) {
        match self.mode {
            PAL_MODE_LAB => (1.0 + size * 4e-3, 0.0),
            PAL_MODE_OKLAB => (2e-5 + size * 1e-4, 0.0),
            PAL_MODE_HSV => (1e-6, 2e-3),
            PAL_MODE_RGB_APPROX => (1e-3, 2e-4),
            _ => (0.1 + size * 1e-3, 0.0),
        }
    }

    /// Where the color is in the space of the palette, or None where the rough way
    /// is not good enough.
    #[inline(always)]
    fn rough_position(&self, r: f32, g: f32, b: f32) -> Option<[f32; 3]> {
        // Large channels of opposite signs that nearly cancel out leave mostly rounding.
        let cancels = |light: [f32; 3], sums: [f32; 3]| {
            light.iter().any(|&v| v < 0.0) && {
                let size = light.iter().map(|v| v.abs()).sum::<f32>();
                sums.iter().any(|v| v.abs() < size * 0.01)
            }
        };
        match (self.mode, self.tables) {
            (PAL_MODE_LAB, Some(tables)) => {
                let (r, g, b) = (tables.light(r), tables.light(g), tables.light(b));
                let [wx, wy, wz] = self.white.map(|v| (100.0 / v) as f32);
                let x = (r * 0.4124 + g * 0.3576 + b * 0.1805) * wx;
                let y = (r * 0.2126 + g * 0.7152 + b * 0.0722) * wy;
                let z = (r * 0.0193 + g * 0.1192 + b * 0.9505) * wz;
                if cancels([r, g, b], [x, y, z]) { return None; }
                let curve = |t: f32| {
                    if t > 0.008856 { tables.cube_root(t) } else { t * 7.787 + 16.0 / 116.0 }
                };
                let (x, y, z) = (curve(x), curve(y), curve(z));
                Some([116.0 * y - 16.0, 500.0 * (x - y), 200.0 * (y - z)])
            }
            (PAL_MODE_OKLAB, Some(tables)) => {
                let (r, g, b) = (tables.light(r), tables.light(g), tables.light(b));
                let l = 0.41222147 * r + 0.53633254 * g + 0.051445993 * b;
                let m = 0.2119035 * r + 0.6806995 * g + 0.10739696 * b;
                let s = 0.08830246 * r + 0.28171884 * g + 0.6299787 * b;
                if cancels([r, g, b], [l, m, s]) { return None; }
                let [l, m, s] = [l, m, s].map(|v| tables.cube_root(v));
                Some([
                    0.21045426 * l + 0.7936178 * m - 0.004072047 * s,
                    1.9779985 * l - 2.4285922 * m + 0.4505937 * s,
                    0.025904037 * l + 0.78277177 * m - 0.80867577 * s,
                ])
            }
            (PAL_MODE_HSV, _) => {
                let (min, max) = (r.min(g).min(b), r.max(g).max(b));
                // Saturation is not what it seems below zero.
                if !(min >= 0.0) { return None; }
                let delta = max - min;
                if delta == 0.0 { return Some([0.0, 0.0, max / 255.0]); }
                let sector = if r == max {
                    (g - b) / delta
                } else if g == max {
                    2.0 + (b - r) / delta
                } else {
                    4.0 + (r - g) / delta
                };
                let hue = sector / 3.0;
                Some([if hue < 0.0 { hue + 2.0 } else { hue }, delta / max, max / 255.0])
            }
            _ => Some([r, g, b]),
        }
    }

    #[inline(never)]
    fn exact(&self, r: f32, g: f32, b: f32) -> usize {
        // All in f64, as `colorDistance` in JS is: a last-bit difference flips any
        // pixel near the middle between two colors (docs/plan/059).
        let (sr, sg, sb) = (r as f64, g as f64, b as f64);
        let position = match self.mode {
            PAL_MODE_LAB => {
                rgba2lab_inline(sr, sg, sb, self.white[0], self.white[1], self.white[2])
            }
            PAL_MODE_HSV => rgb_to_hsv(sr, sg, sb),
            PAL_MODE_OKLAB => return oklab_nearest(oklab_from_f32(r, g, b), &self.exact),
            _ => [sr, sg, sb],
        };
        // A loop for each kind of distance, as that is known before the loop.
        match self.mode {
            PAL_MODE_RGB_APPROX => self.lowest(|color| self.exact_distance(position, color)),
            PAL_MODE_HSV => self.lowest(|color| self.exact_distance(position, color)),
            _ => self.lowest(|color| self.exact_distance(position, color)),
        }
    }

    #[inline(always)]
    fn lowest(&self, distance_to: impl Fn([f64; 3]) -> f64) -> usize {
        let mut best = 0;
        let mut best_distance = f64::MAX;
        for (i, color) in self.exact.iter().enumerate() {
            let distance = distance_to(*color);
            if distance < best_distance {
                best_distance = distance;
                best = i;
            }
        }
        best
    }

    #[inline(always)]
    fn exact_distance(&self, p: [f64; 3], c: [f64; 3]) -> f64 {
        let (dx, dy, dz) = (p[0] - c[0], p[1] - c[1], p[2] - c[2]);
        match self.mode {
            PAL_MODE_RGB_APPROX => {
                let mean = (p[0] + c[0]) / 2.0;
                (2.0 + mean / 256.0) * dx * dx
                    + 4.0 * dy * dy
                    + (2.0 + (255.0 - mean) / 256.0) * dz * dz
            }
            PAL_MODE_HSV => {
                let turn = dx.abs();
                let hue = turn.min(360.0 - turn) / 180.0;
                hue * hue + dy * dy + dz * dz
            }
            _ => dx * dx + dy * dy + dz * dz,
        }
    }
}

/// How far a color in a cell can be from where straight lines between the corners of
/// the cell put it, with room to spare. `cells_bend_less_than_they_are_given` checks.
fn cell_bend(mode: u32, cell: [usize; 3]) -> f64 {
    match mode {
        PAL_MODE_LAB => 0.6,
        PAL_MODE_OKLAB if cell.iter().sum::<usize>() < 4 => 0.06,
        PAL_MODE_OKLAB => 0.004,
        _ => 0.0,
    }
}

/// Straight lines between exact points of the curves of Lab and OKLab, for numbers
/// from 1 to 2, and what each power of two adds. So they work for any size, as
/// diffused error can lead far out of 0..=255.
struct RoughTables {
    /// To the power of 2.4, of sRGB.
    light: Power<{ 1 << 10 }>,
    cube_root: Power<{ 1 << 9 }>,
}

struct Power<const POINTS: usize> {
    /// The value, and how far it is to the next.
    curve: [[f32; 2]; POINTS],
    scale: [f32; 256],
}

impl<const POINTS: usize> Power<POINTS> {
    const SHIFT: u32 = 23 - POINTS.trailing_zeros();

    fn new(power: impl Fn(f64) -> f64) -> Self {
        let point = |i: usize| power(1.0 + i as f64 / POINTS as f64);
        Power {
            curve: core::array::from_fn(|i| [point(i) as f32, (point(i + 1) - point(i)) as f32]),
            scale: core::array::from_fn(|i| power(2f64.powi(i as i32 - 127)) as f32),
        }
    }

    /// `v` must not be negative.
    #[inline(always)]
    fn of(&self, v: f32) -> f32 {
        let bits = v.to_bits();
        let [value, rise] = self.curve[(bits >> Self::SHIFT) as usize % POINTS];
        let rest = (bits & ((1 << Self::SHIFT) - 1)) as f32 / (1u32 << Self::SHIFT) as f32;
        (value + rest * rise) * self.scale[(bits >> 23) as usize & 255]
    }
}

impl RoughTables {
    /// sRGB to linear light.
    #[inline(always)]
    fn light(&self, channel: f32) -> f32 {
        if channel > 0.04045 * 255.0 {
            self.light.of((channel + 0.055 * 255.0) * (1.0 / (1.055 * 255.0)))
        } else {
            channel * (1.0 / (12.92 * 255.0))
        }
    }

    #[inline(always)]
    fn cube_root(&self, v: f32) -> f32 {
        if v == 0.0 { 0.0 } else { self.cube_root.of(v.abs()).copysign(v) }
    }
}

fn rough_tables() -> &'static RoughTables {
    static TABLES: OnceLock<RoughTables> = OnceLock::new();
    TABLES.get_or_init(|| RoughTables {
        light: Power::new(|v| v.powf(2.4)),
        cube_root: Power::new(f64::cbrt),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::PAL_MODE_RGB;

    const WHITE: [f64; 3] = [95.047, 100.0, 108.883];
    const MODES: [u32; 5] =
        [PAL_MODE_RGB, PAL_MODE_RGB_APPROX, PAL_MODE_HSV, PAL_MODE_LAB, PAL_MODE_OKLAB];

    /// Repeatable numbers from 0 to 1.
    fn chance() -> impl FnMut() -> f64 {
        let mut state = 1u32;
        move || {
            state = state.wrapping_mul(1664525).wrapping_add(1013904223);
            (state >> 8) as f64 / (1 << 24) as f64
        }
    }

    /// Greys, colors of one hue, near and equal ones, and random ones.
    fn palettes() -> Vec<Vec<f64>> {
        let mut next = chance();
        let mut random = |count: usize| {
            (0..count * 4)
                .map(|i| if i % 4 == 3 { 255.0 } else { (next() * 256.0).floor() })
                .collect::<Vec<f64>>()
        };
        let of = |colors: &[[u8; 3]]| {
            colors.iter().flat_map(|c| [c[0] as f64, c[1] as f64, c[2] as f64, 255.0]).collect()
        };
        vec![
            of(&[[15, 56, 15], [48, 98, 48], [139, 172, 15], [155, 188, 15]]),
            of(&[[0, 0, 0], [85, 85, 85], [170, 170, 170], [255, 255, 255]]),
            of(&[[255, 0, 0], [255, 1, 0], [255, 0, 1], [0, 255, 255], [255, 0, 0], [0, 0, 0]]),
            random(1),
            random(16),
            random(70),
        ]
    }

    #[test]
    fn the_quick_ways_find_the_same_color_as_the_exact_one() {
        let mut next = chance();
        for palette in palettes() {
            for mode in MODES {
                let mut matcher = Matcher::new(mode, &palette, WHITE);
                let mut check = |color: [f32; 3], inside: bool| {
                    let expected = matcher.exact(color[0], color[1], color[2]);
                    assert_eq!(matcher.nearest(color), expected, "mode {mode}, {color:?}");
                    if inside {
                        let found = matcher.nearest_in_cell(color.map(|v| v as usize), || color);
                        assert_eq!(found, expected, "cell in mode {mode}, {color:?}");
                    }
                };
                for _ in 0..500 {
                    let wide = [next(), next(), next()].map(|v| (v * 1200.0 - 500.0) as f32);
                    let far = wide.map(|v| v * 1000.0);
                    let color = [next(), next(), next()].map(|v| (v * 255.99) as f32);
                    let grey = [color[0], color[0], color[0] + (next() * 3.0) as f32];
                    check(wide, false);
                    check(far, false);
                    check(color, true);
                    check(color.map(f32::floor), true);
                    check(grey.map(|v| v.min(255.0)), true);
                }
            }
        }
    }

    fn exact_position(mode: u32, [r, g, b]: [f32; 3]) -> [f64; 3] {
        match mode {
            PAL_MODE_LAB => {
                rgba2lab_inline(r as f64, g as f64, b as f64, WHITE[0], WHITE[1], WHITE[2])
            }
            _ => oklab_from_f32(r, g, b),
        }
    }

    #[test]
    fn rough_distances_stay_within_the_doubt() {
        let mut next = chance();
        // About the longest that a palette color can be.
        for (mode, reach) in [(PAL_MODE_LAB, [100.0, 128.0, 128.0]), (PAL_MODE_OKLAB, [1.0, 0.4, 0.4])] {
            let matcher = Matcher::new(mode, &[0.0, 0.0, 0.0, 255.0], WHITE);
            for i in 0..30_000 {
                let spread = [255.0, 900.0, 1e6][i % 3];
                let color = [next(), next(), next()]
                    .map(|v| (v * spread - if spread > 255.0 { spread / 2.0 } else { 0.0 }) as f32);
                let Some(rough) = matcher.rough_position(color[0], color[1], color[2]) else {
                    assert!(color.iter().any(|&v| v < 0.0), "mode {mode}, {color:?}");
                    continue;
                };
                let exact = exact_position(mode, color);
                let error: f64 =
                    (0..3).map(|i| 2.0 * reach[i] * (rough[i] as f64 - exact[i]).abs()).sum();
                let (room, _) = matcher.doubt(rough.iter().map(|v| v.abs()).sum());
                assert!(error * 3.0 < room as f64, "mode {mode}, {color:?}: {error} of {room}");
            }
        }
    }

    #[test]
    fn cells_bend_less_than_they_are_given() {
        for mode in [PAL_MODE_LAB, PAL_MODE_OKLAB] {
            for cell in 0..CELLS * CELLS * CELLS {
                let cell = [cell / CELLS / CELLS, cell / CELLS % CELLS, cell % CELLS];
                // `step` counts from one corner to the other in fourths.
                let position = |step: [usize; 3]| {
                    exact_position(mode, core::array::from_fn(|axis| {
                        (cell[axis] * CELL + step[axis] * CELL / 4) as f32
                    }))
                };
                let corners: [[f64; 3]; 8] =
                    core::array::from_fn(|i| position([0, 1, 2].map(|axis| (i >> axis & 1) * 4)));
                for step in [[2, 2, 2], [2, 0, 0], [0, 2, 0], [0, 0, 2], [1, 1, 1], [2, 2, 0]] {
                    let found = position(step);
                    let off = (0..3).map(|axis| {
                        let between: f64 = (0..8).map(|i| {
                            (0..3).map(|a| {
                                let share = step[a] as f64 / 4.0;
                                if i >> a & 1 == 1 { share } else { 1.0 - share }
                            }).product::<f64>() * corners[i][axis]
                        }).sum();
                        (found[axis] - between).powi(2)
                    }).sum::<f64>().sqrt();
                    assert!(off < cell_bend(mode, cell), "mode {mode}, {cell:?}, {step:?}: {off}");
                }
            }
        }
    }

    #[test]
    fn linear_steps_change_at_the_thresholds() {
        let steps = Steps::new(|byte| byte);
        for (byte, &threshold) in linear_thresholds().iter().enumerate() {
            let below = f32::from_bits(threshold.to_bits() - 1);
            assert_eq!(steps.at(F4::new(below, threshold, 0.0, 0.0)), [byte, byte + 1, 0]);
        }
        assert_eq!(steps.at(F4::new(-3.0, 1.0, 7.0, 0.0)), [0, 255, 255]);
    }
}
