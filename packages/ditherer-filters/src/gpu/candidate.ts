import {
  ALGO,
  COLORSPACE,
  NC_BAYER_4X4,
  paletteColorsFor,
  thresholdMaps,
} from "../filters/nCandidateDither";
import { MAX_N, MAX_PAL, NC_SPACE, preparePalette } from "../filters/nCandidateDitherGL";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

// Specialize common small palettes so the inner search can read fixed
// storage offsets. Other sizes share a loop to keep pipeline count bounded.
function forEachColor(count: number, body: string) {
  if (count === 8 || count === 16)
    return Array.from({ length: count }, (_, k) => `{let k=${k}u;${body}}`).join("\n");
  if (count > 16) {
    // Share one loop across large palettes. The final eight swatches may
    // overlap the previous group. Only a strictly better score can win,
    // and weights change after the search, so repeats cannot affect ties.
    const group = Array.from({ length: 8 }, (_, k) => `{let k=offset+${k}u;${body}}`).join("\n");
    return `for(var base=0u;base<u32(arg(0));base+=8u){
      let offset=min(base,u32(arg(0))-8u);
      ${group}
    }`;
  }
  return `for(var k=0u;k<u32(arg(0));k++){${body}}`;
}

function nearest(count: number) {
  const visit = `
    let delta=q-workAt(k);
    let score=dot(delta,delta);
    if(score<least){least=score;best=k;}`;
  return `
fn workAt(k:u32)->vec3f{return triple(8u+6u*k);}
fn closest(q:vec3f)->u32{
  var best=0u;
  var least=1e30;
  ${forEachColor(count, visit)}
  return best;
}`;
}

const knoll = `
  var err=vec3f(0);
  for(var j=0u;j<n;j++){
    let index=closest(goal+err*arg(2));
    weights[index]+=1.0;
    err+=goal-workAt(index);
  }
  let total=f32(n);`;

const sweep = `
      for(var s=0u;s<u32(arg(4));s++){
        let t=arg(3)+f32(s)*((1.0-arg(3))/arg(4));
        let point=mix(mean,ink,t);
        let dv=goal-point;
        var score=dot(dv,dv);
        if(arg(5)>0.0){
          let lw=vec3f(0.309,0.609,0.082);
          let d=dot(goal,lw)-dot(point,lw);
          score=dot(dv*dv,lw)*0.75+d*d;
        }
        if(score<least){least=score;bestK=k;bestT=t;}
      }`;

const exact = `
      let delta=ink-mean;
      let d2=dot(delta,delta);
      var ratio=0.0;
      if(d2>=1e-9){ratio=dot(goal-mean,delta)/d2;}
      let t=clamp(ratio,arg(3),0.975);`;

function movingAverage(algorithm: string, count: number) {
  const fit = algorithm === ALGO.EMA_CONSTANT ? "let t=arg(2);" : exact;
  const search =
    algorithm === ALGO.EMA_SWEEP
      ? sweep
      : fit +
        `
      let dv=goal-mix(mean,ink,t);
      let score=dot(dv,dv);
      if(score<least){least=score;bestK=k;bestT=t;}`;
  return `
  let first=closest(goal);
  var mean=workAt(first);
  weights[first]=1.0;
  for(var j=0u;j<n;j++){
    var bestK=0u;
    var bestT=0.0;
    var least=1e30;
    ${forEachColor(count, "let ink=workAt(k);" + search)}
    weights[bestK]+=bestT;
    mean=mix(mean,workAt(bestK),bestT);
  }
  var total=0.0;
  for(var k=0u;k<count;k++){total+=weights[k];}
  total=max(total,1e-6);`;
}

export function candidate(o: FilterOptionValues, linearize: boolean): Pass[] | null {
  const algorithm = String(o.algo);
  if (
    !Object.prototype.hasOwnProperty.call(ALGO, algorithm) ||
    !Object.prototype.hasOwnProperty.call(COLORSPACE, String(o.colorspace)) ||
    ![o.candidates, o.sweepTests, o.minT, o.constantT, o.strength].every(Number.isFinite)
  )
    return null;
  const palette = o.palette as Parameters<typeof paletteColorsFor>[0];
  const supplied = palette?.options?.colors;
  if (
    !palette ||
    (supplied != null &&
      (!Array.isArray(supplied) ||
        supplied.some(
          (c) =>
            !Array.isArray(c) ||
            c.length < 3 ||
            c.slice(0, 3).some((v) => !Number.isInteger(v) || v < 0 || v > 255),
        ))) ||
    (palette.options?.levels !== undefined &&
      !(palette.options.levels >= 1 && palette.options.levels <= 256))
  )
    return null;
  const colors = paletteColorsFor(palette);
  if (!colors.length || colors.length > MAX_PAL) return null;
  const space =
    o.colorspace === COLORSPACE.LIQ
      ? NC_SPACE.LIQ
      : o.colorspace === COLORSPACE.LINEAR || linearize
        ? NC_SPACE.LINEAR
        : NC_SPACE.SRGB;
  const swatches = preparePalette(colors, space);
  const capacity =
    colors.length <= 8 ? 8 : colors.length <= 16 ? 16 : colors.length <= 32 ? 32 : MAX_PAL;
  const key = String(o.thresholdMap) as keyof typeof thresholdMaps;
  const threshold = Object.prototype.hasOwnProperty.call(thresholdMaps, key)
    ? thresholdMaps[key]
    : thresholdMaps[NC_BAYER_4X4];
  const minT = Number(o.minT);
  if (minT < 0 || minT > 0.9) return null;
  const args = [
    colors.length,
    Math.min(MAX_N, Math.max(1, Math.trunc(Number(o.candidates)))),
    Number(algorithm === ALGO.KNOLL ? o.strength : o.constantT),
    minT === 0 ? (algorithm === ALGO.EMA_SWEEP ? 0.05 : 0.025) : minT,
    Math.min(16, Math.max(1, Math.trunc(Number(o.sweepTests)))),
    o.lumaWeighted ? 1 : 0,
    threshold.raw.length,
    space,
  ];
  for (const { work, out } of swatches) args.push(...work, ...out.slice(0, 3).map((v) => v / 255));
  args.push(...threshold.raw.flat().map((v) => (v + 0.5) / threshold.levels));
  return [
    {
      args,
      native: true,
      extra: nearest(colors.length),
      body: `
  let count=u32(arg(0));
  let n=u32(arg(1));
  var goal=c;
  if(arg(7)==1.0){goal=light(c);}
  if(arg(7)==2.0){goal=pow(c,vec3f(${0.57 / 0.45455}))*vec3f(0.5,1,0.45);}
  var weights:array<f32,${capacity}>;
  ${algorithm === ALGO.KNOLL ? knoll : movingAverage(algorithm, colors.length)}
  let side=u32(arg(6));
  let cell=(u32(p.y)%side)*side+u32(p.x)%side;
  let threshold=arg(8u+6u*count+cell);
  // Normalize first, as the fragment shader does. Fusing the division into
  // the cumulative sum can change a strict Bayer comparison at an exact tie.
  for(var k=0u;k<count;k++){weights[k]/=total;}
  var cumulative=0.0;
  var index=0u;
  for(var k=0u;k<count;k++){
    index=k;
    cumulative+=weights[k];
    if(cumulative>threshold){break;}
  }
  c=triple(11u+6u*index);`,
    },
  ];
}
