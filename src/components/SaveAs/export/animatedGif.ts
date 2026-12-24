import type { GifFrame } from "../helpers";

/** The last color of the table is for pixels that show what is below them. */
const CLEAR = 255;
const MOST_CODES = 4096;
const SLOTS = 8192;

/** Packs color numbers of eight bits, as blocks of a GIF. */
const pack = (indexes: Uint8Array) => {
  const out: number[] = [8];
  let block: number[] = [];
  const put = (byte: number) => {
    block.push(byte);
    if (block.length < 255) return;
    out.push(255);
    for (const each of block) out.push(each);
    block = [];
  };
  let bits = 0;
  let filled = 0;
  let width = 9;
  const write = (code: number) => {
    bits |= code << filled;
    filled += width;
    while (filled >= 8) {
      put(bits & 255);
      bits >>>= 8;
      filled -= 8;
    }
  };
  // What was seen before, by the code of its start and the number after it.
  const keys = new Int32Array(SLOTS).fill(-1);
  const codes = new Uint16Array(SLOTS);
  let next = 258;
  write(256);
  let start = indexes[0];
  for (let at = 1; at < indexes.length; at += 1) {
    const key = (start << 8) | indexes[at];
    let slot = (key * 40503) % SLOTS;
    while (keys[slot] !== -1 && keys[slot] !== key) slot = (slot + 1) % SLOTS;
    if (keys[slot] === key) {
      start = codes[slot];
      continue;
    }
    write(start);
    if (next < MOST_CODES) {
      // Readers are one entry behind, so the longer codes begin one later.
      if (next === 1 << width) width += 1;
      keys[slot] = key;
      codes[slot] = next;
      next += 1;
    } else {
      write(256);
      keys.fill(-1);
      next = 258;
      width = 9;
    }
    start = indexes[at];
  }
  write(start);
  if (next === 1 << width && width < 12) width += 1;
  write(257);
  if (filled > 0) put(bits & 255);
  if (block.length > 0) {
    out.push(block.length);
    for (const each of block) out.push(each);
  }
  out.push(0);
  return Uint8Array.from(out);
};

/** Up to 255 colors for all frames, and a way to find the one for a pixel. */
const colorsOf = async (frames: GifFrame[]) => {
  const known = new Map<number, number>();
  search: for (const { data } of frames)
    for (let at = 0; at < data.length; at += 4) {
      if (data[at + 3] === 0) continue;
      const color = (data[at] << 16) | (data[at + 1] << 8) | data[at + 2];
      if (known.has(color)) continue;
      if (known.size === CLEAR) {
        known.clear();
        known.set(-1, 0);
        break search;
      }
      known.set(color, known.size);
    }
  // Few colors, as after most dithering, stay exactly as they are.
  if (!known.has(-1))
    return {
      table: [...known.keys()].map((color) => [color >> 16, (color >> 8) & 255, color & 255]),
      find: (red: number, green: number, blue: number) =>
        known.get((red << 16) | (green << 8) | blue) ?? 0,
    };
  const { Finder, Palette } = await import("modern-palette");
  const palette = new Palette({ maxColors: CLEAR });
  for (const { data } of frames) palette.addSample(data as never);
  const colors = await palette.generate();
  const finder = new Finder(colors, false, [255, 255, 255]);
  return {
    table: colors.map(({ rgb }) => [rgb.r, rgb.g, rgb.b]),
    find: (red: number, green: number, blue: number) => finder.findNearestIndex(red, green, blue),
  };
};

/** Every frame after the first holds only what changed, down to a single pixel. */
export const encodeGif = async (frames: GifFrame[]): Promise<Uint8Array[]> => {
  const { width, height } = frames[0];
  const { table, find } = await colorsOf(frames);
  // What is see-through has to be cleared away first, so then each frame is whole.
  const isClear = frames.some(({ data }) => {
    for (let at = 3; at < data.length; at += 4) if (data[at] === 0) return true;
    return false;
  });
  const two = (value: number) => [value & 255, (value >> 8) & 255];
  const colors = new Uint8Array(256 * 3);
  table.forEach((color, index) => colors.set(color, index * 3));
  const parts: Uint8Array[] = [
    // "GIF89a", the size, 256 colors for all, and to play it forever.
    Uint8Array.from([71, 73, 70, 56, 57, 97, ...two(width), ...two(height), 0xf7, CLEAR, 0]),
    colors,
    Uint8Array.from([0x21, 0xff, 11, ...new TextEncoder().encode("NETSCAPE2.0"), 3, 1, 0, 0, 0]),
  ];
  let before: Uint8Array | null = null;
  for (const { data, delay } of frames) {
    const indexes = new Uint8Array(width * height);
    let [left, top, right, bottom] = [width, height, -1, -1];
    for (let at = 0; at < indexes.length; at += 1) {
      const from = at * 4;
      indexes[at] = data[from + 3] === 0 ? CLEAR : find(data[from], data[from + 1], data[from + 2]);
      if (before && !isClear && before[at] === indexes[at]) continue;
      const x = at % width;
      const y = (at - x) / width;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
    // Nothing changed after all. It still takes its time.
    if (right < 0) [left, top, right, bottom] = [0, 0, 0, 0];
    const [wide, high] = [right - left + 1, bottom - top + 1];
    const changed = new Uint8Array(wide * high);
    for (let y = 0; y < high; y += 1)
      for (let x = 0; x < wide; x += 1) {
        const at = (top + y) * width + left + x;
        const isSame = before && !isClear && before[at] === indexes[at];
        changed[y * wide + x] = isSame ? CLEAR : indexes[at];
      }
    parts.push(
      Uint8Array.from([0x21, 0xf9, 4, isClear ? 0x09 : 0x05, ...two(Math.round(delay / 10))]),
      Uint8Array.from([CLEAR, 0, 0x2c, ...two(left), ...two(top), ...two(wide), ...two(high), 0]),
      pack(changed),
    );
    before = indexes;
    // A long one would freeze the page and the Stop button.
    await new Promise((resolve) => setTimeout(resolve));
  }
  parts.push(Uint8Array.from([0x3b]));
  return parts;
};
