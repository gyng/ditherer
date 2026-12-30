import { defaults, stageDots } from "../filters/flipDotDisplay";
import type { WorkerFilterRequest } from "../workers/types";
import type { FilterOptionValues } from "../filters/types";
import type { Stage } from "./device";
import { afterDraw } from "./pending";

// The hardware needs the original source bytes for the grid's mean and
// priority order. Preserve double precision at threshold and sort ties.
export function dotStage(o: FilterOptionValues): Stage | null {
  const size = Math.round(Number(o.cellSize));
  if (!(size >= 4 && size <= 24)) return null;
  return {
    index: 0,
    passes: [
      {
        args: [size],
        extra: `fn tone(k:u32)->f32{return bitcast<f32>(tmp[k]);}`,
        body: `
   let side=i32(arg(0));
   let q=p-i32(arg(1));
   c=triple(2);
   if(all(q>=vec2i(0))){
     let point=q%vec2i(side);
     let intensity=tone(u32(point.y*side+point.x));
     if(intensity>0.0){
       let grid=q/side;
       let columns=(size.x+side-1)/side;
       let index=u32(side*side+(grid.y*columns+grid.x)*3);
       c=vec3f(tone(index),tone(index+1u),tone(index+2u))*intensity;
     }
   }
   c/=255.0;`,
      },
    ],
  };
}

const grid = Symbol("dot grid before reference frame");
type Request = WorkerFilterRequest & { [grid]?: ReturnType<typeof stageDots> };
function draft(req: Request) {
  const first = req.chain[0];
  const settings = {
    ...defaults,
    ...first.options,
    _frameIndex: req.frameIndex,
    _isAnimating: req.isAnimating,
    _chainIndex: first.place ?? 0,
    _chainEntryId: first.id,
  };
  return stageDots(settings);
}

// Take the draft before the reference advances its grid. The trial may
// run after a later frame and can never publish this older draft.
export function captureDots(req: WorkerFilterRequest): Request {
  return { ...req, [grid]: draft(req) };
}

export function bindDots(req: Request, stage: Stage) {
  const current = req[grid] ?? draft(req);
  const { cols, rows, boardColor, cellSize, edge, tint, shadeAt } = current.prepare(
    new Uint8ClampedArray(req.imageData),
    req.width,
    req.height,
  );
  // With no gap, adjacent faces can touch. The later dot owns the shared
  // edge. Odd cell sizes shift a rounded center one pixel to the right.
  const bias = Math.ceil(cellSize / 2) - edge;
  const data = new Float32Array(cellSize * cellSize + 3 * cols * rows);
  let at = 0;
  for (let y = 0; y < cellSize; y++)
    for (let x = 0; x < cellSize; x++) data[at++] = shadeAt(x - edge, y - edge);
  for (let n = 0; n < cols * rows; n++) {
    const { baseR, baseG, baseB, jitterScale, transitionDim } = tint(n);
    const scale = jitterScale * transitionDim;
    data[at++] = baseR * scale;
    data[at++] = baseG * scale;
    data[at++] = baseB * scale;
  }
  stage.passes[0].args.push(bias, ...boardColor);
  stage.uploads = [data.buffer];
  afterDraw(stage, current.commit);
}
