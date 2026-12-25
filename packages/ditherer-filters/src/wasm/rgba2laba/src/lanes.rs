//! Four f32 lanes that work as one value: red, green, blue and a spare.
//!
//! SIMD in WASM and a plain array elsewhere, so that `cargo test` runs the same
//! code. Each lane rounds as a scalar f32 does. Nothing here fuses or reorders.

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
mod imp {
    use core::arch::wasm32::*;

    #[derive(Clone, Copy)]
    #[repr(transparent)]
    pub struct F4(v128);
    #[derive(Clone, Copy)]
    pub struct Mask(v128);

    impl F4 {
        #[inline(always)] pub fn new(a: f32, b: f32, c: f32, d: f32) -> F4 { F4(f32x4(a, b, c, d)) }
        #[inline(always)] pub fn splat(v: f32) -> F4 { F4(f32x4_splat(v)) }
        #[inline(always)] pub fn add(self, o: F4) -> F4 { F4(f32x4_add(self.0, o.0)) }
        #[inline(always)] pub fn sub(self, o: F4) -> F4 { F4(f32x4_sub(self.0, o.0)) }
        #[inline(always)] pub fn mul(self, o: F4) -> F4 { F4(f32x4_mul(self.0, o.0)) }
        #[inline(always)] pub fn div(self, o: F4) -> F4 { F4(f32x4_div(self.0, o.0)) }
        #[inline(always)] pub fn min(self, o: F4) -> F4 { F4(f32x4_pmin(self.0, o.0)) }
        #[inline(always)] pub fn max(self, o: F4) -> F4 { F4(f32x4_pmax(self.0, o.0)) }
        #[inline(always)] pub fn abs(self) -> F4 { F4(f32x4_abs(self.0)) }
        #[inline(always)] pub fn floor(self) -> F4 { F4(f32x4_floor(self.0)) }
        #[inline(always)] pub fn ge(self, o: F4) -> Mask { Mask(f32x4_ge(self.0, o.0)) }
        /// The lowest lane, in all lanes.
        #[inline(always)] pub fn lowest(self) -> F4 {
            let half = self.min(F4(i32x4_shuffle::<2, 3, 0, 1>(self.0, self.0)));
            half.min(F4(i32x4_shuffle::<1, 0, 3, 2>(half.0, half.0)))
        }
        #[inline(always)] pub fn spare(self) -> f32 { f32x4_extract_lane::<3>(self.0) }
        #[inline(always)] pub fn without_spare(self) -> F4 { F4(f32x4_replace_lane::<3>(self.0, 0.0)) }
        #[inline(always)] pub fn to_array(self) -> [f32; 4] {
            [
                f32x4_extract_lane::<0>(self.0),
                f32x4_extract_lane::<1>(self.0),
                f32x4_extract_lane::<2>(self.0),
                f32x4_extract_lane::<3>(self.0),
            ]
        }
        /// The first three lanes cut to whole numbers from 0 to `most`.
        #[inline(always)] pub fn to_whole(self, most: u32) -> [usize; 3] {
            let whole = u32x4_min(u32x4_trunc_sat_f32x4(self.0), u32x4_splat(most));
            [
                u32x4_extract_lane::<0>(whole) as usize,
                u32x4_extract_lane::<1>(whole) as usize,
                u32x4_extract_lane::<2>(whole) as usize,
            ]
        }
        /// Each lane cut to a whole number in 0..=255, the first in the low byte.
        #[inline(always)] pub fn to_bytes(self) -> u32 {
            let whole = i32x4_trunc_sat_f32x4(self.0);
            let half = i16x8_narrow_i32x4(whole, whole);
            u32x4_extract_lane::<0>(u8x16_narrow_i16x8(half, half))
        }
    }

    impl Mask {
        #[inline(always)] pub fn select(self, yes: F4, no: F4) -> F4 {
            F4(v128_bitselect(yes.0, no.0, self.0))
        }
        /// 0xff for each lane that is set, the first in the low byte.
        #[inline(always)] pub fn to_bytes(self) -> u32 {
            let half = i16x8_narrow_i32x4(self.0, self.0);
            u32x4_extract_lane::<0>(i8x16_narrow_i16x8(half, half))
        }
        /// One bit for each lane, the first in the lowest.
        #[inline(always)] pub fn to_bits(self) -> u32 { i32x4_bitmask(self.0) as u32 }
    }
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
mod imp {
    #[derive(Clone, Copy)]
    pub struct F4([f32; 4]);
    #[derive(Clone, Copy)]
    pub struct Mask([bool; 4]);

    impl F4 {
        #[inline(always)] fn zip(self, o: F4, f: impl Fn(f32, f32) -> f32) -> F4 {
            F4(core::array::from_fn(|i| f(self.0[i], o.0[i])))
        }
        #[inline(always)] pub fn new(a: f32, b: f32, c: f32, d: f32) -> F4 { F4([a, b, c, d]) }
        #[inline(always)] pub fn splat(v: f32) -> F4 { F4([v; 4]) }
        #[inline(always)] pub fn add(self, o: F4) -> F4 { self.zip(o, |a, b| a + b) }
        #[inline(always)] pub fn sub(self, o: F4) -> F4 { self.zip(o, |a, b| a - b) }
        #[inline(always)] pub fn mul(self, o: F4) -> F4 { self.zip(o, |a, b| a * b) }
        #[inline(always)] pub fn div(self, o: F4) -> F4 { self.zip(o, |a, b| a / b) }
        #[inline(always)] pub fn min(self, o: F4) -> F4 { self.zip(o, |a, b| if b < a { b } else { a }) }
        #[inline(always)] pub fn max(self, o: F4) -> F4 { self.zip(o, |a, b| if a < b { b } else { a }) }
        #[inline(always)] pub fn abs(self) -> F4 { F4(self.0.map(f32::abs)) }
        #[inline(always)] pub fn floor(self) -> F4 { F4(self.0.map(f32::floor)) }
        #[inline(always)] pub fn ge(self, o: F4) -> Mask {
            Mask(core::array::from_fn(|i| self.0[i] >= o.0[i]))
        }
        /// The lowest lane, in all lanes.
        #[inline(always)] pub fn lowest(self) -> F4 {
            F4::splat(self.0.iter().fold(f32::INFINITY, |low, &v| if v < low { v } else { low }))
        }
        #[inline(always)] pub fn spare(self) -> f32 { self.0[3] }
        #[inline(always)] pub fn without_spare(self) -> F4 { F4([self.0[0], self.0[1], self.0[2], 0.0]) }
        #[inline(always)] pub fn to_array(self) -> [f32; 4] { self.0 }
        /// The first three lanes cut to whole numbers from 0 to `most`.
        #[inline(always)] pub fn to_whole(self, most: u32) -> [usize; 3] {
            core::array::from_fn(|i| (self.0[i] as u32).min(most) as usize)
        }
        /// Each lane cut to a whole number in 0..=255, the first in the low byte.
        #[inline(always)] pub fn to_bytes(self) -> u32 {
            u32::from_le_bytes(self.0.map(|v| v as u8))
        }
    }

    impl Mask {
        #[inline(always)] pub fn select(self, yes: F4, no: F4) -> F4 {
            F4(core::array::from_fn(|i| if self.0[i] { yes.0[i] } else { no.0[i] }))
        }
        /// 0xff for each lane that is set, the first in the low byte.
        #[inline(always)] pub fn to_bytes(self) -> u32 {
            u32::from_le_bytes(self.0.map(|set| if set { 255 } else { 0 }))
        }
        /// One bit for each lane, the first in the lowest.
        #[inline(always)] pub fn to_bits(self) -> u32 {
            self.0.iter().enumerate().map(|(i, &set)| (set as u32) << i).sum()
        }
    }
}

pub use imp::F4;
