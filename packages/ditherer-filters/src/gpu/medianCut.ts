import { defaults } from "../filters/medianCut";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";
import {
  clearLab,
  convertLab,
  labTable,
  labKey,
  labLocal,
  labHistogram,
  labCoarse,
  labCollect,
  labFinal,
  labMedian,
} from "./medianLab";

// A word per sampled position in dst carries its weight in the low 24 bits
// and its current bucket in the high byte. The final draw replaces all of
// dst. Opaque samples have equal weight, so the common factor 255 cancels.
export function medianGrid(width: number, height: number, o: FilterOptionValues) {
  const lab = o.colorMode === "LAB";
  const step = Math.round(Number(o.sampleRate ?? defaults.sampleRate));
  if (!(step >= 1 && step <= 16)) return null;
  const columns = Math.ceil(width / step);
  const samples = columns * Math.ceil(height / step);
  // Two slots per sample at two words per slot. Reuse the same space for
  // the three Lab coordinates and one candidate index per sample, or for
  // the smaller RGB histograms. Even full sampling at UHD fits in 128 MiB.
  const scratch = 4 * (256 + 4 * samples);
  if (samples < 8192 || scratch > 128 * 1024 * 1024) return null;
  return { samples, columns, step, lab, scratch };
}

// The first 256 words of tmp hold the current split, ordered bucket IDs
// and four words per bucket (score, axis, pivot, displayed RGB). The rest
// holds the color table, then one set of partial histograms per tile.
const active = `
var<workgroup> selectedBucket:u32;
fn activeBucket(lane:u32)->u32 {
 if(lane==0u){selectedBucket=tmp[0];}
 return workgroupUniformLoad(&selectedBucket);
}
`;
const sample = `
fn rgbAt(j:u32)->u32{
 let cols=u32(arg(1));
 return src[((j/cols)*u32(params[0])+j%cols)*u32(arg(2))]&0xffffffu;
}
fn rankOf(j:u32, rgb:u32, axis:u32)->u32 {
 return ((rgb>>axis)<<24u)|j;
}
`;

// A slot holds one plus the earliest occurrence and its frequency. Every
// replacement has the same RGB and a lower index, so concurrent arrivals
// cannot change a tie. Bail out cleanly on a saturated probe sequence.
const insert = `
 let rgb=rgbAt(i);
 let capacity=u32(arg(3));
 let mixed=rgb*2654435761u;
 var hash=(mixed^(mixed>>16u))%capacity;
 dst[i]=0u;
 for(var probe=0u;probe<128u;probe++){
   let slot=256u+2u*hash;
   let claim=atomicCompareExchangeWeak(&tmp[slot],0u,i+1u);
   if(!claim.exchanged){
     if(claim.old_value==0u){continue;}
     if(rgbAt(claim.old_value-1u)!=rgb){
       hash=select(hash+1u,0u,hash+1u==capacity);
       continue;
     }
     atomicMin(&tmp[slot],i+1u);
   }
   atomicAdd(&tmp[slot+1u],1u);
   dst[i]=slot;
   return;
 }
 uncertain();`;

const histogram = `
 let chosen=activeBucket(i%256u);
 if(chosen==0xffffffffu){return;}
 let right=tmp[1]-1u;
 let axis=tmp[2];
 let pivot=tmp[3];
 let lane=i%256u;
 let tile=i/256u;
 let span=u32(arg(4));
 let end=min(u32(arg(0)),(tile+1u)*span);
 for(var j=tile*span+lane;j<end;j+=256u){
   let item=dst[j];
   if(item==0u || item>>24u!=chosen){continue;}
   let weight=item&0xffffffu;
   let rgb=rgbAt(j);
   let rank=rankOf(j,rgb,axis);
   let side=select(0u,1u,right!=0u && rank>pivot);
   if(side==1u){dst[j]=(right<<24u)|weight;}
   let base=side*768u;
   atomicAdd(&bins[base+(rgb&255u)],weight);
   atomicAdd(&bins[base+256u+((rgb>>8u)&255u)],weight);
   atomicAdd(&bins[base+512u+(rgb>>16u)],weight);
   atomicMax(&first[side],~rank);
 }
 workgroupBarrier();
 let base=256u+tile*1538u;
 for(var k=lane;k<1536u;k+=256u){tmp[base+k]=atomicLoad(&bins[k]);}
 if(lane<2u){tmp[base+1536u+lane]=atomicLoad(&first[lane]);}
`;

// Select by rank within a channel, then within that channel's tiles,
// then within a tile. Equal coordinates stay in first-appearance order.
// Each result is (lane, one-based rank within that lane).
const locate = `
var<workgroup> prefix:array<u32,256>;
var<workgroup> found:vec2u;
fn locate(lane:u32,w:u32,goal:u32)->vec2u{
 var sum=w;
 prefix[lane]=sum;
 workgroupBarrier();
 for(var delta=1u;delta<256u;delta*=2u){
   if(lane>=delta){sum+=prefix[lane-delta];}
   workgroupBarrier();
   prefix[lane]=sum;
   workgroupBarrier();
 }
 if(sum>=goal && sum-w<goal){found=vec2u(lane,goal-(sum-w));}
 return workgroupUniformLoad(&found);
}
`;
const ranks = `
var<workgroup> low:array<atomic<u32>,3>;
var<workgroup> high:array<atomic<u32>,3>;
var<workgroup> sums:array<atomic<u32>,3>;
var<workgroup> total:atomic<u32>;
var<workgroup> first:atomic<u32>;
fn weightAt(j:u32,id:u32,axis:u32,bin:u32)->u32{
 if(j>=u32(arg(0))){return 0u;}
 let item=dst[j];
 if(item==0u || item>>24u!=id || ((rgbAt(j)>>axis)&255u)!=bin){return 0u;}
 return item&0xffffffu;
}
`;
const measure = `
 let lane=i%256u;
 let side=i/256u;
 let parent=activeBucket(lane);
 if(parent==0xffffffffu){return;}
 let id=select(parent,tmp[1]-1u,side==1u);
 let tiles=u32(arg(5));
 let offset=256u+side*768u;
 var h=vec3u(0);
 for(var tile=0u;tile<tiles;tile++){
   let b=offset+tile*1538u+lane;
   h+=vec3u(tmp[b],tmp[b+256u],tmp[b+512u]);
 }
 if(lane<tiles){atomicMax(&first,tmp[256u+lane*1538u+1536u+side]);}
 for(var k=0u;k<3u;k++){
   if(h[k]>0u){
     atomicMax(&low[k],255u-lane);
     atomicMax(&high[k],lane);
     atomicAdd(&sums[k],h[k]*lane);
   }
 }
 atomicAdd(&total,h.x);
 workgroupBarrier();
 let weight=atomicLoad(&total);
 var widest=0u;
 var channel=0u;
 for(var k=0u;k<3u;k++){
   let range=atomicLoad(&high[k])+atomicLoad(&low[k])-255u;
   if(range>widest){widest=range;channel=k;}
 }
 let axis=channel*8u;
 let halfWeight=(weight+1u)/2u;
 let bin=locate(lane,h[channel],halfWeight);
 var partial=0u;
 if(lane<tiles){partial=tmp[offset+lane*1538u+channel*256u+bin.x];}
 let block=locate(lane,partial,bin.y);
 let span=u32(arg(4));
 let width=span/256u;
 let begin=block.x*span+lane*width;
 var mass=0u;
 for(var j=begin;j<begin+width;j++){mass+=weightAt(j,id,axis,bin.x);}
 let chosen=locate(lane,mass,block.y);
 if(lane==chosen.x){
   var left=chosen.y;
   for(var j=begin;j<begin+width;j++){
     let w=weightAt(j,id,axis,bin.x);
     if(w<left){left-=w;continue;}
     var rgb=rgbAt(j);
     let key=rankOf(j,rgb,axis);
     let base=36u+id*4u;
     tmp[base]=weight*widest;
     tmp[base+1u]=axis;
     // If the last distinct color holds more than half the population,
     // move it to the high side so both halves have at least one color.
     tmp[base+2u]=key-select(0u,1u,w-left==weight-halfWeight);
     if(arg(6)==1.0){
       rgb=0u;
       for(var k=0u;k<3u;k++){
         rgb|=((atomicLoad(&sums[k])+weight/2u)/weight)<<(8u*k);
       }
     }else if(arg(6)==2.0){
       rgb=rgbAt((~atomicLoad(&first))&0xffffffu);
     }
     tmp[base+3u]=rgb;
     break;
   }
 }
`;

// Only two buckets change on a split. Keep the others' measurements and
// insert the new right sibling immediately after its left sibling.
const split = (lab: boolean) => `
 if(i!=0u || tmp[0]==0xffffffffu){return;}
 let n=tmp[1];
 var best=vec2u(0);
 var at=0u;
 for(var j=0u;j<n;j++){
   let id=tmp[4u+j];
   let score=vec2u(tmp[164u+id],tmp[36u+id*4u]);
   if(score.x>best.x || (score.x==best.x && score.y>best.y)){best=score;at=j;}
 }
 if(all(best==vec2u(0))){tmp[0]=0xffffffffu;return;}
 ${
   lab
     ? `
 // If key rounding could reverse the top two weighted spans, decline
 // the split. Their populations together cannot exceed the grid size.
 for(var j=0u;j<n;j++){
   if(j==at){continue;}
   let other=tmp[4u+j];
   let lo=tmp[36u+other*4u];
   let hi=tmp[164u+other];
   let borrow=select(0u,1u,lo>best.y);
   if(best.x-hi==borrow && best.y-lo<=2u*u32(arg(0))){
     tmp[0]=0xffffffffu;uncertain();return;
   }
 }
 `
     : ""
 }
 let id=tmp[4u+at];
 tmp[0]=id;tmp[1]=n+1u;
 tmp[2]=tmp[36u+id*4u+1u];tmp[3]=tmp[36u+id*4u+2u];
 for(var j=n-1u;j>at;j--){tmp[4u+j+1u]=tmp[4u+j];}
 tmp[4u+at+1u]=n;
`;
const match = `
 let pixel=round(c*255.0);
 var best=vec3f(0);
 var least=1e20;
 for(var j=0u;j<tmp[1];j++){
   let rgb=tmp[36u+tmp[4u+j]*4u+3u];
   let ink=vec3f(vec3u(rgb,rgb>>8u,rgb>>16u)&vec3u(255));
   let d=pixel-ink;
   let score=dot(d,d);
   if(score<least){least=score;best=ink;}
 }
 c=best/255.0;`;

export function medianCutPasses(
  grid: NonNullable<ReturnType<typeof medianGrid>>,
  levels: number,
  mode: number,
) {
  const { samples, columns, step, lab, scratch } = grid;
  // At most 256 tiles, each made up of complete waves of 256 samples.
  const span = 256 * Math.max(8, Math.ceil(samples / (256 * 256)));
  const tiles = Math.ceil(samples / span);
  const args = [samples, columns, step, samples * 2, span, tiles, mode];
  const passes: Pass[] = [
    {
      args,
      scratch,
      prepare: true,
      count: samples,
      body: `
     let row=256u+i*4u;
     tmp[row]=0u;tmp[row+1u]=0u;tmp[row+2u]=0u;tmp[row+3u]=0u;
     if(i<32u){tmp[164u+i]=0u;}
     if(i==0u){tmp[0]=0u;tmp[1]=1u;tmp[2]=0u;tmp[3]=0u;tmp[4]=0u;}`,
    },
    {
      args,
      count: samples,
      atomicScratch: true,
      guard: true,
      prepare: true,
      extra: sample,
      body: insert,
    },
    {
      args,
      count: samples,
      prepare: true,
      body: `
     let slot=dst[i];dst[i]=select(0u,tmp[slot+1u],tmp[slot]==i+1u);`,
    },
  ];
  if (lab)
    passes.push({
      args: [...args, ...labTable()],
      count: samples,
      prepare: true,
      extra: sample + labKey,
      body: convertLab,
    });
  // One range to start, then a pair of children after each split.
  // The same kernels and arguments run again on updated GPU state.
  const measureBuckets = (count: number): Pass[] =>
    lab
      ? [
          {
            args,
            group: true,
            atomicScratch: true,
            count: Math.ceil(samples / 2048) * 256,
            extra: labLocal,
            body: labHistogram,
          },
          { args, group: true, count, extra: active + locate, body: labCoarse },
          { args, count: samples, atomicScratch: true, prepare: true, body: labCollect },
          {
            args,
            group: true,
            count,
            guard: true,
            extra: active + sample + locate + labFinal,
            body: labMedian,
          },
        ]
      : [
          {
            args,
            group: true,
            count: tiles * 256,
            extra:
              active +
              sample +
              `
       var<workgroup> bins:array<atomic<u32>,1536>;
       var<workgroup> first:array<atomic<u32>,2>;`,
            body: histogram,
          },
          { args, group: true, count, extra: active + sample + locate + ranks, body: measure },
        ];
  passes.push(...measureBuckets(256));
  const divide: Pass = lab
    ? { args, group: true, guard: true, count: 1536, body: clearLab + split(true) }
    : { args, group: true, body: split(false) };
  const children = measureBuckets(512);
  for (let j = 1; j < levels; j++) passes.push(divide, ...children);
  passes.push({ args, body: match });
  return passes;
}
