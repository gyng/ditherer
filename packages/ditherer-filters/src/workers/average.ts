// The worker returns a portable Float32 history after both GPU and canvas
// draws. Calibration must leave the prior average intact for the other draw.
export function updateAverage(input: Uint8ClampedArray, previous?: ArrayBuffer, preserve = false) {
  if (previous?.byteLength !== input.length * Float32Array.BYTES_PER_ELEMENT)
    return new Float32Array(input).buffer;
  const source = new Float32Array(previous);
  const next = preserve ? new Float32Array(source.length) : source;
  for (let i = 0; i < next.length; i++) next[i] = 0.9 * source[i] + 0.1 * input[i];
  return next.buffer;
}
