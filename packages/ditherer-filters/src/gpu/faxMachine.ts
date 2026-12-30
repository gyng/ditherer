import { resolveFaxBitErrorRate, resolveFaxSampling } from "../filters/faxMachine";
import { mhRunBits, seededUnit } from "../filters/signalCodecs";
import type { DisplayEffect } from "./displayEffectsPrint";
import type { Pass } from "./device";

// Encode one scan line per thread. Only the bit count is needed to
// simulate errors. Intact lines decode to the same scanned pixels.
const runBits = [false, true].flatMap((black) => [
  ...Array.from({ length: 64 }, (_, n) => mhRunBits(n, black)),
  ...Array.from({ length: 41 }, (_, n) => mhRunBits(n * 64, black) - mhRunBits(0, black)),
]);
const seedShader = `
 fn random(seed:u32,x:u32,y:u32)->u32{
  var h=seed^((x+1u)*0x9e3779b1u)^((y+1u)*0x85ebca6bu);
  h=(h^(h>>16u))*0x7feb352du;
  h=(h^(h>>15u))*0x846ca68bu;
  return h^(h>>16u);
 }
 fn seed()->u32{return (u32(arg(0))<<16u)|u32(arg(1));}
`;

function channel(
  w: number,
  h: number,
  seed: number[],
  period: number,
  rate: number,
  concealment: string,
): Pass[] {
  // The reference rounds (bits * .58) with JS precision. For an exact
  // half, binary multiplication can land on either side. Such cases recur
  // every 50 bits. No run costs more than 12 bits per input pixel.
  const ties = Array.from({ length: 1 + Math.ceil((12 * w + 20) / 50) }, (_, j) =>
    Math.round((50 * j + 25) * 0.58),
  );
  return [
    {
      count: h,
      prepare: true,
      guard: true,
      args: [...seed, period, Math.log1p(-rate), ...runBits, ...ties],
      extra:
        seedShader +
        `
 fn bitsFor(count:u32,black:u32)->u32{
   let offset=4u+105u*black;
   let groups=count/2560u;
   let rest=count%2560u;
   return groups*u32(arg(offset+104u))+u32(arg(offset+64u+rest/64u))+u32(arg(offset+rest%64u));
 }`,
      body: `
 let start=i*${w}u;
 var black=0u;
 var run=0u;
 var bits=12u;
 for(var x=0u;x<${w}u;x++){
   let next=tmp[start+x];
   if(next!=black){
     bits+=bitsFor(run,black);
     run=0u;black=next;
   }
   run++;
 }
 bits+=bitsFor(run,black);
 let anchor=i%u32(arg(2))==0u;
 if(!anchor){
   if(bits%50u==25u){bits=u32(arg(214u+bits/50u));}
   else{bits=(58u*bits+50u)/100u;}
   bits=max(12u,bits);
 }
 let probability=1.0-exp(f32(bits)*arg(3));
 let randomValue=f32(random(seed()^0x54434f44u,i,bits))*0.00000000023283064365386963;
 // An ambiguous line would also affect subsequent dependent lines.
 if(abs(probability-randomValue)<0.000001){uncertain();}
 tmp[${w * h}u+i]=select(0u,1u,randomValue<probability)|select(0u,2u,anchor);`,
    },
    {
      // Only this small row map crosses line boundaries. Concealing an
      // erased row by pulling the page upwards also moves later print noise.
      count: 1,
      prepare: true,
      args: [concealment === "DELETE" ? 2 : concealment === "PREVIOUS" ? 1 : 0],
      body: `
 let start=${w * h}u;
 let dest=start+${h}u;
 var used=0u;
 var prior=0u;
 var damaged=false;
 for(var row=0u;row<${h}u;row++){
   let state=tmp[start+row];
   damaged=(state&1u)==1u || ((state&2u)==0u&&damaged);
   if(damaged&&arg(0)==2.0){continue;}
   if(!damaged){prior=row+1u;}
   tmp[dest+used]=select(prior,0u,damaged&&arg(0)==0.0);
   used++;
 }
 for(var row=used;row<${h}u;row++){tmp[dest+row]=0u;}`,
    },
  ];
}

// Without noise an exact luminance tie depends on the JS operation order.
// At a given green there is at most one in-range red and blue pair:
// 1063r + 3576g + 361b = 5000t. Since 1063 * 18 ≡ 1 (mod 361), we can
// generate all possible ties in 256 iterations, without a 3D colour table.
function scannerTies(threshold: number) {
  return Array.from({ length: 256 }, (_, g) => {
    const rest = 5000 * threshold - 3576 * g;
    const r = (((18 * rest) % 361) + 361) % 361;
    const b = (rest - 1063 * r) / 361;
    return +(r * 0.2126 + g * 0.7152 + b * 0.0722 < threshold);
  });
}

// The scanner's variation yields seven distinct ink shades. Store the
// integer cut points of the RNG rather than round near a half-byte on GPU.
const cut = (n: number, d: number) => Math.ceil((n / d) * 4294967296) + "u";
export const faxMachine: DisplayEffect = (o, w, h, frame) => {
  if (w > 8192 || h > 8192) return null;
  const threshold = Number(o.threshold);
  const noise = Number(o.scanNoise);
  const age = Number(o.yellowing);
  if (
    !Number.isInteger(threshold) ||
    threshold < 0 ||
    threshold > 255 ||
    !(noise >= 0 && noise <= 1 && age >= 0 && age <= 1) ||
    !Number.isFinite(o.randomSeed) ||
    !["MH", "MR", "MMR"].includes(String(o.coding)) ||
    !["WHITE", "DELETE", "PREVIOUS"].includes(String(o.concealment))
  )
    return null;
  const key = (Math.trunc(Number(o.randomSeed)) + Math.trunc(frame) * 7919) >>> 0;
  const seed = [key >>> 16, key & 65535];
  const rate = resolveFaxBitErrorRate({ bitErrorRate: o.bitErrorRate, compression: o.compression });
  const { scaleX, scaleY, mrK } = resolveFaxSampling(w, {
    scanMode: o.scanMode,
    resolution: o.resolution,
  });
  // One entry for each line and column that the machine scans.
  const columns = Math.ceil(w / scaleX);
  const lines = Math.ceil(h / scaleY);
  const period = o.coding === "MR" ? mrK : o.coding === "MH" ? 1 : lines;
  const shifts = Array.from({ length: lines }, (_, y) =>
    seededUnit(key, y, 1) < noise * 0.08 ? Math.round((seededUnit(key, y, 2) - 0.5) * 10) : 0,
  );
  const paper = [245 - age * 30, 240 - age * 40, 230 - age * 70].map(Math.round);
  return [
    {
      prepare: true,
      guard: true,
      count: columns * lines,
      scratch: 4 * (columns * lines + 2 * lines),
      args: [
        ...seed,
        scaleX,
        scaleY,
        threshold * 10000,
        noise * 480000,
        ...shifts,
        ...(noise === 0 ? scannerTies(threshold) : []),
      ],
      extra: seedShader,
      body: `
 let stride=vec2i(i32(arg(2)),i32(arg(3)));
 let cell=vec2u(i%${columns}u,i/${columns}u);
 let q=vec2i(cell)*stride+vec2i(i32(arg(6u+cell.y)),0);
 let col=vec3i(round(sampleAt(q).rgb*255.0));
 let delta=col.r*2126+col.g*7152+col.b*722-i32(arg(4));
 var black=delta<0;
 if(arg(5)>0.0){
   let unit=f32(random(seed(),cell.x,cell.y+17u))*0.00000000023283064365386963;
   let diff=f32(delta)+(unit-0.5)*arg(5);
   if(abs(diff)<arg(5)*0.00000012){uncertain();}
   black=diff<0.0;
 }else if(delta==0){
   black=arg(6u+${lines}u+u32(col.g))>0.0;
 }
 tmp[i]=select(0u,1u,black);`,
    },
    ...(rate > 0 ? channel(columns, lines, seed, period, rate, String(o.concealment)) : []),
    {
      args: [...seed, ...paper],
      extra: seedShader,
      body: `
   let scanned=u32(p.y)/${scaleY}u;
   let line=${rate > 0 ? `tmp[${(columns + 1) * lines}u+scanned]` : "scanned+1u"};
   c=triple(2)/255.0;
   if(line!=0u&&tmp[(line-1u)*${columns}u+u32(p.x)/${scaleX}u]!=0u){
      let u=random(seed(),u32(p.x+101),u32(p.y+211));
      let grey=17u+u32(u>=${cut(3, 28)})+u32(u>=${cut(13, 28)})+u32(u>=${cut(23, 28)});
      let blue=22u+u32(u>=${cut(2, 7)})+u32(u>=${cut(4, 7)})+u32(u>=${cut(6, 7)});
      c=vec3f(vec3u(grey,grey,blue))/255.0;
   }`,
    },
  ];
};
