import { cellSettings, cellTurn, defaults, getTransitions } from "../filters/cellularAutomata";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import type { Stage, Pass } from "./device";
import { postPalette } from "./palette";

export function cellPass(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  // A paused source is compared with the last still to decide when to
  // restart. Only the original input is available to that CPU check.
  if (index !== 0 && !req.isAnimating) return null;
  const { rule, cellSize, threshold, freshInjectionEvery } = cellSettings(o);
  const steps = Number(o.steps ?? defaults.steps);
  if (
    !Number.isInteger(threshold) ||
    threshold < 0 ||
    threshold > 255 ||
    !Number.isInteger(steps) ||
    steps < 1 ||
    steps > 50 ||
    !Number.isInteger(cellSize) ||
    cellSize > 32 ||
    !Number.isInteger(freshInjectionEvery) ||
    freshInjectionEvery < 0 ||
    freshInjectionEvery > 120
  )
    return null;
  const palette = postPalette(o.palette ?? defaults.palette, 3);
  if (!palette) return null;
  const width = Math.ceil(req.width / cellSize),
    height = Math.ceil(req.height / cellSize);
  const count = width * height;
  // The device snapshots the second plane. Choose the first write by
  // parity so the last generation always lands there, without a copy.
  let read = steps % 2 ? 0 : count;
  const passes: Pass[] = [
    {
      group: true,
      count,
      args: [width, cellSize, threshold * 10000, read, 0, 0],
      body: `
    if(i>=u32(params[3])){return;}
    var alive=0u;
    if(arg(4)>0.0){alive=tmp[i];}
    if(arg(5)>0.0){
      let cols=u32(arg(0));
      let cell=u32(arg(1));
      let xy=min(vec2u(i%cols,i/cols)*cell+cell/2u,vec2u(size)-1u);
      let color=src[xy.x+xy.y*u32(size.x)]&0xffffffu;
      let luma=(color&255u)*2126u+((color>>8u)&255u)*7152u+(color>>16u)*722u;
      let threshold=u32(arg(2));
      if(luma>threshold){alive=1u;}
    }
    tmp[i+u32(arg(3))]=alive;`,
    },
  ];
  const rules = Array.from(getTransitions(rule));
  for (let generation = 0; generation < steps; generation++) {
    const write = count - read;
    passes.push({
      group: true,
      count,
      args: [width, read, write, ...rules],
      body: `
      let n=u32(params[3]);
      if(i>=n){return;}
      let w=u32(arg(0));
      let x=i%w;
      let left=select(x-1u,w-1u,x==0u);
      let right=select(x+1u,0u,x+1u==w);
      let base=u32(arg(1));
      let row=i-x;
      let above=base+(row+n-w)%n;
      let below=base+(row+w)%n;
      let middle=base+row;
      let neighbors=tmp[above+left]+tmp[above+x]+tmp[above+right]
             +tmp[middle+left]+tmp[middle+right]
             +tmp[below+left]+tmp[below+x]+tmp[below+right];
      tmp[u32(arg(2))+i]=u32(arg(3u+16u*tmp[base+i]+neighbors));`,
    });
    read = write;
  }
  passes.push({
    native: true,
    args: [cellSize, width, count, ...palette.args],
    extra: palette.extra,
    body:
      `let cell=vec2u(p)/u32(arg(0));
    if(tmp[u32(arg(2))+cell.x+cell.y*u32(arg(1))]==0u){c=vec3f(0.0);}
    ` + palette.body,
  });
  return { index, passes, snapshot: { bytes: 4 * count, scratch: 0 } };
}

export function bindCells(req: WorkerFilterRequest, stage: Stage, trial: boolean) {
  const e = req.chain[stage.index],
    snapshot = stage.snapshot!;
  const turn = cellTurn(
    {
      _chainIndex: e.place ?? stage.index,
      _chainEntryId: e.id,
      _frameIndex: req.frameIndex,
      _isAnimating: req.isAnimating,
    },
    cellSettings(e.options ?? {}),
    req.width,
    req.height,
    () => new Uint8ClampedArray(req.imageData),
    trial,
  );
  if (turn.previous) {
    snapshot.previous =
      turn.previous instanceof Uint32Array
        ? turn.previous.buffer
        : new Uint32Array(turn.previous).buffer;
    stage.passes[0].args[4] = 1;
  }
  stage.passes[0].args[5] = +turn.inject;
  return () => turn.commit(new Uint32Array(snapshot.next!));
}
