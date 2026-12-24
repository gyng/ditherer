import type { Stroke } from "./layers";

export type Symmetry = {
  /** Reflects in the middle lines of the picture. */
  across: boolean;
  down: boolean;
  /** How often it is repeated around the middle. */
  turns: number;
  /** What crosses an edge comes in at the other side, so that copies side by side fit together. */
  tile: boolean;
};
export const NO_SYMMETRY: Symmetry = { across: false, down: false, turns: 1, tile: false };
export const MOST_TURNS = 12;

const round = (value: number) => Math.round(value * 1e6) / 1e6;
type Place = { x: number; y: number };
const mapPoints = (stroke: Stroke, to: (x: number, y: number) => [number, number]): Stroke => ({
  ...stroke,
  points: stroke.points.flatMap((_, index, all) =>
    index % 2 ? [] : to(all[index], all[index + 1]).map(round),
  ),
});

const flip = (stroke: Stroke, layer: Place, axis: 0 | 1): Stroke => {
  const { grid, size, turn } = stroke;
  // An even number of pixels lies more to one side of the pointer.
  const lean = grid && Math.round(size * grid[0]) % 2 === 0 ? 1 / grid[axis] : 0;
  const flipped = mapPoints(stroke, (x, y) =>
    axis ? [x, 1 - 2 * layer.y - y - lean] : [1 - 2 * layer.x - x - lean, y],
  );
  return turn === undefined ? flipped : { ...flipped, turn: -turn };
};

/** `shape` is the width of the picture as a share of its height. */
const rotate = (stroke: Stroke, layer: Place, by: number, shape: number): Stroke[] => {
  const [cos, sin] = [Math.cos(by), Math.sin(by)];
  const turned = (one: Stroke) =>
    mapPoints(one, (x, y) => {
      const across = (x + layer.x - 0.5) * shape;
      const down = y + layer.y - 0.5;
      return [
        (across * cos - down * sin) / shape + 0.5 - layer.x,
        across * sin + down * cos + 0.5 - layer.y,
      ];
    });
  if (stroke.kind === "box") {
    // A box is always level, so a turned one is made of its sides.
    const [left, top, right, bottom] = stroke.points;
    const corners = [left, top, right, top, right, bottom, left, bottom, left, top];
    return [0, 2, 4, 6].map((at) =>
      turned({ ...stroke, kind: "line", points: corners.slice(at, at + 4) }),
    );
  }
  const next = turned(stroke);
  return [stroke.turn === undefined ? next : { ...next, turn: stroke.turn + by }];
};

/** The parts that lie beyond an edge, moved to the other side. */
const wrap = (stroke: Stroke, layer: Place, shape: number): Stroke[] => {
  // Washes run and sprays scatter a little beyond the size.
  const reach = stroke.size * (stroke.tip ? 1 : 0.5);
  const ends = (axis: 0 | 1, around: number) => {
    let [least, most] = [Infinity, -Infinity];
    for (let index = axis; index < stroke.points.length; index += 2) {
      least = Math.min(least, stroke.points[index]);
      most = Math.max(most, stroke.points[index]);
    }
    const from = axis ? layer.y : layer.x;
    const [low, high] = [least + from - around, most + from + around];
    return [-1, 0, 1].filter((by) => by === 0 || (low + by < 1 && high + by > 0));
  };
  const downs = ends(1, reach * shape);
  return ends(0, reach).flatMap((right) =>
    downs.map((down) =>
      right || down ? mapPoints(stroke, (x, y) => [x + right, y + down]) : stroke,
    ),
  );
};

/** A stroke with all its repetitions. The first is the stroke itself. */
export const repeated = (
  stroke: Stroke,
  layer: Place,
  { across, down, turns, tile }: Symmetry,
  shape: number,
): Stroke[] => {
  let all = [stroke];
  for (let index = 1; index < turns; index += 1)
    all.push(...rotate(stroke, layer, (index * 2 * Math.PI) / turns, shape));
  if (across) all = [...all, ...all.map((one) => flip(one, layer, 0))];
  if (down) all = [...all, ...all.map((one) => flip(one, layer, 1))];
  // A fill stays within the picture.
  return tile && stroke.kind !== "fill" ? all.flatMap((one) => wrap(one, layer, shape)) : all;
};
