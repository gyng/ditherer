import { buildKernel, MAX_KERNEL } from "../filters/lineArt";
import type { FilterOptionValues } from "../filters/types";
import { postPalette } from "./palette";
import type { Pass } from "./device";

const sobel = `
fn inkLuma(q:vec2i)->f32{return unpack4x8unorm(tmp[indexAt(q)]).x;}
fn gradient(q:vec2i)->vec2f{
 let a=inkLuma(q+vec2i(-1,1));let b=inkLuma(q+vec2i(0,1));let c=inkLuma(q+vec2i(1,1));
 let d=inkLuma(q+vec2i(-1,0));let f=inkLuma(q+vec2i(1,0));
 let g=inkLuma(q+vec2i(-1,-1));let h=inkLuma(q+vec2i(0,-1));let j=inkLuma(q+vec2i(1,-1));
 return vec2f((c+2*f+j)-(a+2*d+g),(g+2*h+j)-(a+2*b+c));
}`;

// Both Gaussian widths use the same taps. Keep their horizontal results
// side by side in a single RGBA8 plane to match the original byte passes.
const convolution = `
fn blur(q:vec2i,base:u32,axis:vec2i,offset:u32,channel:u32)->f32{
 let r=i32(arg(base));
 var value=0.0;
 for(var k=-r;k<=r;k++){
   let data=tmp[offset+indexAt(q+axis*k)];
   value+=unpack4x8unorm(data)[channel]*arg(base+${MAX_KERNEL + 1}u+u32(k));
 }
 return value;
}`;

// Threshold and two more come first, then a radius and its weights for each blur.
const FINE = 3;
const WIDE = FINE + 2 * MAX_KERNEL + 2;

export function lineArt(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const sigma = Number(o.sigma),
    k = Number(o.k);
  const radius = Math.max(0, Number(o.lineWidth) - 1);
  const cleanup = Math.min(3, Math.max(0, Math.round(Number(o.cleanupRadius))));
  const ink = o.lineColor,
    bg = o.bgColor;
  const post = postPalette(o.palette, 8);
  if (
    !post ||
    !Array.isArray(ink) ||
    ink.length < 3 ||
    !Array.isArray(bg) ||
    bg.length < 3 ||
    !(sigma > 0 && k > 0) ||
    radius > 4
  )
    return null;
  const n = w * h;
  const passes: Pass[] = [
    {
      prepare: true,
      scratch: 8 * n,
      args: [],
      body: "tmp[i]=pack4x8unorm(vec4f(c.r*0.2126+c.g*0.7152+c.b*0.0722,0,0,1));",
    },
  ];
  let mask = n;
  if (o.mode === "SOBEL") {
    passes.push({
      prepare: true,
      args: [n, Number(o.threshold) * 100],
      extra: sobel,
      body: `
     tmp[u32(arg(0))+i]=select(0u,1u,length(gradient(p))*255.0>arg(1));`,
    });
  } else if (o.mode === "FDOG") {
    passes.push(...flow(o, n));
    mask = 0;
  } else if (o.mode === "XDOG") {
    const fine = buildKernel(sigma),
      wide = buildKernel(sigma * k);
    const args = [
      n,
      Number(o.threshold),
      Number(o.sharpness),
      fine.radius,
      ...fine.weights,
      wide.radius,
      ...wide.weights,
    ];
    passes.push(
      {
        prepare: true,
        args,
        extra: convolution,
        body: `
    let a=blur(p,${FINE}u,vec2i(1,0),0u,0u);
    let b=blur(p,${WIDE}u,vec2i(1,0),0u,0u);
    tmp[u32(arg(0))+i]=pack4x8unorm(vec4f(a,b,0,1));`,
      },
      {
        prepare: true,
        args,
        extra: convolution,
        body: `
    let a=blur(p,${FINE}u,vec2i(0,-1),u32(arg(0)),0u);
    let b=blur(p,${WIDE}u,vec2i(0,-1),u32(arg(0)),1u);
    let levels=unpack4x8unorm(pack4x8unorm(vec4f(a,b,0,1)));
    let d=levels.x-levels.y;
    tmp[i]=select(0u,1u,d<0.0 && tanh(arg(2)*(d+arg(1))) < -0.5);`,
      },
    );
    mask = 0;
  } else return null;
  if (radius + 0.35 >= 1) {
    const out = n - mask;
    passes.push({
      prepare: true,
      args: [mask, out, Math.ceil(radius), radius + 0.35],
      body: `
    let r=i32(arg(2));
    var dark=0u;
    for(var y=-r;y<=r;y++){
      for(var x=-r;x<=r;x++){
       if(sqrt(f32(x*x+y*y))<=arg(3)){
         dark|=tmp[u32(arg(0))+indexAt(p+vec2i(x,y))];
       }
      }
    }
    tmp[u32(arg(1))+i]=dark;`,
    });
    mask = out;
  }
  passes.push({
    args: [mask, cleanup, ...ink.slice(0, 3), ...bg.slice(0, 3), ...post.args],
    extra: post.extra,
    body: `
   let offset=u32(arg(0));
   let r=i32(arg(1));
   var line=tmp[offset+i]!=0u;
   if(line && r>0){
     var count=0u;
     for(var y=-r;y<=r;y++){
       for(var x=-r;x<=r;x++){
         if(x!=0||y!=0){count+=tmp[offset+indexAt(p+vec2i(x,y))];}
       }
     }
     line=count>=2u;
   }
   c=select(triple(5),triple(2),line)/255.0;
   ${post.body}`,
  });
  return passes;
}

// Track tangent vectors in the same bottom-left coordinate system as
// the GL shader, while scratch planes follow top-to-bottom source rows.
const field = `
fn atPixel(q:vec2i)->u32{
 let p=clamp(q,vec2i(0),dims()-1);
 return indexAt(vec2i(p.x,dims().y-1-p.y));
}
fn tap(q:vec2f)->u32{return atPixel(nearestTexel((q+0.5)/vec2f(dims()),dims()));}
fn directionAt(j:u32)->vec2f{return unpack4x8unorm(tmp[u32(arg(0))+j]).rg*2.0-1.0;}
`;

function flow(o: FilterOptionValues, n: number): Pass[] {
  const sigma = Number(o.sigma),
    ratio = Number(o.k);
  const samples = Math.max(3, Math.min(30, Math.round(Number(o.flowSamples))));
  const passes: Pass[] = [
    {
      scratch: n * 12,
      prepare: true,
      extra: sobel,
      args: [n],
      body: `
    let v=gradient(p);
    let mag=length(v);
    var t=vec2f(1,0);
    if(mag>1e-5){t=vec2f(-v.y,v.x)/mag;}
    tmp[u32(arg(0))+i]=pack4x8unorm(vec4f(t*0.5+0.5,mag*0.25,1));`,
    },
  ];
  // Refine the tangent field three times, alternating
  // between two planes. The last field is kept until tracing is complete.
  for (let j = 0; j < 3; j++)
    passes.push({
      prepare: true,
      args: j === 1 ? [2 * n, n] : [n, 2 * n],
      half: true,
      extra: field,
      body: `
    let me=unpack4x8unorm(tmp[u32(arg(0))+i]);
    let local=me.rg*2.0-1.0;
    let start=vec2i(p.x,size.y-1-p.y);
    var total=vec2f(0);
    var weights=0.0;
    for(var y=-2;y<=2;y++){
     for(var x=-2;x<=2;x++){
      let near=unpack4x8unorm(tmp[u32(arg(0))+atPixel(start+vec2i(x,y))]);
      let t=near.rg*2.0-1.0;
      let d=dot(local,t);
      let w=abs(d)*((near.b+0.5)*(me.b+0.5))*exp(-f32(x*x+y*y)*0.25);
      total+=t*select(-1.0,1.0,d>=0.0)*w;
      weights+=w;
     }
    }
    var aligned=local;
    if(weights>1e-6){aligned=normalize(total/weights);}
    tmp[u32(arg(1))+i]=pack4x8unorm(vec4f(aligned*0.5+0.5,me.b,1));`,
    });
  passes.push(
    {
      prepare: true,
      half: true,
      extra: field,
      args: [2 * n, n, sigma, ratio],
      body: `
    let t=directionAt(i);
    let normal=normalize(vec2f(-t.y,t.x));
    let start=vec2f(f32(p.x),f32(size.y-1-p.y));
    let widths=vec2f(arg(2),arg(2)*arg(3));
    let radius=i32(min(${MAX_KERNEL}.0,ceil(3.0*widths.y)));
    var total=vec2f(0);
    var weights=vec2f(0);
    for(var j=-radius;j<=radius;j++){
      let d=f32(j);
      let q=clamp(start+normal*d,vec2f(0),res-1);
      let y=unpack4x8unorm(tmp[tap(q)]).r;
      let w=exp(vec2f(-d*d)/(2*widths*widths));
      total+=y*w;
      weights+=w;
    }
    let v=total/weights;
    tmp[u32(arg(1))+i]=pack4x8unorm(vec4f(0.5+0.5*(v.x-v.y),0,0,1));`,
    },
    {
      prepare: true,
      half: true,
      extra: field,
      args: [2 * n, n, samples, Number(o.sharpness), Number(o.threshold)],
      body: `
    let s=arg(2)/3.0;
    let start=vec2f(f32(p.x),f32(size.y-1-p.y));
    var total=unpack4x8unorm(tmp[u32(arg(1))+i]).r;
    var weights=1.0;
    for(var side=-1;side<=1;side+=2){
      var q=start;
      var heading=normalize(directionAt(tap(start)))*f32(side);
      for(var j=1;j<=i32(arg(2));j++){
        q+=heading;
        if(any(q<vec2f(0))||any(q>res-1)){break;}
        let w=exp(-f32(j*j)/(2*s*s));
        let sampleIndex=tap(q);
        total+=unpack4x8unorm(tmp[u32(arg(1))+sampleIndex]).r*w;
        weights+=w;
        let next=normalize(directionAt(sampleIndex));
        heading=select(next,-next,dot(next,heading)<0);
      }
    }
    let d=(total/weights-0.5)*2.0;
    tmp[i]=select(0u,1u,d < -1.0/255.0 && tanh(arg(3)*(d+arg(4))) < -0.5);`,
    },
  );
  return passes;
}
