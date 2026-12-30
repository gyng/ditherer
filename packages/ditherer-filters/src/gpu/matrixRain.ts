import { defaults, optionTypes as rainOptions, rainCells, rainLayout } from "../filters/matrixRain";
import { rainBounds } from "../filters/matrixRainGL";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import type { Pass, Stage } from "./device";

// Each trigger can light the same glyph as several others. Positive
// illumination has the same ordering as its unsigned bit pattern.
const trigger: Pass = {
  args: [],
  atomicScratch: true,
  prepare: true,
  extra: `
  fn value(n:u32)->f32{return bitcast<f32>(atomicLoad(&tmp[n]));}
  fn shine(n:u32,strength:f32){
    atomicMax(&tmp[(u32(arg(0))+n)*4u+2u],bitcast<u32>(strength));
  }`,
  body: `
  let lanes=u32(arg(0));let rows=u32(arg(1));
  let lane=i%lanes;let row=i/lanes;
  let center=vec2i(i32(value(lane*4u+2u)),i32(row)*i32(arg(2))+i32(arg(2))/2);
  let pi=indexAt(center);
  let first=u32(arg(3))+pi*4u;
  let mean=vec3f(value(first),value(first+1u),value(first+2u));
  let change=abs(round(unpack4x8unorm(src[pi]).rgb*255.0)-mean);
  let motion=min(1.0,(change.r+change.g+change.b)/114.0);
  if(arg(4)>0.0){
    let gate=clamp(1.0-arg(5)+motion*arg(5)*4.0,0.0,2.0);
    let at=(lanes+i)*4u+2u;
    let gated=value(at)*gate;
    atomicStore(&tmp[at],bitcast<u32>(gated));
    return;
  }
  let threshold=arg(6);
  if(motion<=threshold){return;}
  let amount=arg(7);
  let strength=min(1.8,(motion-threshold)/max(0.05,1.0-threshold)*(0.9+amount*0.9));
  let trail=max(2u,u32(floor(arg(8)*(0.12+strength*(0.22+amount*0.14))+0.5)));
  let stride=u32(arg(9));let jitter=(u32(arg(10))+lane*3u+row*5u)%stride;
  let spread=u32(arg(11));
  for(var d=0u;d<=trail&&row+d<rows;d++){
    if(d>0u&&(d+jitter)%stride!=0u){continue;}
    var glow=1.05*strength;
    if(d==1u){glow=0.72*strength;}
    if(d>1u){glow=pow(1.0-f32(d)/f32(trail+1u),2.4)*strength*0.45;}
    let targetCell=i+d*lanes;
    shine(targetCell,glow);
    if(spread>0u){
      if(lane>=spread){shine(targetCell-spread,glow*0.55);}
      if(lane+spread<lanes){shine(targetCell+spread,glow*0.55);}
    }
  }`,
};

const raster: Pass = {
  args: [],
  native: true,
  extra: `
  fn dataAt(n:u32)->f32{return bitcast<f32>(tmp[n]);}
  fn glyphAt(uv:vec2u,mode:u32,n:u32,side:u32)->f32{
    let last=side-1u;
    var q=uv;
    if(mode==1u){q.x=last-uv.x;}
    if(mode==2u){q.y=last-uv.y;}
    if(mode==3u){q=vec2u(last)-uv;}
    if(mode==4u){q=vec2u(uv.y,last-uv.x);}
    if(mode==5u){q=vec2u(last-uv.y,uv.x);}
    let pixel=(n*side+q.y)*side+q.x;
    return f32((tmp[u32(arg(9))+pixel/4u]>>(8u*(pixel%4u)))&255u)/255.0;
  }
  fn inkAt(srcRGB:vec3f,illum:f32,b:f32)->vec3f{
    if(arg(8)>0.0){
      if(illum>1.2){
        let v=floor(b*255.0+0.5);
        return floor(vec3f(0.7,1,0.46)*v+0.5);
      }
      let v=floor(b*select(180.0,230.0,illum>0.9)+0.5);
      return floor(vec3f(0.05,1,0.05)*v+0.5);
    }
    let v=srcRGB*255.0;
    let scale=b*230.0/max(1.0,max(v.r,max(v.g,v.b)));
    let shade=floor(v*scale+0.5);
    return select(shade,floor(shade*0.3+floor(b*230.0+0.5)*0.7+0.5),illum>1.2);
  }`,
  body: `
  let lanes=u32(arg(0));let cellHeight=arg(2);
  let ownRow=i32(floor(f32(p.y)/cellHeight));
  let first=max(0.0,ceil((f32(p.x)-arg(5)-arg(3))/arg(4)));
  let last=min(arg(0)-1.0,floor((f32(p.x)+arg(5)-arg(3))/arg(4)));
  let rowReach=i32(arg(6));
  let lightness=lum(c)*arg(7)+(1.0-arg(7));
  var best=vec3f(0,2,0);
  var total=2.0;
  for(var lane=u32(first);lane<min(lanes,u32(first)+128u)&&f32(lane)<=last;lane++){
    let center=dataAt(lane*4u);let width=dataAt(lane*4u+1u);
    for(var row=max(ownRow-rowReach,0);row<=ownRow+rowReach&&row<i32(arg(1));row++){
      let cell=(lanes+lane+lanes*u32(row))*4u;
      let illum=dataAt(cell+2u);
      if(illum<0.01){continue;}
      let extent=max(vec2f(2),floor(vec2f(width,cellHeight)*dataAt(cell+3u)+0.5));
      let corner=floor(vec2f(center-extent.x*0.5,f32(row)*cellHeight+(cellHeight-extent.y)*0.5)+0.5);
      let local=vec2f(p)-corner;
      if(any(local<vec2f(0))||any(local>=extent)){continue;}
      let xy=min(vec2f(arg(10)-1.0),floor(local/extent*arg(10)));
      let a=glyphAt(vec2u(xy),u32(dataAt(cell+1u)),u32(dataAt(cell)),u32(arg(10)));
      if(a<0.05){continue;}
      let b=min(1.0,lightness*min(illum,1.0)*a);
      if(b<0.01){continue;}
      let ink=inkAt(c,illum,b);
      let weight=ink.r+ink.g+ink.b;
      if(any(ink>=vec3f(3))&&weight>total){total=weight;best=ink;}
    }
  }
  c=best/255.0;`,
};

export function rainStage(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { width, height } = req;
  const step = Number(o.columnWidth),
    count = Math.max(
      1,
      Math.round(Math.ceil(width / step) * Number(o.density) * (1 + Number(o.columnOverlap))),
    );
  const bounded = Object.entries(defaults).every(([key, value]) => {
    if (typeof value !== "number") return true;
    const v = o[key];
    const range = (rainOptions[key as keyof typeof defaults] as { range?: number[] }).range;
    return (
      typeof v === "number" && Number.isFinite(v) && (!range || (v >= range[0] && v <= range[1]))
    );
  });
  if (
    !bounded ||
    !Number.isInteger(step) ||
    req.inputBitmap ||
    count > 8192 ||
    count * Math.ceil(height / step) > 1000000 ||
    (o.motionMode !== "GATE" && o.motionMode !== "TRIGGER_DROPS") ||
    (o.charset === "CUSTOM" && String(o.customCharset).length > 256)
  )
    return null;
  return { index, average: true, passes: [{ ...raster }] };
}

// Delay Canvas glyph generation until a draw is actually requested.
// Never rasterise characters in the catalog report or during planning.
export function bindRain(req: WorkerFilterRequest, stage: Stage) {
  const { index } = stage;
  const { width, height, frameIndex } = req;
  const entry = req.chain[index];
  const o = { ...defaults, ...entry.options, _frameIndex: frameIndex };
  const layout = rainLayout(width, height, o);
  if (!layout) return false;
  const params = rainCells(layout);
  const {
    laneCount,
    rows,
    charH,
    laneOrigin,
    largestGlyph,
    sourceInfluence,
    classicGreen,
    bitmapCellSize,
    charBitmaps,
    laneInfo,
    cellData,
  } = params;
  const { spacing, laneReach } = rainBounds(params);
  const atlasSize = bitmapCellSize * bitmapCellSize * charBitmaps.length;
  if (charBitmaps.length * bitmapCellSize > 8192) return false;
  const atlas = new Uint8Array(Math.ceil(atlasSize / 4) * 4);
  for (const [i, bits] of charBitmaps.entries())
    atlas.set(bits, i * bitmapCellSize * bitmapCellSize);
  const start = laneInfo.length + cellData.length;
  const { motionSensitivity, motionMode, motionDropStrength, trailLength, columnOverlap } = o;
  stage.uploads = [laneInfo.buffer, cellData.buffer, atlas.buffer];
  stage.passes[0].args = [
    laneCount,
    rows,
    charH,
    laneOrigin,
    spacing,
    laneReach,
    +(largestGlyph > 1),
    sourceInfluence,
    +classicGreen,
    start,
    bitmapCellSize,
  ];
  const mean = req.emaMaps?.[entry.id];
  if (motionSensitivity > 0 && mean?.byteLength === width * height * 16) {
    stage.uploads.push(mean);
    const threshold = Math.max(0.04, 0.42 - motionSensitivity * (0.07 + motionDropStrength * 0.02));
    const spread = Math.round(columnOverlap * 1.5 + Math.max(0, motionDropStrength - 1));
    stage.passes.unshift({
      ...trigger,
      count: laneCount * rows,
      args: [
        laneCount,
        rows,
        charH,
        start + atlas.length / 4,
        +(String(motionMode) === "GATE"),
        motionSensitivity,
        threshold,
        motionDropStrength,
        trailLength,
        motionDropStrength > 1.3 ? 1 : 2,
        frameIndex & 1,
        spread,
      ],
    });
  }
  return true;
}
