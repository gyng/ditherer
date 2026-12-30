import { wake } from "./wake";
import { getGLCtx } from "../gl/index";
import { inkSettings } from "../filters/temporalInkDrying";
import { readTexture, textureFrame } from "../utils/temporalTextures";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import type { Stage, Pass } from "./device";

const keys = new Map([
  ["Poster Hold", "temporalPosterHold:state"],
  ["Ink Drying", "temporalInkDrying:state"],
  ["Motion Relief", "temporalRelief:energy"],
  ["Wake Turbulence", "wakeTurbulence:energy"],
]);
export const stateEffects = new Set(keys.keys());

// Keep these RGBA8 snapshots in framebuffer order. The first argument
// selects whether this frame can sample a previous state.
const state = `
fn stateAt(p:vec2i)->u32{
 return indexAt(vec2i(p.x,dims().y-1-p.y));
}
fn readState(k:u32)->vec4f{return unpack4x8unorm(tmp[k]);}
fn writeState(k:u32,v:vec3f){tmp[k]=pack4x8unorm(vec4f(v,1));}
`;

function poster(o: FilterOptionValues): Pass {
  const levels = Math.max(2, Math.round(Number(o.levels)));
  return {
    extra: state,
    native: true,
    args: [
      0,
      levels,
      Math.max(0, Number(o.holdThreshold)) / 255,
      Math.max(0.01, Number(o.releaseSpeed)),
    ],
    body: `
  let maxBand=arg(1)-1.0;
  let luma=lum(c);
  let dest=clamp(floor(luma*maxBand+0.5),0.0,maxBand);
  let j=stateAt(p);
  var band=dest;
  var pressure=0.0;
  if(arg(0)>0.0){
    let last=readState(j);
    band=floor(last.r*maxBand+0.5);
    pressure=last.g;
    if(band==dest){pressure=max(0.0,pressure-arg(3)*0.5);}
    else{
      let delta=abs(dest/maxBand-band/maxBand);
      if(delta>arg(2)){
        let push=(delta-arg(2))/max(1.0/255.0,1.0-arg(2))+0.15;
        pressure+=push*arg(3);
        if(pressure>=1.0){band=dest;pressure=0.0;}
      }else{pressure=max(0.0,pressure-arg(3)*0.25);}
    }
  }
  let held=band/maxBand;
  writeState(u32(params[3])+j,vec3f(held,pressure,0.0));
  c*=held/max(1.0/255.0,luma);`,
  };
}

function ink(o: FilterOptionValues): Pass[] {
  const { inkThreshold, dryRate, styleId, darkenAmount, edgeShrink, paperBleed, paperWarmth } =
    inkSettings(o);
  return [
    {
      prepare: true,
      extra: state,
      args: [0, inkThreshold / 255, dryRate],
      body: `
  let j=stateAt(p);
  var last=vec2f(0);
  if(arg(0)>0.0){last=readState(j).rg;}
  let fresh=clamp((arg(1)-lum(c))/max(1.0/255.0,arg(1)),0.0,1.0);
  let pigment=max(fresh,last.g*(1.0-arg(2)*0.45));
  let wet=max(max(fresh,last.r*(1.0-arg(2))),pigment*0.7);
  writeState(j+u32(params[3]),vec3f(wet,pigment,0));`,
    },
    {
      native: true,
      extra: state,
      args: [0, styleId, darkenAmount, edgeShrink, paperBleed, paperWarmth],
      body: `
  let n=u32(params[3]);
  let st=readState(n+stateAt(p));
  let first=select(0u,n,arg(0)==0.0);
  var neighbor=st.r;
  for(var y=-1;y<=1;y++){
    for(var x=-1;x<=1;x++){
      neighbor=max(neighbor,readState(first+stateAt(p+vec2i(x,y))).r);
    }
  }
  let brush=arg(1)==1.0;
  let marker=arg(1)==2.0;
  let dry=1.0-st.r;
  let core=max(0.0,st.g*(1.0-arg(3)*dry));
  let bleed=neighbor*arg(4);
  let halo=clamp((bleed-core*select(0.4,0.22,marker))*select(0.55,0.72,brush)
              *(1.0+dry*select(0.35,0.15,marker)),0.0,1.0);
  let amount=clamp(core*arg(2)+st.r*select(select(0.18,0.24,brush),0.12,marker),0.0,1.0);
  let warmth=halo*arg(5)*(0.55+dry*0.45);
  let weight=select(select(0.9,0.8,brush),0.86,marker);
  let tint=select(select(vec3f(10,10,18),vec3f(18,16,24),brush),vec3f(64,52,68),marker)/255.0;
  c=c*(1.0-amount*weight)+tint*amount+vec3f(214,188,156)/255.0*halo+vec3f(234,219,190)/255.0*warmth;`,
    },
  ];
}

function relief(stage: Stage, req: WorkerFilterRequest, o: FilterOptionValues) {
  const { id } = req.chain[stage.index];
  const bytes = req.width * req.height * 4;
  const prev = req.prevInputs[id],
    ema = req.emaMaps[id];
  const useMean = o.source === "EMA" && ema?.byteLength === 4 * bytes;
  const input = o.source === "PREVIOUS_FRAME" && prev?.byteLength === bytes ? prev : undefined;
  stage.history = { id, needsInput: true, inputOnly: true, input, output: undefined };
  stage.average = true;
  if (useMean) stage.uploads = [ema];
  const angle = (Number(o.lightAngle) * Math.PI) / 180;
  const decay = Math.min(1, Math.max(0, Number(o.decay)));
  // A previous-input plane, optionally the float EMA, then the two state grids.
  const offset = useMean ? 5 : 1;
  stage.passes = [
    {
      prepare: true,
      extra: state,
      args: [0, offset, useMean ? 2 : input ? 1 : 0, 1 - decay],
      body: `
  let n=u32(params[3]);
  let j=u32(arg(1))*n+stateAt(p);
  var difference=vec3f(0);
  if(arg(2)==1.0){difference=c-unpack4x8unorm(tmp[i]).rgb;}
  if(arg(2)==2.0){
    let k=n+4u*i;
    // Keep the scale and subtraction together. A rounded intermediate at
    // a half-byte tie changes the state and hence four neighboring slopes.
    difference=c-bitcast<vec3f>(vec3u(tmp[k],tmp[k+1u],tmp[k+2u]))*(1.0/255.0);
  }
  var last=0.0;
  if(arg(0)>0.0){last=readState(j).r;}
  let d=abs(difference);
  let energy=max((d.r+d.g+d.b)/3.0,floor(last*255.0*arg(3))/255.0);
  writeState(j+n,vec3f(energy));`,
    },
    {
      native: true,
      extra: state,
      args: [
        0,
        offset + 1,
        Math.cos(angle),
        Math.sin(angle),
        Number(o.depth) * (o.invert ? -1 : 1),
      ],
      body: `
  let base=u32(params[3])*u32(arg(1));
  let gx=readState(base+stateAt(p+vec2i(1,0))).r-readState(base+stateAt(p-vec2i(1,0))).r;
  let gy=readState(base+stateAt(p-vec2i(0,1))).r-readState(base+stateAt(p+vec2i(0,1))).r;
  let shade=clamp(0.5+(gx*arg(2)+gy*arg(3))*arg(4)+readState(base+stateAt(p)).r*0.35,0.0,1.0);
  c=vec3f(lum(c)*0.35+shade*0.65);`,
    },
  ];
}

export function statePass(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { filterName } = req.chain[index];
  const stage: Stage = {
    index,
    passes: [],
    snapshot: { bytes: req.width * req.height * 4, scratch: 0 },
  };
  if (filterName === "Poster Hold") stage.passes = [poster(o)];
  else if (filterName === "Ink Drying") stage.passes = ink(o);
  else if (filterName === "Motion Relief") relief(stage, req, o);
  else if (filterName === "Wake Turbulence") wake(stage, req, o);
  else return null;
  return stage;
}

export function bindState(req: WorkerFilterRequest, stage: Stage, trial: boolean) {
  const { index, snapshot } = stage;
  const { filterName, place } = req.chain[index];
  const key = keys.get(filterName);
  if (!key || !snapshot) return null;
  const floatRed = filterName === "Wake Turbulence";
  if (floatRed && !getGLCtx()?.gl.getExtension("EXT_color_buffer_float")) return null;
  const config = filterName === "Poster Hold" ? String(stage.passes[0].args[1]) : "";
  const frame = textureFrame(
    key,
    req.width,
    req.height,
    {
      _frameIndex: req.frameIndex,
      _chainIndex: place ?? index,
      _chainEntryId: req.chain[index].id,
    },
    config,
    trial,
  );
  if (frame.previous) {
    const bytes = readTexture(frame.previous, floatRed);
    if (!bytes) return null;
    snapshot.previous = bytes;
    for (const pass of stage.passes) pass.args[0] = 1;
  }
  return () => {
    if (snapshot.next) frame.commit(snapshot.next);
  };
}
