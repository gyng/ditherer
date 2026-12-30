import type { Pass } from "./device";
import type { FilterOptionValues } from "../filters/types";

// The only stage in this plan. Both storage planes have room for the
// doubled output. Only the first width × height words hold source pixels.
// Average once per cell before making the diagonal line decisions.
export function upscale(o: FilterOptionValues, width: number, height: number): Pass[] | null {
  const side = Math.round(Number(o.pixelSize));
  const tolerance = Number(o.tolerance);
  const mode = ["SCALE2X", "EAGLE", "NEAREST"].indexOf(String(o.algorithm));
  if (!(side >= 1 && side <= 32 && tolerance >= 0 && tolerance <= 0.5) || mode < 0) return null;
  const cols = Math.ceil(width / side);
  const rows = Math.ceil(height / side);
  const count = cols * rows;
  const args = [side, cols, rows, mode, tolerance];
  return [
    {
      args,
      count,
      scratch: count * 4,
      prepare: true,
      body: `
 let side=u32(arg(0));
 let cols=u32(arg(1));
 let origin=vec2u(i%cols,i/cols)*side;
 let extent=vec2u(size)/2u;
 let end=min(origin+side,extent);
 var sum=vec3f(0);
 for(var y=origin.y;y<end.y;y++){
   for(var x=origin.x;x<end.x;x++){
     sum+=unpack4x8unorm(src[y*extent.x+x]).rgb;
   }
 }
 let count=f32((end.x-origin.x)*(end.y-origin.y));
 tmp[i]=pack4x8unorm(vec4f(sum/count,1.0));`,
    },
    {
      args,
      prepare: true,
      extra: `
 fn cell(q:vec2i)->u32{
    let bounds=vec2i(i32(arg(1)),i32(arg(2)));
    let at=clamp(q,vec2i(0),bounds-1);
    return tmp[at.y*bounds.x+at.x];
 }
 fn close(a:u32,b:u32)->bool{
   let d=abs(unpack4x8unorm(a).rgb-unpack4x8unorm(b).rgb);
   return max(d.r,max(d.g,d.b))<=arg(4)+0.5/255.0;
 }`,
      body: `
 // Locate the quadrant of the cell before sampling its neighbours.
 let pixel=p/i32(arg(0));
 let base=pixel/2;
 var pick=cell(base);
 if(arg(3)<2.0){
    let step=select(vec2i(-1),vec2i(1),(pixel%vec2i(2))==vec2i(1));
    let dx=vec2i(step.x,0);let dy=vec2i(0,step.y);
    let across=cell(base+dx);let down=cell(base+dy);
    if(close(across,down)){
      if(arg(3)==1.0){
        if(close(down,cell(base+step))){pick=down;}
      }else if(!close(down,cell(base-dx))&&!close(across,cell(base-dy))){
        pick=select(across,down,step.y<0);
      }
    }
 }
 dst[i]=pick;`,
    },
  ];
}
