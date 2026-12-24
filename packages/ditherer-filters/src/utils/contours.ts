/** Points as x, y pairs in grid cells. A closed line ends where it started. */
export type Polyline = number[];

/**
 * Traces where a grid of values crosses `level`, as joined lines instead of loose
 * pieces, so they can be drawn in one stroke each.
 */
export const traceContours = (
  values: Float32Array,
  width: number,
  height: number,
  level: number,
): Polyline[] => {
  // A line enters and leaves a cell through its edges. Each edge has a number:
  // twice its cell for the top edge, and one more for the left edge.
  const links = new Int32Array(width * height * 4).fill(-1);
  const edges: number[] = [];
  const join = (a: number, b: number) => {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      if (links[from * 2] < 0) {
        links[from * 2] = to;
        edges.push(from);
      } else links[from * 2 + 1] = to;
    }
  };
  for (let y = 0; y + 1 < height; y += 1) {
    for (let x = 0; x + 1 < width; x += 1) {
      const i = y * width + x;
      const topLeft = values[i] > level;
      const topRight = values[i + 1] > level;
      const bottomRight = values[i + width + 1] > level;
      const bottomLeft = values[i + width] > level;
      if (topLeft === topRight && topRight === bottomRight && bottomRight === bottomLeft) continue;
      const top = i * 2;
      const left = i * 2 + 1;
      const right = (i + 1) * 2 + 1;
      const bottom = (i + width) * 2;
      if (topLeft === bottomRight && topRight === bottomLeft) {
        // Opposite corners agree: the middle says which pair is connected.
        const middle =
          (values[i] + values[i + 1] + values[i + width] + values[i + width + 1]) / 4 > level;
        if (middle === topLeft) {
          join(top, right);
          join(bottom, left);
        } else {
          join(top, left);
          join(bottom, right);
        }
        continue;
      }
      const crossed: number[] = [];
      if (topLeft !== topRight) crossed.push(top);
      if (topRight !== bottomRight) crossed.push(right);
      if (bottomLeft !== bottomRight) crossed.push(bottom);
      if (topLeft !== bottomLeft) crossed.push(left);
      join(crossed[0], crossed[1]);
    }
  }

  const done = new Uint8Array(width * height * 2);
  const addPoint = (line: Polyline, edge: number) => {
    const from = edge >> 1;
    const vertical = edge % 2 === 1;
    const to = from + (vertical ? width : 1);
    const along = (level - values[from]) / (values[to] - values[from]);
    const x = from % width;
    const y = Math.floor(from / width);
    line.push(vertical ? x : x + along, vertical ? y + along : y);
  };
  const follow = (start: number) => {
    const line: Polyline = [];
    let edge = start;
    while (edge >= 0 && !done[edge]) {
      done[edge] = 1;
      addPoint(line, edge);
      const next = links[edge * 2];
      const other = links[edge * 2 + 1];
      const onward = next >= 0 && !done[next] ? next : other;
      if (onward === start || (onward >= 0 && done[onward])) {
        // Back at the beginning of a loop.
        if (line.length > 4) line.push(line[0], line[1]);
        break;
      }
      edge = onward;
    }
    return line;
  };
  const lines: Polyline[] = [];
  // Lines that end at the border first, from an end. What is left are loops.
  for (const edge of edges)
    if (!done[edge] && links[edge * 2 + 1] < 0) lines.push(openLine(follow(edge)));
  for (const edge of edges) if (!done[edge]) lines.push(follow(edge));
  return lines.filter((line) => line.length >= 4);
};

/** An open line has no closing point. Following one can add it at its far end. */
const openLine = (line: Polyline) => {
  const n = line.length;
  return n > 4 && line[0] === line[n - 2] && line[1] === line[n - 1] ? line.slice(0, -2) : line;
};

/** Leaves out points closer than `tolerance` to a straight line between their neighbours. */
export const straighten = (line: Polyline, tolerance: number): Polyline => {
  const count = line.length / 2;
  if (count < 3 || tolerance <= 0) return line;
  const keep = new Uint8Array(count);
  keep[0] = keep[count - 1] = 1;
  const stack = [0, count - 1];
  while (stack.length > 0) {
    const to = stack.pop()!;
    const from = stack.pop()!;
    const x = line[from * 2];
    const y = line[from * 2 + 1];
    const dx = line[to * 2] - x;
    const dy = line[to * 2 + 1] - y;
    const length = Math.hypot(dx, dy);
    let farthest = 0;
    let at = -1;
    for (let i = from + 1; i < to; i += 1) {
      const px = line[i * 2] - x;
      const py = line[i * 2 + 1] - y;
      const distance = length > 1e-6 ? Math.abs(px * dy - py * dx) / length : Math.hypot(px, py);
      if (distance > farthest) {
        farthest = distance;
        at = i;
      }
    }
    if (farthest <= tolerance) continue;
    keep[at] = 1;
    stack.push(from, at, at, to);
  }
  return line.filter((_, i) => keep[i >> 1]);
};
