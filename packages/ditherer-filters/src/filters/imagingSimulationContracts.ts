const finite = (value: number, fallback = 0): number => (Number.isFinite(value) ? value : fallback);

const clamp01 = (value: number): number => Math.max(0, Math.min(1, finite(value)));

/** Bounded visible-luminance response used as an image-intensifier proxy. */
export const nightVisionIntensifierResponse = (luminance: number, gain: number): number => {
  const signal = clamp01(luminance);
  const multiplier = Math.max(1, Math.min(8, finite(gain, 1)));
  return clamp01(1 - Math.exp(-signal * multiplier));
};

/** Absolute noise amplitude: equivalent-background floor plus shot noise. */
export const nightVisionNoiseAmplitude = (amplifiedSignal: number, grain: number): number => {
  const amount = clamp01(grain);
  const signal = clamp01(amplifiedSignal);
  return Math.min(0.25, amount * (0.018 + 0.19 * Math.sqrt(signal)));
};

// Ultrasound. Echo strengths are amplitudes, 1 being a full reflection.

/** Tissue scatters 45 dB below a mirror where the picture is black, 15 dB where it is white. */
export const ultrasoundTissueEcho = (luminance: number, lossDb = 0): number =>
  10 ** ((-45 + 30 * clamp01(luminance) - Math.max(0, finite(lossDb))) / 20);

/** An even boundary returns to the probe only the part of its slope that faces the beam. */
export const ultrasoundBoundaryEcho = (
  slopeX: number,
  slopeY: number,
  beamX: number,
  beamY: number,
): number => {
  const facing = finite(slopeX) * finite(beamX) + finite(slopeY) * finite(beamY);
  const echo = (facing * facing) / Math.max(Math.hypot(finite(slopeX), finite(slopeY)), 1e-4);
  // The noise of a photograph is not a boundary.
  return Math.max(0, echo - 0.015);
};

/** What is left of the loss over depth, in dB, after time gain. */
export const ultrasoundDepthLoss = (depth: number): number => 8 * clamp01(depth);

/** A scan is shown over 60 dB, in equal steps of loudness. */
export const ultrasoundDisplayLevel = (echo: number): number =>
  clamp01(1 + Math.log(Math.max(finite(echo), 1e-6)) / Math.log(1000));
