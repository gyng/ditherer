import type { FilterOptionValues } from "../filters/types";
import type { Pass, Stage } from "./device";
import type { WorkerFilterRequest } from "../workers/types";
import { drawInset } from "../filters/pictureInPicture";
import { takeReadbackContext } from "../utils/readbackContext";
import { releasePooledCanvas } from "../utils/index";

// Canvas rasterization determines subpixel coverage at the clipped edge
// and at the border. A red test picture and a green stroke give both masks
// with a single read. Neither the source picture nor its colors are kept.
let cached: { key: string; mask: ArrayBuffer } | undefined;
export function bindInset(req: WorkerFilterRequest, stage: Stage) {
  const { width, height } = req;
  const options = req.chain[stage.index].options ?? {};
  const key = JSON.stringify([
    width,
    height,
    options.x,
    options.y,
    options.size,
    options.angle,
    options.corners,
    options.border,
  ]);
  let mask = cached?.key === key ? cached.mask : undefined;
  if (!mask) {
    const ctx = takeReadbackContext(width, height);
    const solid = takeReadbackContext(1, 1);
    try {
      if (!ctx || !solid) return false;
      solid.fillStyle = "red";
      solid.fillRect(0, 0, 1, 1);
      drawInset(ctx, solid.canvas, options, "lime");
      mask = ctx.getImageData(0, 0, width, height).data.buffer;
    } finally {
      releasePooledCanvas(solid?.canvas);
      releasePooledCanvas(ctx?.canvas);
    }
    cached = mask.byteLength <= 16 * 1024 * 1024 ? { key, mask } : undefined;
  }
  stage.uploads = [mask];
  stage.feedbackScratch = Math.max(0, ...stage.passes.map((p) => p.scratch ?? 0));
  for (const pass of stage.passes) delete pass.scratch;
  return true;
}

// Canvas high-quality minification interpolates between two box-filtered
// levels. Odd dimensions use overlapping [1, 2, 1] weights along that axis.
const reduce = `
let dim=vec2u(u32(arg(0)),u32(arg(1)));
let srcOrigin=i32(arg(2));let dstOrigin=u32(arg(3));
let dstWidth=dim.x/2u;
let first=vec2u(i%dstWidth,i/dstWidth)*2u;
let odd=dim%2u;
var sum=vec4u(0);
for(var y=0u;y<2u+odd.y;y++){
  let wy=select(1u,2u,odd.y==1u && y==1u);
  for(var x=0u;x<2u+odd.x;x++){
    let wx=select(1u,2u,odd.x==1u && x==1u);
    let k=(first.y+y)*dim.x+first.x+x;
    var color=0u;
    if(srcOrigin<0){color=src[k];}else{color=tmp[u32(srcOrigin)+k];}
    sum+=vec4u(round(unpack4x8unorm(color)*255.0))*(wx*wy);
  }
}
let norm=(2u+2u*odd.x)*(2u+2u*odd.y);
tmp[dstOrigin+i]=pack4x8unorm(vec4f(sum/norm)/255.0);`;

const samples = `
fn texel(p:vec2i,dim:vec2i,start:i32)->vec3f{
  if(start<0){return sampleAt(p).rgb;}
  let q=clamp(p,vec2i(0),dim-1);
  return unpack4x8unorm(tmp[u32(start+q.x+q.y*dim.x)]).rgb;
}
fn atLevel(uv:vec2f,level:vec3f)->vec3f{
  let dim=vec2i(level.xy);let start=i32(level.z);
  let pt=uv*level.xy-0.5;
  let q=vec2i(floor(pt));let f=fract(pt);
  return mix(mix(texel(q,dim,start),texel(q+vec2i(1,0),dim,start),f.x),
    mix(texel(q+vec2i(0,1),dim,start),texel(q+1,dim,start),f.x),f.y);
}
// Mitchell–Netravali, B=C=1/3, for magnification.
fn cubic(t:f32)->f32{
 let x=abs(t);
 if(x<1.0){return ((21.0*x-36.0)*x*x+16.0)/18.0;}
 return (((-7.0*x+36.0)*x-60.0)*x+32.0)/18.0;
}
fn enlarge(px:vec2f)->vec3f{
 let q=vec2i(floor(px));let f=fract(px);
 var sum=vec3f(0);
 for(var y=-1;y<=2;y++){for(var x=-1;x<=2;x++){
   sum+=sampleAt(q+vec2i(x,y)).rgb*cubic(f32(x)-f.x)*cubic(f32(y)-f.y);
 }}
 return clamp(sum,vec3f(0),vec3f(1));
}`;

export function pictureInPicture(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const zoom = Number(o.size);
  const radius = Number(o.corners),
    border = Number(o.border);
  if (
    ![o.x, o.y, o.size, o.angle, o.corners, o.border].every(Number.isFinite) ||
    !(zoom >= 0.05 && zoom <= 1.5 && radius >= 0 && radius <= 1 && border >= 0 && border <= 0.1) ||
    !Array.isArray(o.color) ||
    o.color.length !== 3 ||
    !o.color.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 255)
  )
    return null;
  const angle = (Number(o.angle) * Math.PI) / 180;
  const lod = Math.max(0, -Math.log2(zoom) - 0.5);
  const levels = Math.ceil(lod);
  if (Math.min(w, h) < 2 ** levels) return null;
  const passes: Pass[] = [];
  let from = [w, h, -1],
    to = from,
    scratch = 0;
  for (let i = 0; i < levels; i++) {
    from = to;
    to = [from[0] >> 1, from[1] >> 1, w * h + scratch / 4];
    const count = to[0] * to[1];
    scratch += count * 4;
    passes.push({ count, prepare: true, args: [...from, to[2]], scratch, body: reduce });
  }
  passes.push({
    native: true,
    scratch,
    extra: samples,
    args: [
      w * Number(o.x),
      h * Number(o.y),
      Math.cos(angle),
      Math.sin(angle),
      zoom,
      +!!o.behind,
      ...o.color.map((c) => Number(c) / 255),
      ...from,
      ...to,
      lod - (levels - 1),
    ],
    body: `
let d=pos-vec2f(arg(0),arg(1));
let r=vec2f(dot(d,vec2f(arg(2),arg(3))),dot(d,vec2f(-arg(3),arg(2))));
let zoom=arg(4);
let mask=unpack4x8unorm(tmp[i]);
if(arg(5)==0.0){alpha=mask.a;c=vec3f(0);}
if(mask.a>0.0){
 let uv=r/(res*zoom)+0.5;
 var picture=vec3f(0);
 if(zoom>1.0){picture=enlarge(uv*res-0.5);}
 else{picture=mix(atLevel(uv,triple(9)),atLevel(uv,triple(12)),arg(15));}
 let inset=picture*mask.r+triple(6)*mask.g;
 c=select(inset,mix(c,inset,mask.a),arg(5)>0.0);
}`,
  });
  return passes;
}
