import { ham6Height, ham6Source } from "../filters/amigaHam6";
import type { FilterOptionValues } from "../filters/types";
import { takePooledCanvas, releasePooledCanvas } from "../utils/index";
import type { WorkerFilterRequest } from "../workers/types";
import type { Pass, Stage } from "./device";

export function bindHam6(req: WorkerFilterRequest, stage: Stage) {
  const { width, height } = req;
  const o = req.chain[stage.index].options ?? {};
  const source = takePooledCanvas(width, height);
  const small = takePooledCanvas(320, ham6Height(o));
  try {
    const from = source.getContext("2d", { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    const to = small.getContext("2d", { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!from || !to) return false;
    from.putImageData(new ImageData(new Uint8ClampedArray(req.imageData), width, height), 0, 0);
    const { palette, image } = ham6Source(source, o, to);
    stage.uploads = [palette.buffer, image.data.buffer];
    return true;
  } finally {
    releasePooledCanvas(small);
    releasePooledCanvas(source);
  }
}

// One workgroup owns a scanline. Find the nearest direct register for
// each color in parallel, then compare the three legal modifications
// from left to right. Strict comparisons retain the original tie order.
const scanline = `
var<workgroup> desired:array<vec3i,320>;
var<workgroup> nearest:array<vec4i,320>;
fn rgb8(x:u32)->vec3i{return vec3i(i32(x&255u),i32((x>>8u)&255u),i32((x>>16u)&255u));}
fn hamCode(c:vec3i)->u32{return 0xff000000u|u32(c.r)|(u32(c.g)<<8u)|(u32(c.b)<<16u);}
`;

export function ham6(options: FilterOptionValues): Pass[] {
  const rows = ham6Height(options);
  return [
    {
      count: 256 * rows,
      group: true,
      prepare: true,
      args: [],
      extra: scanline,
      body: `
let lane=i%256u;
let start=16u+(i/256u)*320u;
for(var x=lane;x<320u;x+=256u){
 let value=rgb8(tmp[start+x]);
 desired[x]=value;
 var best=vec4i(1000000);
 for(var k=0u;k<16u;k++){
    let color=rgb8(tmp[k]);
    let d=value-color;
    let e=dot(d,d);
    if(e<best.w){best=vec4i(color,e);}
 }
 nearest[x]=best;
}
storageBarrier();
workgroupBarrier();
if(lane==0u){
 var held=rgb8(tmp[0]);
 for(var x=0u;x<320u;x++){
    let current=desired[x];
    let q=((current+8)/17)*17;
    let square=(current-held)*(current-held);
    let delta=(current-q)*(current-q)-square;
    let err=delta+(square.r+square.g+square.b);
    let candidate=nearest[x];
    var best=candidate.w;
    var next=candidate.rgb;
    if(err.b<best){best=err.b;next=vec3i(held.rg,q.b);}
    if(err.r<best){best=err.r;next=vec3i(q.r,held.gb);}
    if(err.g<best){next=vec3i(held.r,q.g,held.b);}
    tmp[start+x]=hamCode(next);
    held=next;
 }
}
`,
    },
    {
      native: true,
      args: [rows],
      body: `
let cells=vec2i(320,i32(arg(0)));
// Canvas nearest-neighbor chooses the lower cell at exact boundaries.
let at=((p*2+1)*cells-1)/(size*2);
let color=unpack4x8unorm(tmp[16u+u32(at.x+at.y*320)]);
c=color.rgb;alpha=1.0;
`,
    },
  ];
}
