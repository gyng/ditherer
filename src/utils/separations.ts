/**
 * Splits a picture into plates for printing, one for each ink. A plate says how much of its
 * ink lies on every pixel. Screen printing and risographs take one color at a time.
 */
export type Rgb = [number, number, number];
export type Plate = {
  name: string;
  color: Rgb;
  /** From 0, bare paper, to 255. */
  ink: Uint8ClampedArray;
};
type Picture = Pick<ImageData, "data" | "width" | "height">;

export const hexOf = (color: Rgb) =>
  color.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("");
const lightness = ([red, green, blue]: Rgb) => red * 0.299 + green * 0.587 + blue * 0.114;
/** Colors as an eye tells them apart, roughly. */
const distance = (one: Rgb, other: Rgb) => {
  const [red, green, blue] = [one[0] - other[0], one[1] - other[1], one[2] - other[2]];
  return red * red * 0.3 + green * green * 0.59 + blue * blue * 0.11;
};
const nearest = (colors: Rgb[], color: Rgb) => {
  let best = 0;
  let least = Infinity;
  for (let index = 0; index < colors.length; index += 1) {
    const far = distance(colors[index], color);
    if (far < least) [best, least] = [index, far];
  }
  return best;
};

/** What shows on white paper where the picture is see-through. */
const onPaper = ({ data }: Picture, at: number): Rgb => {
  const cover = data[at + 3] / 255;
  return [0, 1, 2].map((part) => Math.round(data[at + part] * cover + 255 * (1 - cover))) as Rgb;
};

/** How often each color comes, exactly or, with very many, by groups of close ones. */
const countColors = (picture: Picture) => {
  const count = (keep: number) => {
    const found = new Map<number, [number, number, number, number]>();
    for (let at = 0; at < picture.data.length; at += 4) {
      const [red, green, blue] = onPaper(picture, at);
      const key = ((red & keep) << 16) | ((green & keep) << 8) | (blue & keep);
      const sum = found.get(key);
      if (sum) {
        sum[0] += red;
        sum[1] += green;
        sum[2] += blue;
        sum[3] += 1;
      } else {
        found.set(key, [red, green, blue, 1]);
        if (keep === 255 && found.size > 4096) return null;
      }
    }
    return [...found.values()].map(([red, green, blue, times]) => ({
      color: [red / times, green / times, blue / times] as Rgb,
      times,
    }));
  };
  return count(255) ?? count(248) ?? [];
};

/** The colors of a picture, or those that stand best for them. The lightest is first. */
export const inksOf = (picture: Picture, most: number): Rgb[] => {
  const colors = countColors(picture).sort((one, other) => other.times - one.times);
  let inks = colors.slice(0, most).map(({ color }) => color);
  if (colors.length > most) {
    // Each next one is the most common of those that are far from what there is.
    inks = [colors[0].color];
    while (inks.length < most) {
      let best = colors[0];
      let score = -1;
      for (const one of colors) {
        const far = distance(inks[nearest(inks, one.color)], one.color) * Math.sqrt(one.times);
        if (far > score) [best, score] = [one, far];
      }
      inks.push(best.color);
    }
    for (let round = 0; round < 8; round += 1) {
      const sums = inks.map(() => [0, 0, 0, 0]);
      for (const { color, times } of colors) {
        const sum = sums[nearest(inks, color)];
        for (let part = 0; part < 3; part += 1) sum[part] += color[part] * times;
        sum[3] += times;
      }
      inks = inks.map((ink, index) => {
        const [red, green, blue, times] = sums[index];
        return times ? [red / times, green / times, blue / times] : ink;
      });
    }
  }
  return inks
    .map((ink) => ink.map(Math.round) as Rgb)
    .sort((one, other) => lightness(other) - lightness(one));
};

/** Every pixel on the plate of the nearest ink. */
export const spotPlates = (picture: Picture, inks: Rgb[]): Plate[] => {
  const size = picture.width * picture.height;
  const plates = inks.map((color) => ({
    name: `#${hexOf(color)}`,
    color,
    ink: new Uint8ClampedArray(size),
  }));
  const known = new Map<number, number>();
  for (let index = 0; index < size; index += 1) {
    const color = onPaper(picture, index * 4);
    const key = (color[0] << 16) | (color[1] << 8) | color[2];
    let ink = known.get(key);
    if (ink === undefined) known.set(key, (ink = nearest(inks, color)));
    if (plates[ink]) plates[ink].ink[index] = 255;
  }
  return plates;
};

const PROCESS: { name: string; color: Rgb; angle: number }[] = [
  { name: "Cyan", color: [0, 158, 224], angle: 15 },
  { name: "Magenta", color: [226, 0, 122], angle: 75 },
  { name: "Yellow", color: [255, 237, 0], angle: 0 },
  { name: "Black", color: [0, 0, 0], angle: 45 },
];
export const processPlates = (picture: Picture): Plate[] => {
  const size = picture.width * picture.height;
  const plates = PROCESS.map(({ name, color }) => ({
    name,
    color,
    ink: new Uint8ClampedArray(size),
  }));
  for (let index = 0; index < size; index += 1) {
    const color = onPaper(picture, index * 4);
    const light = Math.max(...color);
    for (let part = 0; part < 3; part += 1)
      plates[part].ink[index] = light === 0 ? 0 : ((light - color[part]) / light) * 255;
    plates[3].ink[index] = 255 - light;
  }
  return plates;
};

/** Round dots that grow with the ink, in rows at an angle so that plates do not beat. */
export const dotted = (
  { ink, name }: Plate,
  width: number,
  height: number,
  cell: number,
): Uint8ClampedArray => {
  const turn = ((PROCESS.find((one) => one.name === name)?.angle ?? 45) * Math.PI) / 180;
  const [along, across] = [Math.cos(turn), Math.sin(turn)];
  const wave = (Math.PI * 2) / cell;
  // The share of a cell that is below each height of the wave, so that tones stay as they are.
  const heights: number[] = [];
  for (let x = 0; x < 32; x += 1)
    for (let y = 0; y < 32; y += 1)
      heights.push(Math.cos((x / 32) * Math.PI * 2) + Math.cos((y / 32) * Math.PI * 2));
  heights.sort((one, other) => other - one);
  const limits = Array.from({ length: 256 }, (_, tone) =>
    tone === 0 ? Infinity : heights[Math.min(1023, Math.ceil((tone / 255) * 1024) - 1)],
  );
  const dots = new Uint8ClampedArray(ink.length);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      const hill =
        Math.cos((x * along + y * across) * wave) + Math.cos((y * along - x * across) * wave);
      if (hill >= limits[ink[at]]) dots[at] = 255;
    }
  return dots;
};

/** The plates on top of each other. Ink lets light through to the ink below it. */
export const printed = (plates: Plate[], width: number, height: number) => {
  const image = new ImageData(width, height);
  image.data.fill(255);
  for (const { color, ink } of plates)
    for (let index = 0; index < ink.length; index += 1) {
      if (ink[index] === 0) continue;
      const cover = ink[index] / 255;
      for (let part = 0; part < 3; part += 1)
        image.data[index * 4 + part] *= 1 - cover * (1 - color[part] / 255);
    }
  return image;
};

/** Each pixel as a block of them. */
export const enlarge = (
  ink: Uint8ClampedArray,
  width: number,
  height: number,
  times: number,
): Uint8ClampedArray => {
  if (times === 1) return ink;
  const large = new Uint8ClampedArray(ink.length * times * times);
  for (let y = 0; y < height * times; y += 1) {
    const row = Math.floor(y / times) * width;
    for (let x = 0; x < width * times; x += 1)
      large[y * width * times + x] = ink[row + Math.floor(x / times)];
  }
  return large;
};
