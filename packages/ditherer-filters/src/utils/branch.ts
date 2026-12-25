import type { FilterCanvas } from "../filters/types";
import { releasePooledCanvas, takePooledCanvas } from "./index";
import { mixWithInput, validMix, type FilterMix } from "./mix";

/** How two pictures can be blended, as a canvas names it. */
export const BRANCH_BLENDS = [
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "difference",
  "color-dodge",
  "color-burn",
  "luminosity",
  "color",
] as const;
export type BranchBlend = (typeof BRANCH_BLENDS)[number];

/** A line of filters beside the main one, whose result is laid over it where it ends. */
export interface FilterBranch {
  id: string;
  /** It starts from the original picture, wherever it splits off. */
  from?: "source";
  /**
   * How many filters of the main line, right before it, run beside it. It starts from the
   * picture that the first of them gets, and is laid over the result of the last.
   */
  beside?: number;
  /** Normal if left out. */
  blend?: BranchBlend;
  /** How much of the result shows, and where. All of it if left out. */
  mix?: FilterMix;
}

/** Null for one that cannot be read. */
export const validBranch = (value: unknown): FilterBranch | null => {
  if (typeof value !== "object" || value === null) return null;
  const { id, from, beside, blend, mix } = value as Record<string, unknown>;
  if (typeof id !== "string" || id.length === 0 || id.length > 256) return null;
  const known = BRANCH_BLENDS.find((name) => name === blend);
  const share = validMix(mix);
  return {
    id,
    ...(from === "source" ? { from } : {}),
    ...(Number.isInteger(beside) && (beside as number) > 0
      ? { beside: Math.min(beside as number, 64) }
      : {}),
    ...(known ? { blend: known } : {}),
    ...(share ? { mix: share } : {}),
  };
};

export type BranchStep = {
  area?: { id: string } | string | undefined;
  branch?: FilterBranch | undefined;
};

const areaOf = (step: BranchStep | undefined) =>
  typeof step?.area === "object" ? step.area.id : step?.area;

/** Whether two places of a chain are on the same branch, or both on the main line. */
export const sameTrack = (one: BranchStep | undefined, other: BranchStep | undefined) =>
  areaOf(one) === areaOf(other) && one?.branch?.id === other?.branch?.id;

/** The place whose picture the branch starts from that begins at `index`. */
export const branchStart = (chain: readonly BranchStep[], index: number) => {
  let start = index;
  let left = chain[index]?.branch?.beside ?? 0;
  for (let at = index - 1; at >= 0 && left > 0; at -= 1) {
    if (areaOf(chain[at]) !== areaOf(chain[index])) break;
    if (chain[at].branch) continue;
    start = at;
    left -= 1;
  }
  return start;
};

/** The filters that are on. Those that are off do not count as beside a branch. */
export const withoutOff = <Step extends BranchStep>(
  chain: readonly Step[],
  isOn: (step: Step) => boolean,
): Step[] =>
  chain.flatMap((step, index) => {
    if (!isOn(step)) return [];
    if (!step.branch?.beside) return [step];
    let first = index;
    while (first > 0 && sameTrack(chain[first - 1], step)) first -= 1;
    const branch = { ...step.branch };
    delete branch.beside;
    const beside = chain
      .slice(branchStart(chain, first), first)
      .filter((one) => !one.branch && isOn(one)).length;
    return [{ ...step, branch: beside > 0 ? { ...branch, beside } : branch }];
  });

/** Lays the result of a branch over the picture on the main line. The result is a new canvas. */
export const joinBranch = (
  before: FilterCanvas,
  after: FilterCanvas,
  { blend, mix }: FilterBranch,
  useGL = true,
): FilterCanvas => {
  const { width, height } = after;
  const blended = takePooledCanvas(width, height) as FilterCanvas;
  const context = blended.getContext("2d", { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!context) {
    releasePooledCanvas(blended);
    throw new Error("The canvas of a branch could not be created.");
  }
  context.save();
  context.clearRect(0, 0, width, height);
  context.drawImage(before as CanvasImageSource, 0, 0, width, height);
  context.globalCompositeOperation = blend ?? "source-over";
  context.drawImage(after as CanvasImageSource, 0, 0);
  context.restore();
  const joined = mixWithInput(before, blended, validMix(mix), useGL);
  if (joined !== blended) releasePooledCanvas(blended);
  return joined;
};
