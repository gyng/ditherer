import { getOrderedThresholdMapPreview } from "../filters/ordered";
import { DITHER_LEVELS_WGSL } from "../filters/ditherLevelsContracts";
import { stableSettings } from "../filters/stableDither";
import { readStableSnapshot, stableTimeline } from "../filters/stableDitherState";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import { matchColors } from "./palette";
import type { Pass, Stage } from "./device";
import { stableSearchPass } from "./stableDither";

// Scratch layout in u32s, for n pixels and m 16x16 blocks:
//   n previous pixels, two snapshots of (2m carried offsets + 2n held
//   colors), m motion vectors and 2m settled vectors. A half-float pair
//   can begin on an odd index when both dimensions are odd.
const planes = `
fn readHalf(k:u32)->vec4f{
  return vec4f(unpack2x16float(tmp[k]),unpack2x16float(tmp[k+1u]));
}
fn writeHalf(k:u32,value:vec4f){
  tmp[k]=pack2x16float(value.xy); tmp[k+1u]=pack2x16float(value.zw);
}
fn blockAt(b:vec2i,grid:vec2i)->u32 {
  let q=clamp(b,vec2i(0),grid-1);
  return u32(q.x+q.y*grid.x);
}
`;
const grid = `
 let n=u32(size.x*size.y);
 let blocks=(size+15)/16;
 let m=u32(blocks.x*blocks.y);
 let b=vec2i(i32(i)%blocks.x,i32(i)/blocks.x);`;

// Regularize ambiguous block matches using the same luma samples, motion
// penalty and optional Lucas–Kanade step as the GL implementation.
function settle(count: number, refine: boolean): Pass {
  return {
    count,
    prepare: true,
    half: true,
    args: [+refine],
    extra:
      planes +
      `
fn oldLight(q:vec2i)->f32{return lum(unpack4x8unorm(tmp[indexAt(q)]).rgb)*255.0;}
fn newLight(q:vec2i)->f32{return lum(sampleAt(q).rgb)*255.0;}
fn miss(corner:vec2i,by:vec2i)->f32{
  let span=min(dims()-corner,vec2i(16));
  var sum=0.0;
  for(var y=1;y<span.y;y+=2){
    for(var x=1;x<span.x;x+=2){
      let at=corner+vec2i(x,y);
      sum+=abs(newLight(at)-oldLight(at+by));
    }
  }
  return sum/f32(max(1,(span.x/2)*(span.y/2)));
}
fn refineMotion(corner:vec2i,best:vec2i)->vec2f{
  var a=vec3f(0);
  var d=vec2f(0);
  for(var y=1;y<16;y+=2){
    for(var x=1;x<16;x+=2){
      let at=corner+vec2i(x,y);
      let q=at+best;
      if(any(at>=dims())||any(q<vec2i(1))||any(q>=dims()-1)){continue;}
      let g=vec2f(oldLight(q+vec2i(1,0))-oldLight(q-vec2i(1,0)),
                  oldLight(q+vec2i(0,1))-oldLight(q-vec2i(0,1)))*0.5;
      a+=g.xxy*g.xyy;
      d+=g*(newLight(at)-oldLight(q));
    }
  }
  let tr=a.x+a.z;
  let det=a.x*a.z-a.y*a.y;
  if(tr>100.0 && det>0.02*tr*tr){
    let inv=mat2x2f(vec2f(a.z,-a.y),vec2f(-a.y,a.x))*(1.0/det);
    return clamp(inv*d,vec2f(-0.75),vec2f(0.75));
  }
  return vec2f(0);
}
`,
    body:
      grid +
      `
 var around:array<vec2i,9>;
 for(var j=0;j<9;j++){
   let at=blockAt(b+vec2i(j%3,j/3)-1,blocks);
   let value=i32(tmp[5u*n+4u*m+at]);
   around[j]=vec2i(value%25,value/25)-12;
 }
 var best=vec2i(0);
 var least=1e9;
 var error=0.0;
 for(var j=-1;j<9;j++){
   var by=vec2i(0);
   if(j>=0){
     by=around[j];
     var duplicate=all(by==vec2i(0));
     for(var k=0;k<j;k++){duplicate=duplicate||all(by==around[k]);}
     if(duplicate){continue;}
   }
   var apart=0.0;
   for(var k=0;k<9;k++){apart+=min(length(vec2f(by-around[k])),2.0)/18.0;}
   let found=miss(b*16,by);
   let cost=select(found*1.35+1.0,found,j<0)+2.0*apart;
   if(cost<least){least=cost;best=by;error=found;}
 }
 var refined=vec2f(best);
 if(arg(0)>0.0 && error>0.01 && error<=24.0){
   refined+=refineMotion(b*16,best);
 }
 writeHalf(5u*n+5u*m+2u*i,asHalf(vec4f(refined,error,1.0)));`,
  };
}

// The most-overlapping prior offset wins. Keep it wrapped to a whole
// pattern so long pans never exhaust half-float subpixel precision.
function carry(count: number, stick: number, scale: number): Pass {
  return {
    count,
    prepare: true,
    half: true,
    args: [stick, scale * 64],
    extra: planes,
    body:
      grid +
      `
 let dest=3u*n+2u*m+2u*i;
 let found=readHalf(5u*n+5u*m+2u*i);
 if(found.z>24.0){
   writeHalf(dest,asHalf(vec4f(0.0,0.0,-9999.0,-9999.0)));
   return;
 }
 let motion=found.xy;
 if(all(motion==vec2f(0))){
   writeHalf(dest,vec4f(readHalf(n+2u*i).rg,motion));
   return;
 }
 let low=vec2f(b*16)+motion-8.0;
 let high=low+32.0;
 let origin=vec2i(floor(low/16.0));
 var offsets:array<vec2f,9>;
 var areas:array<f32,9>;
 for(var j=0;j<9;j++){
    let at=origin+vec2i(j%3,j/3);
    let corner=vec2f(at*16);
    let span=max(min(high,corner+16.0)-max(low,corner),vec2f(0));
    let inside=all(at>=vec2i(0))&&all(at<blocks);
    offsets[j]=readHalf(n+2u*blockAt(at,blocks)).rg;
    areas[j]=select(0.0,span.x*span.y,inside);
 }
 var offset=vec2f(0);
 var most=-1.0;
 for(var j=0;j<9;j++){
    var area=0.0;
    for(var k=0;k<9;k++){
      if(distance(offsets[j],offsets[k])<0.01){area+=areas[k];}
    }
    if(area>most){most=area;offset=offsets[j];}
 }
 let v=offset+motion*arg(0);
 let wrap=arg(1);
 let wrapped=v-wrap*floor((v+0.5*wrap)/wrap);
 writeHalf(dest,asHalf(vec4f(wrapped,motion)));`,
  };
}

const byColor = `
 let base=8u+u32(cells.x*cells.y);
 let first=nearestColor(calm.rgb,base);
 var second=first;
 let a=working(first);
 let delta=working(calm.rgb)-a;
 var least=dot(delta,delta);
 var share=0.0;
 for(var j=0u;j<u32(arg(base));j++){
   let color=triple(base+3u+6u*j);
   let line=working(color)-a;
   let length2=dot(line,line);
   if(length2<1e-6){continue;}
   let t=clamp(dot(delta,line)/length2,0.0,1.0);
   let miss=delta-line*t;
   let cost=dot(miss,miss)+length2*0.02*t*(1.0-t);
   if(cost<least){least=cost;second=color;share=t;}
 }
 let rises=lum(second)>=lum(first);
 let low=select(second,first,rises);
 let high=select(first,second,rises);
 c=select(low,high,select(1.0-share,share,rises)>cut);`;

const byLevel = `
 let count=arg(3)-1.0;
 if(count<=0.0){
   c=vec3f(0);
 }else if(count>=255.0){
   c=calm.rgb;
 }else{
   c=pickLevel(calm.rgb,vec3f(count),vec3f(cut),false);
 }`;

// Fuse color stabilization and dithering, retaining the intermediate
// RGBA16F rounding so that even a threshold tie gets the same input.
const finish = `
 let n=u32(size.x*size.y);
 let blocks=(size+15)/16;
 let m=u32(blocks.x*blocks.y);
 let at=blockAt(p/16,blocks);
 let next=3u*n+2u*m;
 var carried=vec4f(0);
 if(arg(0)==2.0){
    carried=readHalf(next+2u*at);
 }else{
    if(arg(0)==1.0){carried=readHalf(n+2u*at);}
    if(i<m){
      var save=vec4f(0);
      if(arg(0)==1.0){save=readHalf(n+2u*i);}
      writeHalf(next+2u*i,save);
    }
 }
 var now=c;
 let q=pos+carried.ba;
 if(arg(0)>0.0 && all(q>=vec2f(0)) && all(q<res)){
   let source=vec2i(vec2f(q.x,res.y-q.y));
   if(source.y<size.y){
     let was=readHalf(n+2u*m+2u*indexAt(source));
     let off=abs(c-was.rgb);
     if(was.a>0.5 && max(max(off.r,off.g),off.b)<arg(2)*0.15){
       now=mix(was.rgb,c,0.1);
     }
   }
 }
 let held=asHalf(vec4f(now,1));
 let inverted=u32((size.y-p.y-1)*size.x+p.x);
 writeHalf(next+2u*m+2u*inverted,held);
 let original=vec4f(c,1);
 let calm=select(held,original,abs(held-original)<vec4f(1.0/2048.0));
 let cells=vec2i(i32(arg(6)),i32(arg(7)));
 let point=vec2i(floor((pos+carried.rg)/arg(1)));
 let cell=(point%cells+cells)%cells;
 let value0=arg(8u+u32(cell.y*cells.x+cell.x));
 var threshold=unpack2x16float(pack2x16float(vec2f(value0))).x;
 if(arg(5)>0.0){threshold=fract(threshold+(arg(4)-0.5)*arg(5));}
 let cut=mix(0.999,0.001,threshold);
`;

export function stablePass(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { id } = req.chain[index];
  const { width, height, frameIndex } = req;
  const cells = Math.ceil(width / 16) * Math.ceil(height / 16);
  const pixels = width * height;
  const { scale, hold, stick, pattern, levels, palette, noise } = stableSettings(o);
  const swatches = palette.options?.colors;
  const match = swatches?.length ? matchColors(palette) : null;
  if (swatches?.length && !match) return null;
  const { thresholdMap } = getOrderedThresholdMapPreview(pattern);
  const phase = (frameIndex * 0.61803398875) % 1;
  const prior = req.prevInputs[id];
  const input = prior?.byteLength === pixels * 4 ? prior : undefined;
  return {
    index,
    history: { id, input, needsInput: true, inputOnly: true, output: undefined },
    snapshot: { bytes: 8 * (pixels + cells), scratch: 12 * cells },
    passes: [
      stableSearchPass(cells),
      settle(cells, !!o.opticalFlow),
      carry(cells, stick, scale),
      {
        native: true,
        half: true,
        args: [
          0,
          scale,
          hold,
          levels,
          phase,
          req.isAnimating ? noise : 0,
          thresholdMap[0].length,
          thresholdMap.length,
          ...thresholdMap.flat(),
          ...(match?.args ?? []),
        ],
        extra: planes + (match?.extra ?? DITHER_LEVELS_WGSL),
        body: finish + (match ? byColor : byLevel),
      },
    ],
  };
}

export function bindStable(req: WorkerFilterRequest, stage: Stage, trial: boolean) {
  const { index, snapshot } = stage;
  if (!snapshot) return null;
  const slot = req.chain[index].place ?? index;
  const frame = stableTimeline(
    req.width,
    req.height,
    slot,
    req.frameIndex,
    req.isAnimating,
    !!stage.history?.input,
    trial,
    req.chain[index].id,
  );
  if (!frame.valid) return null;
  if (frame.mode !== "reset") {
    const previous = readStableSnapshot(frame, req.width, req.height);
    if (!previous || (!stage.history?.input && frame.mode === "motion")) return null;
    snapshot.previous = previous;
  }
  if (frame.mode !== "motion") stage.passes = stage.passes.slice(-1);
  const finish = stage.passes[stage.passes.length - 1];
  finish.args[0] = frame.mode === "motion" ? 2 : frame.mode === "repeat" ? 1 : 0;
  return () => {
    if (snapshot.next) frame.commit(snapshot.next);
  };
}
