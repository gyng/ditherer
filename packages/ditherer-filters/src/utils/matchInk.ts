import { HSV_NEAREST, LAB_NEAREST, OKLAB_NEAREST, RGB_APPROX } from "../constants/color";
import { user } from "../palettes/index";
import { rgba2laba, rgba2oklaba, rgba2hsva } from "./index";

// A scan has to decide on an ink before it can visit the next pixel.
// Compute the swatch coordinates once per scan and the query once per
// pixel. A full color-space conversion inside the search stalls playback.
export function matchInk(colors: number[][], metric = user.options.colorDistanceAlgorithm) {
  const coordinates = (c: number[]) => {
    if (metric === LAB_NEAREST) return rgba2laba(c);
    if (metric === OKLAB_NEAREST) return rgba2oklaba(c);
    if (metric === HSV_NEAREST) return rgba2hsva(c);
    return c;
  };
  const points = colors.map(coordinates);
  return (rgb: number[]) => {
    const q = coordinates(rgb);
    let best = Infinity,
      choice = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      let x = q[0] - p[0];
      const y = q[1] - p[1],
        z = q[2] - p[2];
      if (metric === HSV_NEAREST) x = Math.min(Math.abs(x), 360 - Math.abs(x)) / 180;
      let distance;
      if (metric === RGB_APPROX) {
        const red = (q[0] + p[0]) / 2;
        distance = (2 + red / 256) * x ** 2 + 4 * y ** 2 + (2 + (255 - red) / 256) * z ** 2;
      } else distance = x * x + y * y + z * z;
      if (distance < best) {
        best = distance;
        choice = i;
      }
    }
    return colors[choice];
  };
}
