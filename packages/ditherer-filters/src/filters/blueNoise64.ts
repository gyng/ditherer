// A periodic void-and-cluster tile. Integer energies make ties independent
// of floating-point accumulation order, with a worst-case sum below 2³¹.
const SIZE = 64;
const N = SIZE * SIZE;

const generate = (): number[][] => {
  const grid = new Uint8Array(N);
  const energy = new Int32Array(N);
  const rank = new Uint16Array(N);
  const sigma = 1.5;
  const radius = Math.ceil(4 * sigma);
  const taps: number[] = [];
  for (let y = -radius; y <= radius; y++) {
    for (let x = -radius; x <= radius; x++) {
      taps.push(Math.round(1e7 * Math.exp(-(x * x + y * y) / (2 * sigma * sigma))));
    }
  }

  // Update only the Gaussian footprint, wrapping across the tile boundaries.
  const mark = (i: number, filled: 0 | 1) => {
    grid[i] = filled;
    const sign = filled ? 1 : -1;
    const x = i % SIZE;
    const y = (i / SIZE) | 0;
    let tap = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      const row = ((y + dy) & (SIZE - 1)) * SIZE;
      for (let dx = -radius; dx <= radius; dx++) {
        energy[row + ((x + dx) & (SIZE - 1))] += sign * taps[tap++];
      }
    }
  };
  const tightestCluster = () => {
    let best = -1;
    let index = 0;
    for (let i = 0; i < N; i++) {
      if (grid[i] && energy[i] > best) {
        best = energy[i];
        index = i;
      }
    }
    return index;
  };
  const largestVoid = () => {
    let best = Infinity;
    let index = 0;
    for (let i = 0; i < N; i++) {
      if (!grid[i] && energy[i] < best) {
        best = energy[i];
        index = i;
      }
    }
    return index;
  };

  // Seed 10% of the tile, then move crowded dots into empty regions until
  // the tightest dot cannot improve. Ranking the seed directly would leave
  // ordinary white noise at exactly this coverage.
  const initialCount = Math.floor(N * 0.1);
  let seed = 42;
  for (let count = 0; count < initialCount;) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const location = Math.floor((seed / 2 ** 32) * N);
    if (grid[location]) continue;
    mark(location, 1);
    count++;
  }
  for (let moves = 0; moves < N; moves++) {
    const from = tightestCluster();
    mark(from, 0);
    const to = largestVoid();
    if (energy[to] >= energy[from]) {
      mark(from, 1);
      break;
    }
    mark(to, 1);
  }

  // Removing the tightest dots first leaves the most isolated ones with
  // the lowest ranks. Restore the seed and fill the largest voids in order.
  const seedGrid = grid.slice();
  for (let k = initialCount - 1; k >= 0; k--) {
    const i = tightestCluster();
    rank[i] = k;
    mark(i, 0);
  }
  for (let i = 0; i < N; i++) if (seedGrid[i]) mark(i, 1);
  for (let k = initialCount; k < N; k++) {
    const i = largestVoid();
    rank[i] = k;
    mark(i, 1);
  }
  return Array.from({ length: SIZE }, (_, y) =>
    Array.from(rank.subarray(y * SIZE, (y + 1) * SIZE), (value) => value / N),
  );
};

export const BLUE_NOISE_MAP = generate();
export const BLUE_NOISE_SIZE = SIZE;
export const BLUE_NOISE_LEVELS = N;
