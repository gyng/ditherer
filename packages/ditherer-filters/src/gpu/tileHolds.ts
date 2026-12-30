import { tileTurn } from "../filters/timeMosaic";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import { opaqueRGBA } from "../utils/opaque";
import type { Stage } from "./device";

export function holdTiles(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const tile = Number(o.tileSize),
    hold = Number(o.holdFrames),
    threshold = Number(o.motionThreshold);
  if (
    !Number.isInteger(tile) ||
    tile < 8 ||
    tile > 64 ||
    !Number.isInteger(hold) ||
    hold < 1 ||
    hold > 30 ||
    !Number.isInteger(threshold) ||
    threshold < 0 ||
    threshold > 255
  )
    return null;
  const { width, height } = req,
    { id } = req.chain[index];
  const pixels = width * height,
    cols = Math.ceil(width / tile),
    tiles = cols * Math.ceil(height / tile);
  const previous = req.prevInputs[id];
  const input = previous?.byteLength === pixels * 4 ? previous : undefined;
  const args = [tile, cols, hold, threshold, +!!input, 0];
  // tmp holds the previous input, then the read and write snapshots
  // containing the held RGBA picture followed by the tile ages.
  return {
    index,
    history: { id, needsInput: true, inputOnly: true, input, output: undefined },
    snapshot: { bytes: 4 * (pixels + tiles), scratch: 0 },
    passes: [
      {
        group: true,
        count: tiles,
        guard: true,
        args,
        body: `
      let tiles=u32(params[3]);
      if(i>=tiles){return;}
      let n=u32(size.x*size.y);
      let tile=u32(arg(0));
      let cols=u32(arg(1));
      let start=vec2u(i%cols,i/cols)*tile;
      let end=min(start+tile,vec2u(size));
      var age=0u;
      if(arg(5)>0.0){age=tmp[2u*n+i];}
      let threshold=u32(arg(3));
      var refresh=age>=u32(arg(2));
      if(!refresh&&arg(4)>0.0){
        var sum=0u;
        var fractional=false;
        for(var y=start.y;y<end.y;y++){
          for(var x=start.x;x<end.x;x++){
            let j=x+y*u32(size.x);
            let a=src[j];let b=tmp[j];
            let delta=abs(i32(a&255u)-i32(b&255u))+
              abs(i32((a>>8u)&255u)-i32((b>>8u)&255u))+
              abs(i32((a>>16u)&255u)-i32((b>>16u)&255u));
            sum+=u32(delta);
            fractional=fractional||delta%3!=0;
          }
        }
        let area=end-start;
        let limit=threshold*3u*area.x*area.y;
        // JS divides each pixel by three separately. On a mathematical
        // tie those fractions can tip the whole tile either way.
        if(fractional&&sum==limit){uncertain();}
        refresh=sum>limit;
      } else if(!refresh){refresh=threshold<255u;}
      tmp[3u*n+tiles+i]=select(age+1u,0u,refresh);`,
      },
      {
        args: [tile, cols, tiles, 0],
        prepare: true,
        body: `
      let n=u32(params[3]);
      let tiles=u32(arg(2));
      let tile=vec2u(p)/u32(arg(0));
      let age=tmp[3u*n+tiles+tile.y*u32(arg(1))+tile.x];
      var value=src[i];
      if(arg(3)>0.0&&age>0u){value=tmp[n+i];}
      tmp[2u*n+tiles+i]=value;
      dst[i]=value;`,
      },
    ],
  };
}

export function bindTiles(req: WorkerFilterRequest, stage: Stage, trial: boolean) {
  const first = stage.passes[0],
    snap = stage.snapshot!;
  const turn = tileTurn(
    req.width,
    req.height,
    first.args[0],
    req.frameIndex,
    req.chain[stage.index].place ?? stage.index,
    req.chain[stage.index].id,
  );
  if (turn.previous) {
    if (!opaqueRGBA(new Uint8Array(turn.previous, 0, req.width * req.height * 4))) return null;
    snap.previous = turn.previous;
    first.args[5] = 1;
    stage.passes[1].args[3] = 1;
  }
  return () => {
    if (!trial) turn.commit(snap.next!);
  };
}
