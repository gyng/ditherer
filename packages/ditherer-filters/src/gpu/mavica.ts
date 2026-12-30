import {
  MAX_W,
  MAX_H,
  SCENE_MODE_ID,
  FX_ID,
  NOISE_PARAMS,
  AWB,
  computeAutoAwb,
  estimateSceneComplexity,
  getBudgetedJpegPreset,
  defaults,
  optionTypes,
} from "../filters/mavicaFd7";
import { releasePooledCanvas } from "../utils/index";
import { takeReadbackContext } from "../utils/readbackContext";
import { canvasPreview } from "../workers/preview";
import type { WorkerFilterRequest } from "../workers/types";
import { deviceGeneration, execute, type Stage } from "./device";
import { columnSums, smearLight } from "./camera";
import { jpegArtifact } from "./jpeg";

const hash = `
fn noise(at:vec2f,seed:f32)->f32{
 var v=fract(at*vec2f(443.897,441.423)+seed);
 v+=dot(v,v.yx+19.19);
 return fract((v.x+v.y)*v.x);
}
fn luma(v:vec3f)->f32{return 0.299*v.r+0.587*v.g+0.114*v.b;}
`;

// Opaque camera input only. The original renderer owns all coverage math.
const camera = (smear: boolean) =>
  hash +
  (smear ? smearLight : "") +
  `
fn color(at:vec2i)->vec3f{
 var v=sampleAt(at).rgb;
 ${smear ? "v=screen(min(vec3f(1),light(v)+smearLight(at.x)));" : ""}
 v*=255.0*triple(0);
 if(arg(3)>0.0){v.g+=(noise(vec2f(at),arg(4)+7.0)-0.5)*8.0;}
 let gray=(v.r+v.g+v.b)/3.0;
 v=gray+(v-gray)*1.06;
 if(arg(5)>=0.0){
   let d=length(vec2f(at)-vec2f(arg(7),arg(8)))/arg(9);
   let flash=arg(5)*pow(clamp(1.0-d,0.0,1.0),arg(6));
   v=v*(0.74+flash*1.35)*vec3f(1.02,1,0.98);
   v+=pow(clamp((luma(v)-120.0)/135.0,0.0,1.0),2.0)*flash*125.0*vec3f(1,1,0.95);
 }
 let shade=luma(v);
 if(shade<arg(12)){
   let n=vec3f(noise(vec2f(at),arg(4)+73.0),noise(vec2f(at),arg(4)+89.0),noise(vec2f(at),arg(4)+97.0))-0.5;
   v+=n*2.0*vec3f(arg(13),arg(14),arg(13))*(arg(12)-max(shade,0.0))/arg(12);
 }
 let y=luma(v);
 switch(i32(arg(10))){
 case 1:{v=v*vec3f(1.04,1.01,0.98)+vec3f(6,3,1)+(0.18-abs(y/255.0-0.5))*24.0;}
 case 2:{v=(v-128.0)*1.08+128.0;}
 case 3:{v=v*select(1.04,0.86,y>210.0)*vec3f(0.98,1.01,1.08);}
 case 4:{v=v*vec3f(1.12,0.98,0.86)+select(vec3f(6,0,0),vec3f(10,2,0),y<70.0);}
 case 5:{v=((v-128.0)*1.12+128.0)*vec3f(1,1.06,1);}
 default:{}
 }
 switch(i32(arg(11))){
 case 1:{let m=(v.r+v.g+v.b)/3.0;v=floor((m+(v-m)*1.18)/18.0+0.5)*18.0;}
 case 2:{v=255.0-v;}
 case 3:{v=mat3x3f(vec3f(0.393,0.349,0.272),vec3f(0.769,0.686,0.534),vec3f(0.189,0.168,0.131))*v;}
 case 4:{v=vec3f(luma(v));}
 default:{}
 }
 v/=255.0;
 v=select(v,v*0.65+0.02,v<vec3f(0.08));
 let over=min(vec3f(1),(v-0.78)/0.22);
 v=select(v,0.78+0.22*over*(0.58+0.42*over*over*over),v>vec3f(0.78));
 return clamp(v*255.0,vec3f(0),vec3f(255));
}`;

const interlace = `
 if((p.y&1)==1){
   if(arg(0)>0.0){
     c=(sampleAt(p-vec2i(0,1)).rgb+sampleAt(p+vec2i(0,1)).rgb)*0.5;
   }else if(arg(1)>0.0){
     // The second field is taken a moment later, so all of it has moved the same way.
     let xy=vec2f(1,0);
     let jitter=vec2f(noise(xy,arg(2)+211.0),noise(xy,arg(2)+223.0))-0.5;
     let sx=select(1.0,-1.0,jitter.x<0.0)*max(1.0,floor(abs(jitter.x)*2.0*arg(1)+0.5));
     c=sampleAt(p+vec2i(i32(sx),2*i32(floor(jitter.y*arg(1)*0.5+0.5)))).rgb;
   }
 }`;

export function mavicaPlan(req: WorkerFilterRequest, options: Record<string, unknown>) {
  if (
    req.chain.length !== 1 ||
    req.inputBitmap ||
    req.chain[0].mix ||
    req.chain[0].branch ||
    !Number.isSafeInteger(req.frameIndex)
  )
    return null;
  const o = { ...defaults, ...options };
  if (o.nativeVgaOutput) return null;
  for (const [key, field] of Object.entries(optionTypes)) {
    const value = o[key as keyof typeof o];
    if ("range" in field) {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < field.range[0] ||
        value > field.range[1]
      )
        return null;
    } else if ("options" in field) {
      if (!field.options.some((option) => option.value === value)) return null;
    } else if (typeof value !== "boolean") return null;
  }
  // The FD7 uses the entire 4:3 sensor when either dimension exceeds VGA.
  const scaled = req.width > MAX_W || req.height > MAX_H;
  const width = scaled ? MAX_W : req.width,
    height = scaled ? MAX_H : req.height;
  const seed = ((req.frameIndex * 7919 + 31337) % 1000000) * 0.001;
  const field = o.flash || o.captureMode === "FIELD";
  const stage: Stage = {
    index: 0,
    passes: [
      {
        // The sensor, the camera and the JPEG are done by now.
        body: "dst[i]=src[i];",
        prepare: true,
        args: [],
      },
    ],
  };
  return { stage, width, height, scaled, field, seed, o };
}

export async function renderMavica(
  req: WorkerFilterRequest,
  plan: NonNullable<ReturnType<typeof mavicaPlan>>,
) {
  const { width, height, scaled, stage, field, seed, o } = plan;
  const generation = deviceGeneration;
  const { preview, ...post } = stage;
  const full = scaled || preview ? takeReadbackContext(req.width, req.height) : null;
  let sensor = full;
  try {
    if (scaled) sensor = takeReadbackContext(width, height);
    if ((scaled || preview) && (!full || !sensor)) return null;
    let data = new Uint8ClampedArray(req.imageData);
    if (scaled && full && sensor) {
      full.putImageData(new ImageData(data, req.width, req.height), 0, 0);
      sensor.imageSmoothingEnabled = true;
      sensor.drawImage(full.canvas, 0, 0, width, height);
      data = sensor.getImageData(0, 0, width, height).data;
    }
    const wb = o.lighting === "AUTO" ? computeAutoAwb(data) : AWB[o.lighting as keyof typeof AWB];
    const { rb, g } = NOISE_PARAMS[o.quality as keyof typeof NOISE_PARAMS];
    const pre: Stage[] = [
      {
        index: 0,
        passes: [
          ...(o.smear ? [columnSums((o.flash ? 245 : 235) / 255, width)] : []),
          {
            native: true,
            extra: camera(!!o.smear),
            args: [
              ...wb,
              +(o.lighting === "FLUORESCENT"),
              seed,
              o.flash ? o.flashPower : -1,
              o.flashFalloff,
              width * (0.5 + o.flashOffsetX * 0.2),
              height * (0.45 + o.flashOffsetY * 0.2),
              Math.max(width, height) * 0.9,
              SCENE_MODE_ID[o.sceneMode],
              FX_ID[o.pictureEffect],
              o.flash ? 42 : 50,
              rb,
              g,
            ],
            body: `let left=color(p-vec2i(1,0));c=vec3f(left.r,color(p).g,left.b)/255.0;`,
          },
        ],
      },
      {
        index: 1,
        passes: [
          {
            native: true,
            extra: hash,
            args: [+field, Number(o.frameJitter), seed],
            body: interlace,
          },
        ],
      },
    ];
    if (field)
      pre.push({
        index: 2,
        passes: [
          {
            native: true,
            args: [0.22],
            body: `
      if(p.y>0 && p.y<size.y-1){
        let avg=(sampleAt(p-vec2i(0,1)).rgb+sampleAt(p+vec2i(0,1)).rgb)*0.5;
        c=c*(1.0-arg(0))+avg*arg(0);
      }`,
          },
        ],
      });
    const before = await execute(pre, data.buffer, width, height, false, false);
    if (!before || generation !== deviceGeneration) return null;
    const exposure = before.frames[pre.length - 1];
    const complexity = estimateSceneComplexity(new Uint8ClampedArray(exposure), width, height);
    // The camera always starts a fresh JPEG, independent of the video clock.
    const jpeg = jpegArtifact(
      { ...req, width, height, frameIndex: 0, prevOutputs: {} },
      0,
      getBudgetedJpegPreset(o.quality, complexity, o.flash),
    );
    if (!jpeg) return null;
    // Keep the codec's scratch layout without caching its intermediate
    // picture. Only the finished camera output belongs to chain index 0.
    jpeg.index = 1;
    if (jpeg.history) jpeg.history.inputOnly = true;
    const result = await execute([jpeg, post], exposure, width, height, false, false);
    if (!result || generation !== deviceGeneration) return null;
    if (full && sensor) {
      sensor.putImageData(
        new ImageData(new Uint8ClampedArray(result.frames[0]), width, height),
        0,
        0,
      );
      if (scaled) {
        full.imageSmoothingEnabled = false;
        full.drawImage(sensor.canvas, 0, 0, req.width, req.height);
        result.frames[0] = full.getImageData(0, 0, req.width, req.height).data.buffer;
      }
      if (preview) {
        const small = canvasPreview(full.canvas, Math.max(preview.width, preview.height));
        if (!small) return null;
        result.previews.set(0, small.imageData);
      }
    }
    return result;
  } finally {
    if (full) releasePooledCanvas(full.canvas);
    if (sensor && sensor !== full) releasePooledCanvas(sensor.canvas);
  }
}
