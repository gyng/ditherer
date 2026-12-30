import { COMPARATOR, DIRECTION, SORT_DIRECTION } from "../filters/pixelsort";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

// A one-ULP error can move a gate and join two long spans. The smallest
// nonzero contribution (blue 1) has exponent -12, so every term fits
// exactly in 64 fractional bits. Pass four 16-bit pieces through f32 args.
const lut: number[] = [];
for (let i = 0; i < 12; i++) lut.push(2 ** (53 - i) % 1000);
for (const factor of [0.299, 0.587, 0.114])
  for (let v = 0; v < 256; v++) {
    const value = factor * (v / 255);
    const lo = value * 2 ** 64,
      hi = value * 2 ** 32;
    lut.push(lo & 65535, lo >>> 16, hi & 65535, hi >>> 16);
  }

const keys = new Map([
  [COMPARATOR.LUMINANCE, "((weight<<3u)+correction)<<3u"],
  [COMPARATOR.RGBA, "(r<<16u)|(g<<8u)|b"],
  [COMPARATOR.GBRA, "(g<<16u)|(b<<8u)|r"],
  [COMPARATOR.BGRA, "(b<<16u)|(g<<8u)|r"],
]);

// One workgroup per scan line. Padding up to 2048 entries fits the
// guaranteed 16 KiB of workgroup storage and an 11-bit pixel coordinate.
export function pixelsort(o: FilterOptionValues, width: number, height: number): Pass[] | null {
  const col = o.direction === DIRECTION.COLUMN;
  const length = col ? height : width;
  const lines = col ? width : height;
  const key = typeof o.comparator === "string" && keys.get(o.comparator);
  const { sortPixelLuminanceAbove: low, sortPixelLuminanceBelow: high, maxIntervalSize: limit } = o;
  if (
    (!col && o.direction !== DIRECTION.ROW) ||
    length < 1 ||
    length > 2048 ||
    lines > 65535 ||
    !key ||
    o.linearLuminance ||
    o.extraIntervalStartChance !== 0 ||
    o.sortPixelLuminanceChangeAbove !== -255 ||
    o.sortPixelLuminanceChangeBelow !== 255 ||
    (o.sortDirection !== SORT_DIRECTION.ASCENDING &&
      o.sortDirection !== SORT_DIRECTION.DESCENDING) ||
    typeof low !== "number" ||
    low < 0 ||
    low > 255 ||
    Math.fround(low) !== low ||
    !Number.isInteger(low * 2 ** 24) ||
    typeof high !== "number" ||
    high < 0 ||
    high > 255 ||
    Math.fround(high) !== high ||
    !Number.isInteger(high * 2 ** 24) ||
    typeof limit !== "number" ||
    !Number.isFinite(limit) ||
    limit < 0 ||
    limit > 5000
  )
    return null;
  const size = Math.max(2, 1 << Math.ceil(Math.log2(length)));
  const pass: Pass = {
    args: [
      length,
      low * 2 ** 24,
      high * 2 ** 24,
      Math.floor(limit),
      ...lut,
      o.sortDirection === SORT_DIRECTION.DESCENDING ? 0xffffff : 0,
    ],
    count: lines * 256,
    group: true,
    extra: `
 var<workgroup> pairs:array<vec2u,${size}>;
 fn whereAt(row:u32,x:u32)->u32{return ${col ? "x*u32(dims().x)+row" : "row*u32(dims().x)+x"};}
 // Match each binary64 addition in the JS reference. Keep 53 significant
 // bits, rounding halfway to even. x.y holds the more significant bits.
 fn shift(v:vec2u)->u32{return u32(max(i32(firstLeadingBit(v.y))-20,0));}
 fn nearest64(x:vec2u,tail:u32)->vec2u{
   let step=1u<<shift(x);let mask=step-1u;
   let rem=((x.x&mask)<<8u)|tail;
   let half=step<<7u;
   let up=rem>half||(rem==half&&(x.x&step)!=0u);
   let lo=(x.x&~mask)+select(0u,step,up);
   return vec2u(lo,x.y+u32(up&&lo<x.x));
 }
 fn add(a:vec2u,b:vec2u)->vec2u{
   let low=a.x+b.x;
   return nearest64(vec2u(low,a.y+b.y+u32(low<a.x)),0u);
 }
 // Convert from 2^-64 to 2^-56 units while multiplying by 255.
 // s - s/256 retains the last eight bits to round only once.
 fn scale255(s:vec2u)->vec2u{
   let sub=vec2u((s.x>>8u)|(s.y<<24u),s.y>>8u);
   let remainder=(256u-(s.x&255u))&255u;
   let low=s.x-sub.x-u32(remainder!=0u);
   let high=s.y-sub.y-u32(s.x<sub.x||(s.x==sub.x&&remainder!=0u));
   return nearest64(vec2u(low,high),remainder);
 }
 fn word(j:u32)->u32{return u32(arg(j))|(u32(arg(j+1u))<<16u);}
 fn channel(v:u32)->vec2u{
   let j=16u+4u*v;
   return vec2u(word(j),word(j+2u));
 }
 fn keyAt(pixel:u32)->vec2u{
   let r=pixel&255u;let g=(pixel>>8u)&255u;let b=(pixel>>16u)&255u;
   let v=scale255(add(add(channel(r),channel(g+256u)),channel(b+512u)));
   let sorted=v.y>=u32(arg(1))&&(v.y<u32(arg(2))||(v.y==u32(arg(2))&&v.x==0u));
   // 299r+587g+114b orders distinct luminances. Colors tied by that
   // integer can differ by up to three ULPs in JS. The low three bits
   // of round(weight * 2^(53-exp) / 125) recover the signed difference.
   let weight=299u*r+587u*g+114u*b;
   let exp=shift(v);
   let ideal=(weight*u32(arg(4u+exp))+62u)/125u;
   let correction=((v.x>>exp)-ideal+4u)&7u;
   let key=${key};
   return vec2u(key^u32(arg(16u+3072u)),u32(sorted));
 }
 `,
    body: `
 let row=i>>8u;let lane=i&255u;let n=u32(arg(0));
 for(var x=lane;x<${size}u;x+=256u){
   var pair=vec2u(0xffffffffu);
   if(x<n){pair=keyAt(src[whereAt(row,x)]);}
   pairs[x]=pair;
 }
 workgroupBarrier();
 if(lane==0u){
   var start=0u;
   for(var x=0u;x<n;x++){
     let pair=pairs[x];
     if(pair.y==0u||(arg(3)>0.0&&x-start>=u32(arg(3)))){start=x;}
     // Order by span, 24-bit key and original position (stable ties).
     pairs[x]=vec2u((start<<21u)|(pair.x>>3u),((pair.x&7u)<<11u)|x);
     if(pair.y==0u){start=x+1u;}
   }
 }
 workgroupBarrier();
 // In-place bitonic network. Each lane compares disjoint pairs.
 for(var span=2u;span<=${size}u;span*=2u){
   for(var gap=span>>1u;gap>0u;gap>>=1u){
     for(var pair=lane;pair<${size / 2}u;pair+=256u){
       let at=pair+(pair&~(gap-1u));
       let a=pairs[at];let b=pairs[at+gap];
       let greater=a.x>b.x||(a.x==b.x&&a.y>b.y);
       let swap=greater==((at&span)==0u);
       pairs[at]=select(a,b,swap);
       pairs[at+gap]=select(b,a,swap);
     }
     workgroupBarrier();
   }
 }
 for(var x=lane;x<n;x+=256u){
   dst[whereAt(row,x)]=src[whereAt(row,pairs[x].y&2047u)];
 }`,
  };
  return [pass];
}
