import { linearFloatToSrgb } from "@gyng/ditherer-filters";

// Display P3 and sRGB share a transfer curve and a D65 white point.
// Preserve the native browser conversion inside sRGB. Compress the excess
// toward neutral at constant linear luminance, rounding only at the end.
const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
// Reduce OKLab chroma along a fixed hue ray at constant perceptual lightness.
function perceptual(r: number, g: number, b: number, out: Uint8ClampedArray, i: number) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const light = Math.min(1, Math.max(0, 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s));
  let low = 0,
    high = 1,
    red = light ** 3,
    green = red,
    blue = red;
  for (let step = 0; step < 13; step++) {
    const t = (low + high) / 2;
    const x = (light + t * (l - light)) ** 3,
      y = (light + t * (m - light)) ** 3,
      z = (light + t * (s - light)) ** 3;
    const rr = 4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z;
    const gg = -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z;
    const bb = -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z;
    if (Math.min(rr, gg, bb) < 0 || Math.max(rr, gg, bb) > 1) high = t;
    else {
      low = t;
      red = rr;
      green = gg;
      blue = bb;
    }
  }
  out[i] = linearFloatToSrgb(red);
  out[i + 1] = linearFloatToSrgb(green);
  out[i + 2] = linearFloatToSrgb(blue);
}
export function mapP3Pixels(
  p3: ArrayLike<number>,
  out: Uint8ClampedArray,
  scale: 1 | 255,
  keepHue = false,
) {
  let mapped = 0;
  // Allow for readback quantization when a primary sits on the gamut boundary.
  const tolerance = scale === 1 ? 0.001 : 0.006;
  for (let i = 0; i < out.length; i += 4) {
    if (!out[i + 3]) continue;
    const x = decode(p3[i] / scale),
      y = decode(p3[i + 1] / scale),
      z = decode(p3[i + 2] / scale);
    const r = 1.224940176 * x - 0.224940176 * y;
    const g = -0.042056955 * x + 1.042056955 * y;
    const b = -0.019637555 * x - 0.078636046 * y + 1.098273601 * z;
    const low = Math.min(r, g, b),
      high = Math.max(r, g, b);
    if (low >= -tolerance && high <= 1 + tolerance) continue;
    if (keepHue) {
      perceptual(r, g, b, out, i);
      mapped++;
      continue;
    }
    const l = Math.max(0, Math.min(1, 0.22897456 * x + 0.69173852 * y + 0.07928692 * z));
    const k = Math.min(low < 0 ? l / (l - low) : 1, high > 1 ? (1 - l) / (high - l) : 1);
    out[i] = linearFloatToSrgb(l + (r - l) * k);
    out[i + 1] = linearFloatToSrgb(l + (g - l) * k);
    out[i + 2] = linearFloatToSrgb(l + (b - l) * k);
    mapped++;
  }
  return mapped;
}

export async function mapWideGamut(
  source: CanvasImageSource & { width: number; height: number },
  check: () => void,
  keepHue = false,
) {
  const { width, height } = source;
  const strip = document.createElement("canvas");
  strip.width = width;
  strip.height = Math.min(height, Math.max(1, Math.floor(262144 / width)));
  const settings = {
    willReadFrequently: true,
    colorSpace: "display-p3" as const,
    colorType: "float16" as const,
  };
  const p3 = strip.getContext("2d", settings as CanvasRenderingContext2DSettings);
  if (!p3 || p3.getContextAttributes?.().colorSpace !== "display-p3")
    throw new Error("This browser cannot read Display P3 images.");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const srgb = canvas.getContext("2d", { willReadFrequently: true });
  if (!srgb) throw new Error("Cannot create the sRGB picture.");
  srgb.drawImage(source, 0, 0);
  let count = 0;
  let floating = true;
  for (let y = 0; y < height; y += strip.height) {
    check();
    const h = Math.min(strip.height, height - y);
    p3.clearRect(0, 0, width, h);
    p3.drawImage(source, 0, y, width, h, 0, 0, width, h);
    const format = { colorSpace: "display-p3" as const, pixelFormat: "rgba-float16" as const };
    const wide = p3.getImageData(0, 0, width, h, format as ImageDataSettings);
    if (wide.colorSpace !== "display-p3") throw new Error("Display P3 readback is unavailable.");
    const pixels = srgb.getImageData(0, y, width, h);
    floating = wide.data.BYTES_PER_ELEMENT === 2;
    const n = mapP3Pixels(wide.data, pixels.data, floating ? 1 : 255, keepHue);
    if (n) srgb.putImageData(pixels, 0, y);
    count += n;
    if (y + h < height) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  check();
  return { canvas, count, floating };
}
