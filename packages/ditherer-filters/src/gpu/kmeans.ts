import type { Pass, Stage } from "./device";
import type { WorkerFilterRequest } from "../workers/types";
import { trialOf } from "../utils/pictureColors";
import { match } from "./palette";
import { seedKMeans, refineKMeans, sampleKMeans } from "../filters/kmeans";
import { referenceTable } from "../utils/index";

const white = referenceTable.CIE_1931.D65;

// The centers come first, followed by the sample colors and one partial
// sum per workgroup and center. Store all coordinates in full precision.
const storage = `
fn read4(j:u32)->vec4f{
 let b=j*4u;
 return bitcast<vec4f>(vec4u(tmp[b],tmp[b+1u],tmp[b+2u],tmp[b+3u]));
}
fn write4(j:u32,value:vec4f){
 let b=j*4u;
 let v=bitcast<vec4u>(value);
 tmp[b]=v.x;tmp[b+1u]=v.y;tmp[b+2u]=v.z;tmp[b+3u]=v.w;
}
`;
const convert =
  match +
  `
fn displayColor(v:vec3f)->vec3f{

 let y=(v.x+16.0)/116.0;
 let t=vec3f(y+v.y/500.0,y,y-v.z/200.0);
 let cubic=t*t*t;
 let xyz=select((t-16.0/116.0)/7.787,cubic,cubic>vec3f(0.008856))*vec3f(${white.x},${white.y},${white.z})/100.0;
 return rounded(screen(vec3f(dot(xyz,vec3f(3.2406,-1.5372,-0.4986)),dot(xyz,vec3f(-0.9689,1.8758,0.0415)),dot(xyz,vec3f(0.0557,-0.204,1.057)))));
}
`;

const assign = `
fn nearest(pointColor:vec3f)->u32{
 var best=0u;
 var least=1e30;
 for(var j=0u;j<u32(arg(0));j++){
   let center=read4(j);
   if(center.w==0.0){break;}
   let d=center.xyz-pointColor;
   let score=dot(d,d);
   if(score<least){least=score;best=j;}
 }
 return best;
}
`;

// A partial has no more than 256 samples. Signed fixed-point sums keep
// their order deterministic and fit entirely in workgroup memory.
const vote = `
 let lane=i&255u;
 let count=u32(arg(0));let n=u32(arg(1));
 if(i<n){
   let v=read4(count+i).xyz;
   let offset=nearest(v)*4u;
   let d=vec3i(round(v*16384.0));
   atomicAdd(&buckets[offset],d.x);
   atomicAdd(&buckets[offset+1u],d.y);
   atomicAdd(&buckets[offset+2u],d.z);
   atomicAdd(&buckets[offset+3u],1);
 }
 workgroupBarrier();
 if(lane<count){
   let b=lane*4u;
   let result=vec4f(f32(atomicLoad(&buckets[b])),f32(atomicLoad(&buckets[b+1u])),f32(atomicLoad(&buckets[b+2u])),f32(atomicLoad(&buckets[b+3u])));
   write4(count+n+(i/256u)*count+lane,result);
 }
`;
const average = `
 let lane=i&255u;
 let count=u32(arg(0));let n=u32(arg(1));let groups=u32(arg(2));
 let j=i/256u;
 var total=vec4f(0);
 for(var k=lane;k<groups;k+=256u){
   total+=read4(count+n+k*count+j);
 }
 sums[lane]=total;
 workgroupBarrier();
 for(var step=128u;step>0u;step/=2u){
   if(lane<step){sums[lane]+=sums[lane+step];}
   workgroupBarrier();
 }
 if(lane==0u && sums[0].w>0.0){write4(j,vec4f(sums[0].xyz/(sums[0].w*16384.0),1.0));}
`;

// Match against unrounded centers. A cluster's displayed RGB is only
// used after assigning the pixel, as in the original shader.
function centerArgs({ centroids, shown, colorSpace }: ReturnType<typeof refineKMeans>) {
  return [
    centroids.length,
    colorSpace === "LAB" ? 4 : 1,
    0,
    ...centroids.flatMap((v, i) => [...shown[i].slice(0, 3).map((c) => c / 255), ...v]),
  ];
}
export const clusterArgs: NonNullable<Pass["inputArgs"]> = (
  image,
  w,
  h,
  [k, iterations, sampleRate, seed, lab],
) => {
  const colors = sampleKMeans(new Uint8Array(image), w, h, {
    k,
    iterations,
    sampleRate,
    seed,
    colorSpace: lab ? "LAB" : "RGB",
  });
  return colors ? centerArgs(colors) : null;
};
type Seeded = NonNullable<ReturnType<typeof seedKMeans>>;
function kMeansPasses(seed: Seeded): Pick<Stage, "uploads" | "passes" | "feedbackScratch"> {
  const { centroids, places, samples: indices, iterations } = seed;
  const k = centroids.length;
  const samples = indices.length;
  const groups = Math.ceil(samples / 256);
  const args = [k, samples, groups];
  const count = groups * 256;
  const data = new Float32Array((samples + k) * 4);
  for (let i = 0; i < k; i++) {
    data.set(centroids[i], i * 4);
    data[i * 4 + 3] = 1;
  }
  for (let i = 0; i < samples; i++) {
    const p = indices[i] * 3;
    const o = (i + k) * 4;
    data[o] = places[p];
    data[o + 1] = places[p + 1];
    data[o + 2] = places[p + 2];
  }
  const passes: Pass[] = [];
  for (let j = 0; j < iterations; j++) {
    passes.push(
      {
        count,
        group: true,
        args,
        extra: storage + assign + "var<workgroup> buckets:array<atomic<i32>,128>;",
        body: vote,
      },
      {
        count: k * 256,
        group: true,
        args,
        extra: storage + "var<workgroup> sums:array<vec4f,256>;",
        body: average,
      },
    );
  }
  passes.push({
    args,
    extra: storage + convert + assign,
    body: "c=displayColor(read4(nearest(paletteLab(c))).xyz);",
  });
  return { uploads: [data.buffer], feedbackScratch: k * groups * 16, passes };
}

// Keep k-means++ and its double precision random draws identical. A one-bit
// change to a cumulative probability can replace every subsequent center.
// Only refine a terminal Lab palette on the GPU during opaque playback.
export function bindClusters(req: WorkerFilterRequest, stage: Stage, image: ArrayBuffer) {
  const entry = req.chain[stage.index];
  if (
    !req.hasVideoInput ||
    !req.isAnimating ||
    stage.index !== req.chain.length - 1 ||
    entry.branch ||
    entry.mix ||
    stage.passes.length !== 1
  )
    return true;
  const pass = stage.passes[0];
  const [k, iterations, sampleRate, seed, lab] = pass.args;
  const initial =
    trialOf(entry.options ?? {})?.initial ??
    seedKMeans(new Uint8Array(image), req.width, req.height, {
      k,
      iterations,
      sampleRate,
      seed,
      colorSpace: lab ? "LAB" : "RGB",
    });
  if (!initial) return false;
  // Repeated colors can produce exact ties over entire regions. Keep them
  // and legacy RGB on the original CPU solve, then match on the GPU.
  if (
    lab &&
    initial.weights.length >= 4096 &&
    initial.samples.length <= 262144 &&
    initial.centroids.length * initial.iterations * initial.weights.length >= 500000
  ) {
    Object.assign(stage, kMeansPasses(initial));
  } else {
    pass.args = centerArgs(refineKMeans(initial));
    delete pass.inputArgs;
  }
  return true;
}
