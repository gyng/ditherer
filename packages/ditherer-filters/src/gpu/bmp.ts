import { bmpRuns, IMAGE_BMP, patternsKept, type RunDamage } from "../filters/glitchblob";
import { timedDamage } from "../utils/glitchDamage";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

const codes: Record<RunDamage, number> = { move: 0, mask: 1, stick: 2, drop: 3, shift: 4, swap: 5 };

export function bmpDamage(o: FilterOptionValues, width: number, height: number): Pass[] | null {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const bytes = stride * height;
  // A run index travels through an f32 parameter. Limit per-byte work
  // too, as the original encoder is preferable for heavily damaged files.
  if (
    o.format !== IMAGE_BMP ||
    bytes > 2 ** 24 ||
    typeof o.errors !== "number" ||
    !Number.isInteger(o.errors) ||
    o.errors < 0 ||
    // A timing decision covers playback and seeks. Qualify the whole
    // stack, even when only its first pattern is visible.
    o.errors * patternsKept(o) > 64 ||
    typeof o.hitSize !== "number" ||
    !Number.isFinite(o.hitSize) ||
    o.hitSize < 1 ||
    o.hitSize > 100 ||
    (o.hold && !Number.isFinite(o.seed)) ||
    (!o.hold && timedDamage(o) && !Number.isFinite(o._playbackTime ?? o._mediaTime))
  )
    return null;
  const args = [stride, 0];
  for (const run of bmpRuns(bytes, o)) {
    args.push(codes[run.kind], run.start, run.length, run.value);
    args[1]++;
  }
  return [
    {
      args,
      extra: `
 // Trace one byte through the edits in reverse. Moves and shifts can
 // revisit the same run, and overlapping XOR masks accumulate.
 fn edited(index:u32,stride:u32)->u32{
   var at=index;
   var mask=0u;
   for(var n=u32(arg(1));n>0u;n--){
     let j=2u+(n-1u)*4u;
     let start=u32(arg(j+1u));
     let count=u32(arg(j+2u));
     let pos=at-start;
     if(pos>=count){continue;}
     let value=u32(arg(j+3u));
     switch u32(arg(j)){
       case 0u:{at=value+pos;}
       case 1u:{mask^=value;}
       case 2u:{at=start+pos%3u;}
       case 3u:{return mask;}
       case 4u:{at=start+(pos+value)%count;}
       default:{
         let base=(pos/3u)*3u;
         if(base+2u<count){at=start+base+(pos+1u)%3u;}
       }
     }
   }
   // Bottom-up BGR, with zero padding to four-byte row boundaries.
   let offset=at%stride;
   let x=offset/3u;
   if(x>=u32(dims().x)){return mask;}
   let y=u32(dims().y)-1u-at/stride;
   let pixel=src[y*u32(dims().x)+x];
   return ((pixel>>((2u-offset%3u)*8u))&255u)^mask;
 }
 `,
      body: `
 let stride=u32(arg(0));
 let start=u32(size.y-1-p.y)*stride+u32(p.x)*3u;
 let b=edited(start,stride);
 let g=edited(start+1u,stride);
 let r=edited(start+2u,stride);
 dst[i]=0xff000000u|(b<<16u)|(g<<8u)|r;
 `,
      prepare: true,
    },
  ];
}
