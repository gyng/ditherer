import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import type { Stage } from "./device";

// Scan equal x + 2*y diagonals, measuring y away from the destination edge.
// The three cells below a grain have already taken their turn. Two grains
// in the same diagonal cannot touch the same cell, so a single synchronized
// workgroup preserves the reference order, even when the scan reverses.
export function sandStage(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { width, height, frameIndex } = req;
  const id = req.chain[index].id;
  const threshold = Math.ceil(4 * Number(o.threshold));
  const steps = Math.ceil(Number(o.steps));
  if (
    !Number.isInteger(frameIndex) ||
    !(threshold >= 0 && threshold <= 1020) ||
    !(steps > 0 && steps <= 12) ||
    (width + 2 * height) * steps > 48000 ||
    width * height > 3840 * 2160
  )
    return null;
  const previous = req.prevOutputs[id];
  const output = previous?.byteLength === width * height * 4 ? previous : undefined;
  const args = [+(o.direction !== "up"), frameIndex & 1, steps, threshold];
  return {
    index,
    history: { id, needsInput: false, input: undefined, output },
    passes: [
      { args: [], prepare: true, body: output ? "dst[i]=tmp[i];" : "dst[i]=src[i];" },
      {
        args,
        group: true,
        extra: `
 fn filled(word:u32)->bool{
    return ((word&255u)+2u*((word>>8u)&255u)+((word>>16u)&255u))>=u32(arg(3)) && word>>24u!=0u;
 }
 `,
        body: `
 let w=size.x;let h=size.y;let dy=select(-w,w,arg(0)>0.0);
 for(var s=0u;s<u32(arg(2));s++){
   let dir=select(1,-1,((s+u32(arg(1)))&1u)==0u);
   for(var line=0;line<w+2*(h-2);line++){
     for(var row=i32(i);row<h-1;row+=256){
       let scan=line-row*2;
       if(scan<0||scan>=w){continue;}
       let x=select(w-1-scan,scan,dir==1);
       let y=select(row+1,h-2-row,dy>0);
       let at=y*w+x;
       let grain=dst[at];
       if(!filled(grain)){continue;}
       var j=at+dy;
       if(filled(dst[j])){
         let side=dir*select(-1,1,((u32(at)+31u*s)*2654435761u)>>31u!=0u);
         if(x+side>=0&&x+side<w&&!filled(dst[j+side])){j+=side;}
         else if(x-side>=0&&x-side<w&&!filled(dst[j-side])){j-=side;}
         else{continue;}
       }
       dst[at]=dst[j];
       dst[j]=grain;
     }
     storageBarrier();
   }
 }
 `,
      },
    ],
  };
}
