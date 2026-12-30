import { referenceTable, srgbToLinearF } from "../utils/index";
import { displayLab } from "./palette";

// A single f32 Lab conversion can reverse neighboring colors along an
// axis. They may be far apart on the other two axes. Split each channel's
// normalized XYZ contribution in 2^-20 units, so the integral part and the
// residual can be added separately. These 9 × 256 constants never use the
// current image.
const white = referenceTable.CIE_1931.D65;
let contributions: number[] | undefined;
export function labTable() {
  if (contributions) return contributions;
  const result: number[] = [];
  for (const [x, y, z] of [
    [0.4124, 0.2126, 0.0193],
    [0.3576, 0.7152, 0.1192],
    [0.1805, 0.0722, 0.9505],
  ]) {
    for (let byte = 0; byte < 256; byte++) {
      const power = srgbToLinearF(byte) * 100 * 2 ** 20;
      const v = [x / white.x, y / white.y, z / white.z].map((f) => f * power);
      result.push(...v.map(Math.floor), ...v.map((n) => n - Math.floor(n)));
    }
  }
  contributions = result;
  return result;
}

// Work in units of 2^-14 for the leading part of the Lab curve. Evaluate
// the cube of the rounded root exactly in two integer pieces, then correct
// its residual to second order. Keep signed Lab coordinates in Q8.24 with
// the sign bit flipped to make an unsigned ordering key.
export const labKey = `
fn labAxis(rgb:u32,base:u32)->vec3u{
 let r=base+6u*(rgb&255u);
 let g=base+6u*(256u+((rgb>>8u)&255u));
 let b=base+6u*(512u+((rgb>>16u)&255u));
 let hi=triple(r)+triple(g)+triple(b);
 let lo=triple(r+3u)+triple(g+3u)+triple(b+3u);
 let t=(hi+lo)/1048576.0;
 let n=vec3u(round(pow(max(t,vec3f(0.008856)),vec3f(1.0/3.0))*16384.0));
 let square=n*n;
 let high=(square>>vec3u(14))*n;
 let low=(square&vec3u(16383))*n;
 let carry=(high&vec3u(255))*16384u+low;
 let cubeHi=(high>>vec3u(8))+(carry>>vec3u(22));
 let cubeLo=vec3f(carry&vec3u(4194303))/4194304.0;
 let root=vec3f(n)/16384.0;
 let residual=vec3f(vec3i(hi)-vec3i(cubeHi))+(lo-cubeLo);
 let d=residual/(3145728.0*root*root);
 let correction=d*(1.0-d/root);
 // Below the bend use 7.787 t + 16/116, with the same high and low units.
 let product=vec3u(hi)*7787u;
 let whole=product/1000u+${Math.floor((16 / 116) * 2 ** 20)}u;
 let fraction=vec3f(product%1000u)/1000.0+lo*7.787+${((16 / 116) * 2 ** 20) % 1};
 let curved=hi-vec3f(9286.0)+lo>vec3f(${0.008856 * 2 ** 20 - 9286});
 let x=vec3i(select(whole/64u,n,curved));
 let f=select((vec3f(whole%64u)+fraction)/1048576.0,correction,curved);
 let top=vec3i(116*x.y-16*16384,500*(x.x-x.y),200*(x.y-x.z));
 let tail=vec3f(116.0*f.y,500.0*(f.x-f.y),200.0*(f.y-f.z));
 return bitcast<vec3u>(top*1024+vec3i(round(tail*16777216.0)))^vec3u(0x80000000u);
}
`;

// Words 164–195 hold the upper half of each Lab bucket score.
// Each child has 28 words for population,
// extrema, sums, the coarse median and its candidates. The three
// coordinate planes start at word 256. Once the coarse bin is known,
// reuse histogram storage for the two disjoint lists of candidate IDs.
export const clearLab = `
 if(i<56u){tmp[196u+i]=0u;}
 if(i<1536u){tmp[256u+3u*u32(arg(0))+i]=0u;}
`;
export const convertLab =
  clearLab +
  `
 if(dst[i]!=0u){
   let v=labAxis(rgbAt(i),7u);
   for(var k=0u;k<3u;k++){tmp[256u+3u*i+k]=v[k];}
 }
`;

export const labLocal = `
var<workgroup> local:array<atomic<u32>,1600>;
`;
export const labHistogram = `
 let chosen=atomicLoad(&tmp[0]);
 let right=atomicLoad(&tmp[1])-1u;
 let axis=atomicLoad(&tmp[2]);
 let pivot=atomicLoad(&tmp[3]);
 let lane=i%256u;
 let n=u32(arg(0));
 for(var j=i;j<n;j+=u32(params[3])){
   let item=dst[j];
   if(item==0u || item>>24u!=chosen){continue;}
   let w=item&0xffffffu;
   let base=256u+3u*j;
   let lab=vec3u(atomicLoad(&tmp[base]),atomicLoad(&tmp[base+1u]),atomicLoad(&tmp[base+2u]));
   let side=select(0u,1u,right!=0u && lab[axis]>pivot);
   if(side==1u){dst[j]=(right<<24u)|w;}
   let stats=1536u+side*28u;
   atomicAdd(&local[stats],w);
   for(var k=0u;k<3u;k++){
     let value=lab[k];
     atomicMax(&local[stats+1u+k],value);
     atomicMax(&local[stats+4u+k],~value);
     atomicAdd(&local[side*768u+k*256u+(value>>24u)],w);
     if(arg(6)==1.0){
       // Each byte times the total population fits in a u32.
       for(var b=0u;b<4u;b++){
         atomicAdd(&local[stats+7u+k*4u+b],w*((value>>(b*8u))&255u));
       }
     }
   }
 }
 workgroupBarrier();
 for(var j=lane;j<1536u;j+=256u){
   let w=atomicLoad(&local[j]);
   if(w!=0u){atomicAdd(&tmp[256u+3u*n+j],w);}
 }
 if(lane<56u){
   let value=atomicLoad(&local[1536u+lane]);
   let field=lane%28u;
   if(field>=1u && field<=6u){atomicMax(&tmp[196u+lane],value);}
   else{atomicAdd(&tmp[196u+lane],value);}
 }
`;

// Locate the high byte of the median. Keep the entire 32-bit range
// for choosing the axis and scoring buckets, even for very dark colors.
export const labCoarse = `
 let lane=i%256u;
 let side=i/256u;
 let parent=activeBucket(lane);
 if(parent==0xffffffffu){return;}
 let stats=196u+side*28u;
 let weight=tmp[stats];
 var widest=0u;
 var axis=0u;
 for(var k=0u;k<3u;k++){
   let range=tmp[stats+1u+k]-(~tmp[stats+4u+k]);
   if(range>widest){widest=range;axis=k;}
 }
 let bin=locate(lane,tmp[256u+3u*u32(arg(0))+768u*side+axis*256u+lane],(weight+1u)/2u);
 if(lane==0u){
   let id=select(parent,tmp[1]-1u,side==1u);
   // A 32-bit span times a population of up to 2^22 does not fit
   // in a float or a single word. Form both halves with 16-bit limbs.
   let a=widest>>16u;let b=widest&65535u;
   let c=weight>>16u;let d=weight&65535u;
   let carry=a*d+((b*d)>>16u);
   tmp[164u+id]=a*c+(carry>>16u)+(((carry&65535u)+b*c)>>16u);
   tmp[36u+id*4u]=widest*weight;
   tmp[37u+id*4u]=axis;
   tmp[stats+19u]=axis;
   tmp[stats+20u]=bin.x;
   tmp[stats+21u]=bin.y;
   tmp[stats+24u]=~tmp[stats+4u+tmp[2]];
 }
`;

// Gather the two median bins from opposite ends. No sample occurs in
// both, and order within the list has no effect on an integer histogram.
export const labCollect = `
 let item=dst[i];
 let id=item>>24u;
 let parent=atomicLoad(&tmp[0]);
 if(item==0u || parent==0xffffffffu || (id!=parent && id!=atomicLoad(&tmp[1])-1u)){return;}
 let side=select(0u,1u,id!=parent);
 let stats=196u+28u*side;
 let key=atomicLoad(&tmp[256u+3u*i+atomicLoad(&tmp[stats+19u])]);
 if((key>>24u)==atomicLoad(&tmp[stats+20u])){
   let j=atomicAdd(&tmp[stats+22u],1u);
   let n=u32(arg(0));
   atomicStore(&tmp[256u+3u*n+select(j,n-1u-j,side==1u)],i);
 }
 if(arg(6)==2.0 && atomicLoad(&tmp[256u+3u*i+atomicLoad(&tmp[2])])==atomicLoad(&tmp[stats+24u])){
   atomicMax(&tmp[stats+23u],~i);
   atomicAdd(&tmp[stats+25u],1u);
 }
`;

export const labFinal =
  displayLab +
  `
var<workgroup> digits:array<atomic<u32>,256>;
var<workgroup> winner:atomic<u32>;
var<workgroup> ties:atomic<u32>;
fn pick(side:u32,j:u32)->u32{
 let n=u32(arg(0));
 return tmp[256u+3u*n+select(j,n-1u-j,side==1u)];
}
fn meanLab(stats:u32)->vec3f{
 var value=vec3f(0);
 let w=tmp[stats];
 for(var k=0u;k<3u;k++){
   let off=stats+7u+4u*k;
   let high=i32(tmp[off+3u])-i32(w)*128;
   let low=f32(tmp[off+2u])+(f32(tmp[off+1u])+f32(tmp[off])/256.0)/256.0;
   value[k]=(f32(high)+low/256.0)/f32(w);
 }
 return displayColor(value);
}
`;

export const labMedian = `
 let lane=i%256u;
 let side=i/256u;
 let parent=activeBucket(lane);
 if(parent==0xffffffffu){return;}
 let stats=196u+side*28u;
 let axis=tmp[stats+19u];
 var key=tmp[stats+20u]<<24u;
 var left=tmp[stats+21u];
 let count=tmp[stats+22u];
 for(var shift=16;shift>=0;shift-=8){
   atomicStore(&digits[lane],0u);
   workgroupBarrier();
   for(var j=lane;j<count;j+=256u){
     let s=pick(side,j);
     let v=tmp[256u+s*3u+axis];
     if(v>>u32(shift+8)==key>>u32(shift+8)){
       atomicAdd(&digits[(v>>u32(shift))&255u],dst[s]&0xffffffu);
     }
   }
   workgroupBarrier();
   let cut=locate(lane,atomicLoad(&digits[lane]),left);
   key|=cut.x<<u32(shift);
   left=cut.y;
 }
 for(var j=lane;j<count;j+=256u){
   let s=pick(side,j);
   let v=tmp[256u+s*3u+axis];
   if(v==key){atomicStore(&winner,s);atomicAdd(&ties,1u);}
 }
 workgroupBarrier();
 if(lane==0u){
   // A last-bit tie can exchange two very different inks. Let the
   // double-precision host implementation resolve that frame.
   let id=select(parent,tmp[1]-1u,side==1u);
   if(atomicLoad(&ties)!=1u || tmp[stats+25u]>1u){
     tmp[164u+id]=0u;
     tmp[36u+4u*id]=0u;
     tmp[39u+4u*id]=0u;
     uncertain();
     return;
   }
   let s=atomicLoad(&winner);
   let w=dst[s]&0xffffffu;
   tmp[38u+4u*id]=key-select(0u,1u,w-left==tmp[stats]/2u);
   var color=rgbAt(s);
   if(arg(6)==2.0){color=rgbAt(~tmp[stats+23u]);}
   if(arg(6)==1.0){color=pack4x8unorm(vec4f(meanLab(stats),0));}
   tmp[39u+4u*id]=color;
 }
`;
