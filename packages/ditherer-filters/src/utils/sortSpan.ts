// Sorting of short stretches of a long list by number, for filters that sort pixels. Much faster
// than Array.sort with a comparator, as nothing is allocated or called for each item.

const SMALL = 32;
const counts = new Uint32Array(1 << 11);
const nextCounts = new Uint32Array(1 << 11);
let places = new Uint32Array(0);
let nextPlaces = new Uint32Array(0);
let spare = new Uint32Array(0);

const reserve = (size: number) => {
  if (places.length >= size) return;
  places = new Uint32Array(size);
  nextPlaces = new Uint32Array(size);
  spare = new Uint32Array(size);
};

/** Puts items nearly in order: by where their key lies between the least and the greatest one. */
const sortRoughly = (order: Uint32Array, from: number, to: number, key: Float64Array) => {
  let least = Infinity;
  let greatest = -Infinity;
  for (let i = from; i < to; i += 1) {
    const value = key[order[i]];
    if (value < least) least = value;
    if (value > greatest) greatest = value;
  }
  if (!(greatest > least)) return;
  const size = to - from;
  const bits = size < 256 ? 6 : size < 4096 ? 8 : 11;
  const mask = (1 << bits) - 1;
  const scale = ((1 << (bits * 2)) - 1) / (greatest - least);
  counts.fill(0, 0, mask + 1);
  nextCounts.fill(0, 0, mask + 1);
  for (let i = 0; i < size; i += 1) {
    const place = ((key[order[from + i]] - least) * scale) | 0;
    places[i] = place;
    counts[place & mask] += 1;
    nextCounts[place >>> bits] += 1;
  }
  for (let digit = 0, start = 0, nextStart = 0; digit <= mask; digit += 1) {
    const count = counts[digit];
    counts[digit] = start;
    start += count;
    const nextCount = nextCounts[digit];
    nextCounts[digit] = nextStart;
    nextStart += nextCount;
  }
  for (let i = 0; i < size; i += 1) {
    const at = counts[places[i] & mask]++;
    spare[at] = order[from + i];
    nextPlaces[at] = places[i];
  }
  for (let i = 0; i < size; i += 1) order[from + nextCounts[nextPlaces[i] >>> bits]++] = spare[i];
};

/** Sorts by insertion, and gives up when items have to move far. */
const sortByInsertion = (order: Uint32Array, from: number, to: number, key: Float64Array) => {
  let moves = (to - from) * SMALL;
  for (let i = from + 1; i < to; i += 1) {
    const item = order[i];
    const value = key[item];
    let j = i - 1;
    while (j >= from && key[order[j]] > value) {
      order[j + 1] = order[j];
      j -= 1;
    }
    order[j + 1] = item;
    moves -= i - 1 - j;
    if (moves < 0) return false;
  }
  return true;
};

const sortByMerging = (order: Uint32Array, from: number, to: number, key: Float64Array) => {
  const size = to - from;
  for (let width = 1; width < size; width *= 2) {
    for (let start = 0; start < size; start += width * 2) {
      const middle = Math.min(start + width, size);
      const end = Math.min(start + width * 2, size);
      let left = start;
      let right = middle;
      for (let i = start; i < end; i += 1) {
        const takesLeft =
          left < middle && (right >= end || key[order[from + left]] <= key[order[from + right]]);
        spare[i] = order[from + (takesLeft ? left++ : right++)];
      }
    }
    order.set(spare.subarray(0, size), from);
  }
};

/**
 * Sorts `order` from `from` up to `to`, a list of places in `keys`: by the first list of keys, then
 * by the next one where those are the same. Items with the same keys keep their order.
 */
export const sortSpan = (
  order: Uint32Array,
  from: number,
  to: number,
  keys: readonly Float64Array[],
  level = 0,
): void => {
  if (to - from < 2) return;
  const key = keys[level];
  if (to - from > SMALL) {
    reserve(to - from);
    sortRoughly(order, from, to, key);
  }
  if (!sortByInsertion(order, from, to, key)) {
    reserve(to - from);
    sortByMerging(order, from, to, key);
  }
  if (level + 1 >= keys.length) return;
  for (let start = from; start < to;) {
    const value = key[order[start]];
    let end = start + 1;
    while (end < to && key[order[end]] === value) end += 1;
    sortSpan(order, start, end, keys, level + 1);
    start = end;
  }
};
