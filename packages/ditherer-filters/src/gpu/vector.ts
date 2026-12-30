import {
  defaults,
  vectorCapture,
  vectorDisplay,
  type VectorRaster,
} from "../filters/vectorDisplay";
import { temporal } from "./registry";
import { paletteIsIdentity } from "../palettes/backend";
import { releasePooledCanvas } from "../utils/index";
import type { Stage } from "./device";
import type { WorkerFilterRequest } from "../workers/types";
export type { VectorRaster } from "../filters/vectorDisplay";

// Match high-quality Canvas 2D magnification (Mitchell-Netravali).
// Each repeated additive draw rounds back to bytes before the next one.
const glowShader = `
fn weights(a:f32)->vec4f{
 return (vec4f(1,16,1,0)+a*(vec4f(-9,0,9,0)+a*(vec4f(15,-36,27,-6)+a*vec4f(-7,21,-21,7))))/18.0;
}
fn spread(at:vec2f,extent:vec2i,offset:u32,amount:f32)->vec3f{
 let q=at*vec2f(extent)/vec2f(dims())-0.5;
 let start=vec2i(floor(q))-1;
 let wx=weights(fract(q.x));
 let wy=weights(fract(q.y));
 var result=vec3f(0);
 for(var y=0;y<4;y++){
   var row=vec3f(0);
   for(var x=0;x<4;x++){
     let spot=clamp(start+vec2i(x,y),vec2i(0),extent-1);
     let index=offset+u32(spot.y*extent.x+spot.x);
     row+=wx[x]*unpack4x8unorm(tmp[index]).rgb;
   }
   result+=row*wy[y];
 }
 let rgb=clamp(result,vec3f(0),vec3f(1))*255.0;
 return floor(rgb+0.5)*floor(amount)+floor(rgb*fract(amount)+0.5);
}
`;

export function vectorPlayback(req: WorkerFilterRequest) {
  const [first, tail] = req.chain;
  if (
    first?.filterName !== "Vector Display" ||
    !req.hasVideoInput ||
    !req.isAnimating ||
    req.inputBitmap ||
    req.stepOutputs !== false ||
    req.chain.length > 2 ||
    (tail &&
      (!["Bloom", "Vignette", "rgbStripe"].includes(tail.filterName) ||
        temporal(tail.filterName, tail.options))) ||
    req.chain.some(
      (e) =>
        e.branch ||
        e.area ||
        e.mix ||
        (e.resolution ?? 1) !== 1 ||
        !paletteIsIdentity(e.options?.palette as Parameters<typeof paletteIsIdentity>[0]),
    )
  )
    return false;
  const { glow, trail } = { ...defaults, ...first.options };
  return (
    Number.isFinite(glow) &&
    glow > 0 &&
    glow <= 2 &&
    Number.isFinite(trail) &&
    trail >= 0 &&
    trail <= 1
  );
}

function observer(req: WorkerFilterRequest) {
  const first = req.chain[0];
  return (
    first.options as { [vectorCapture]?: { read: (data: VectorRaster) => void } } | undefined
  )?.[vectorCapture]?.read;
}

export function captureVector(
  req: WorkerFilterRequest,
  read: (data: VectorRaster) => void,
): WorkerFilterRequest {
  if (!vectorPlayback(req)) return req;
  const [first, ...rest] = req.chain;
  const previous = observer(req);
  const options = {
    ...first.options,
    [vectorCapture]: {
      read: (data: VectorRaster) => {
        read(data);
        previous?.(data);
      },
    },
  };
  return { ...req, chain: [{ ...first, options }, ...rest] };
}

export function vectorStage(req: WorkerFilterRequest): Stage | null {
  if (!vectorPlayback(req)) return null;
  const { id, options } = req.chain[0];
  const previous = req.prevOutputs?.[id];
  const output = previous?.byteLength === 4 * req.width * req.height ? previous : undefined;
  const trail = Number(options?.trail ?? defaults.trail);
  // Compute the original floor in JS. A single extra byte surviving
  // one frame could otherwise continue to light up the next one.
  const args = Array.from({ length: 256 }, (_, i) => (output ? Math.trunc(i * trail) : 0));
  return {
    index: 0,
    history: { id, needsInput: false, input: undefined, output },
    passes: [
      {
        prepare: true,
        args,
        extra: glowShader,
        body: `
    let a=vec2i(i32(arg(256)),i32(arg(257)));
    let b=vec2i(i32(arg(259)),i32(arg(260)));
    let near=spread(pos,a,u32(size.x*size.y),arg(258));
    let far=spread(pos,b,u32(size.x*size.y+a.x*a.y),arg(261));
    let current=min(round(c*255.0)+near+far,vec3f(255));
    let past=tmp[i];
    let trail=vec3f(arg(past&255u),arg((past>>8u)&255u),arg((past>>16u)&255u));
    dst[i]=pack4x8unorm(vec4f(max(current,trail)/255.0,1.0));`,
      },
    ],
  };
}

function trace(req: WorkerFilterRequest) {
  const { width, height, frameIndex } = req;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  let raster: VectorRaster | undefined;
  try {
    context.putImageData(new ImageData(new Uint8ClampedArray(req.imageData), width, height), 0, 0);
    const output = vectorDisplay(canvas, {
      ...req.chain[0].options,
      _frameIndex: frameIndex,
      [vectorCapture]: {
        only: true,
        read: (data) => {
          raster = data;
          observer(req)?.(data);
        },
      },
    });
    if (output !== canvas) releasePooledCanvas(output);
    return raster;
  } finally {
    releasePooledCanvas(canvas);
  }
}

export function bindVector(req: WorkerFilterRequest, stage: Stage, source = trace(req)) {
  if (!source || source.beam.byteLength !== req.width * req.height * 4 || source.glow.length !== 2)
    return null;
  stage.uploads = [];
  for (const layer of source.glow) {
    stage.uploads.push(layer.pixels);
    // Canvas rounds each draw's globalAlpha to a byte. A layer above
    // one uses full-opacity draws followed by its fractional remainder.
    const amount = Math.round(layer.amount * 255) / 255;
    stage.passes[0].args.push(layer.width, layer.height, amount);
  }
  return source.beam;
}
