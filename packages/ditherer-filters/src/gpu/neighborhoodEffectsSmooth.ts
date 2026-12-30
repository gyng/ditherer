import { resolveBilateralWorkFactor } from "../filters/bilateralBlur";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";
import { sigmaForRadius } from "../filters/opticalConvolutionContracts";
import { gaussian } from "./half";

// Guide, horizontal signal and vertical signal share three RGBA16F planes at
// the selected resolution. The last pass reconstructs against the full input.
export function bilateral(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  if ("useDownsample" in o || "downsampleFactor" in o) return null;
  const requested =
    o.workingResolution === "FULL"
      ? 1
      : o.workingResolution === "HALF"
        ? 2
        : o.workingResolution === "QUARTER"
          ? 4
          : 0;
  if (!requested) return null;
  const factor = resolveBilateralWorkFactor(w, h, requested);
  if (!factor) return null;
  const width = Math.ceil(w / factor),
    height = Math.ceil(h / factor);
  const count = width * height;
  const scratch = count * 24;
  const spatial = Number(o.sigmaSpatial),
    range = Number(o.sigmaRange);
  if (spatial < 1 || spatial > 12 || range < 1 || range > 100) return null;
  const sigma = spatial / factor;
  const radius = Math.max(1, Math.ceil(2 * sigma));
  const args = [width, height, factor, count, radius, sigma, range];
  const extra = `
fn workIndex(q:vec2i) -> u32 {
  let extent = vec2i(i32(arg(0)),i32(arg(1)));
  let at = clamp(q,vec2i(0),extent-1);
  return u32(at.y*extent.x+at.x);
}
fn rangeWeight(diff:vec3f) -> f32 {
  let d = diff*255.0;
  return exp(-dot(d,d)/(2.0*arg(6)*arg(6)));
}
`;
  const work = `
  let at = vec2i(i32(i)%i32(arg(0)), i32(i)/i32(arg(0)));
  let factor = i32(arg(2));
  let n = u32(arg(3));`;
  const passes: Pass[] = [
    {
      args,
      scratch,
      count,
      half: true,
      prepare: true,
      body:
        work +
        `
  let origin = at*factor;
  let extent = min(size-origin,vec2i(factor));
  var sum = vec3f(0);
  for (var y=0; y<extent.y; y++) {
    for (var x=0; x<extent.x; x++) {
      sum += working(sampleAt(origin+vec2i(x,y)).rgb);
    }
  }
  storeFloat(i,asHalf(vec4f(sum/f32(extent.x*extent.y),1.0)));`,
    },
  ];
  for (const horizontal of [true, false]) {
    passes.push({
      args,
      scratch,
      count,
      extra,
      half: true,
      prepare: true,
      body:
        work +
        `
  let center = getFloat(i).rgb;
  let r = i32(arg(4));
  let spatial = 2.0*arg(5)*arg(5);
  var sum = vec3f(0);
  var weight = 0.0;
  for (var j=-r; j<=r; j++) {
    let index = workIndex(at+vec2i(${horizontal ? "j,0" : "0,j"}));
    let guide = getFloat(index).rgb;
    let signal = ${horizontal ? "guide" : "getFloat(n+index).rgb"};
    let k = exp(-f32(j*j)/spatial)*rangeWeight(center-guide);
    sum += signal*k;
    weight += k;
  }
  storeFloat(${horizontal ? "n" : "2u*n"}+i,asHalf(vec4f(sum/weight,1.0)));`,
    });
  }
  passes.push({
    args,
    scratch,
    extra,
    body: `
  let offset = 2u*u32(arg(3));
  if (arg(2)==1.0) {
    c = shown(getFloat(offset+i).rgb);
  } else {
    let center = working(c);
    let at = pos/arg(2)-0.5;
    let base = vec2i(floor(at));
    var sum = vec3f(0);
    var weight = 0.0;
    for (var y=-1; y<=1; y++) {
      for (var x=-1; x<=1; x++) {
        let q = base+vec2i(x,y);
        let index = workIndex(q);
        let delta = vec2f(q)-at;
        let k = exp(-dot(delta,delta)/2.0)*rangeWeight(center-getFloat(index).rgb);
        sum += getFloat(offset+index).rgb*k;
        weight += k;
      }
    }
    if (weight>1e-6) { c = shown(sum/weight); }
  }`,
  });
  return passes;
}

// The GL implementation stores each completed iteration in RGBA16F.
// Keep two disjoint planes and preserve that rounding at every step.
export function diffuse(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const iterations = Math.round(Number(o.iterations));
  const kappa = Number(o.kappa),
    lambda = Number(o.lambda);
  if (
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > 50 ||
    kappa < 1 ||
    kappa > 200 ||
    lambda < 0.05 ||
    lambda > 0.25
  )
    return null;
  const scratch = w * h * 16;
  const passes: Pass[] = [];
  for (let j = 0; j < iterations; j++) {
    const last = j === iterations - 1;
    const extra = `
fn value(q:vec2i) -> vec3f {
  return ${j === 0 ? "sampleAt(q).rgb" : "getFloat(u32(arg(3))+indexAt(q)).rgb"};
}
fn flux(delta:vec3f) -> vec3f {
  let g = length(delta)*(255.0/sqrt(3.0));
  let t = g/arg(0);
  let weight = select(exp(-t*t),1.0/(1.0+t*t),arg(2)>0.0);
  return weight*delta;
}
`;
    passes.push({
      args: [
        kappa,
        lambda,
        +(o.conductance === "QUADRATIC"),
        (1 - (j % 2)) * w * h,
        (j % 2) * w * h,
      ],
      scratch,
      extra,
      half: true,
      prepare: !last,
      body: `
  let center = value(p);
  let north = flux(value(p-vec2i(0,1))-center);
  let south = flux(value(p+vec2i(0,1))-center);
  let west = flux(value(p-vec2i(1,0))-center);
  let east = flux(value(p+vec2i(1,0))-center);
  let next = clamp(center + arg(1)*(north+south+west+east),vec3f(0),vec3f(1));
  ${last ? "c = asHalf(vec4f(next,1.0)).rgb;" : "storeFloat(u32(arg(4))+i,asHalf(vec4f(next,1.0)));"}`,
    });
  }
  return passes;
}

// Orton, Tilt Shift and Halation share the linear-light blur, but use
// different extraction and compositing rules around it.
export function lens(
  mode: "Orton" | "Tilt Shift" | "Halation",
  o: FilterOptionValues,
  w: number,
  h: number,
): Pass[] | null {
  const sigma = Number(mode === "Tilt Shift" ? o.blurAmount : o.radius);
  if (!Number.isFinite(sigma) || sigma < 0.5 || sigma > 60) return null;
  let args: number[], composite: string;
  let initial = "storeFloat(i,asHalf(vec4f(light(c),alpha)));";
  switch (mode) {
    case "Orton":
      args = [Number(o.strength), Number(o.contrast), Number(o.saturation)];
      composite = `
  let lin = light(c);
  let glow = 1.0 - (1.0-lin)*(1.0-getFloat(i).rgb);
  let graded = (screen(mix(lin,glow,arg(0)))-0.5)*(1.0+arg(1))+0.5;
  c = mix(vec3f(lum(graded)),graded,arg(2));`;
      break;
    case "Tilt Shift":
      args = [
        h * Number(o.focusPosition),
        (h * Number(o.focusWidth)) / 2,
        h * 0.3,
        Number(o.saturationBoost),
      ];
      composite = `
  let distanceFromFocus = abs(f32(p.y)-arg(0))-arg(1);
  let blend = smoothstep(0.0,1.0,distanceFromFocus/arg(2));
  let mixed = screen(mix(light(c),getFloat(i).rgb,blend));
  c = mix(vec3f(lum(mixed)),mixed,1.0+arg(3));`;
      break;
    case "Halation":
      if (!Array.isArray(o.tint) || o.tint.length < 3) return null;
      args = [
        Number(o.strength),
        Number(o.threshold) / 255,
        ...o.tint.slice(0, 3).map((v) => v / 255),
      ];
      initial = `
  let lin = light(c);
  let excess = max(0.0,lum(lin)-light(vec3f(arg(1))).r);
  let highlight = mix(light(triple(2)),lin,0.3)*excess;
  storeFloat(i,asHalf(vec4f(highlight,alpha)));`;
      composite = `
  let glow = getFloat(i).rgb*arg(0);
  c = screen(1.0-(1.0-light(c))*(1.0-glow));`;
      break;
  }
  return [
    { args, half: true, prepare: true, scratch: w * h * 8, body: initial },
    ...gaussian(w * h, sigma, Math.ceil(3 * sigma), "scratch"),
    { args, body: composite },
  ];
}

// The GL filter uses separate RGBA8 targets. Keep both rounding steps
// before the subtraction, including the second blur in band-pass mode.
export function frequency(o: FilterOptionValues, width: number, height: number): Pass[] | null {
  const mode = ["LOW", "HIGH", "BAND"].indexOf(String(o.mode));
  const radius = Number(o.radius),
    span = Number(o.bandWidth),
    gain = Number(o.gain);
  if (
    mode < 0 ||
    ![radius, span].every((r) => Number.isInteger(r) && r >= 1 && r <= 24) ||
    gain < 0 ||
    gain > 4
  )
    return null;
  const args = [
    mode,
    gain,
    radius,
    sigmaForRadius(radius),
    radius + span,
    sigmaForRadius(radius + span),
  ];
  const blur = (horizontal: boolean) => `
 fn blur(q:vec2i,plane:u32)->vec3f{
   let r=i32(arg(2u+2u*plane));
   let sigma=arg(3u+2u*plane);
   let factor=1.0/(2.0*sigma*sigma);
   var sum=vec3f(0);var total=0.0;
   for(var j=-r;j<=r;j++){
     let weight=exp(-f32(j*j)*factor);
     let point=q+${horizontal ? "vec2i(j,0)" : "vec2i(0,-j)"};
     sum+=weight*${horizontal ? "sampleAt(point).rgb" : "unpack4x8unorm(tmp[plane*u32(params[3])+indexAt(point)]).rgb"};
     total+=weight;
   }
   return sum/total;
 }`;
  return [
    {
      args,
      prepare: true,
      scratch: width * height * (mode === 2 ? 8 : 4),
      extra: blur(true),
      body: `
   tmp[i]=pack4x8unorm(vec4f(blur(p,0u),1));
   if(arg(0)==2.0){tmp[i+u32(params[3])]=pack4x8unorm(vec4f(blur(p,1u),1));}`,
    },
    {
      args,
      native: true,
      extra: blur(false),
      body: `
   let a=unpack4x8unorm(pack4x8unorm(vec4f(blur(p,0u),1))).rgb;
   if(arg(0)==0.0){c=a;}
   else{
     var detail=c-a;
     if(arg(0)==2.0){
       let b=unpack4x8unorm(pack4x8unorm(vec4f(blur(p,1u),1))).rgb;
       detail=a-b;
     }
     c=(128.0+detail*255.0*arg(1))/255.0;
   }`,
    },
  ];
}
