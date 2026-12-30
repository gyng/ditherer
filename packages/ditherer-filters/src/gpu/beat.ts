import { beatTurn } from "../filters/kinetic";
import type { WorkerFilterRequest } from "../workers/types";
import { opaqueRGBA } from "../utils/opaque";
import type { Stage, Pass } from "./device";

// The canvas backend can round the same inverse transform differently at
// a few pixel centers. Measure both axes with a two-pixel-wide alternating
// strip, once per size. Only accept a four-bit bilinear sampler. The table
// stores coordinates, never any image data from the user.
const axes = new Map<string, number[]>();
function sampleAxis(from: number, to: number, vertical: boolean) {
  const key = `${from}/${to}/${vertical}`;
  const cached = axes.get(key);
  if (cached) return cached;
  const canvas = (extent: number) => {
    const surface =
      typeof document === "undefined"
        ? new OffscreenCanvas(2, 2)
        : document.createElement("canvas");
    surface.width = vertical ? 2 : extent;
    surface.height = vertical ? extent : 2;
    return surface.getContext("2d", { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
  };
  const source = canvas(from),
    dest = canvas(to);
  if (!source || !dest) return null;
  const mask = source.createImageData(source.canvas.width, source.canvas.height);
  for (let j = 0; j < 2 * from; j++) {
    mask.data[j * 4] = ((vertical ? j >> 1 : j % from) & 1) * 255;
    mask.data[j * 4 + 3] = 255;
  }
  source.putImageData(mask, 0, 0);
  dest.drawImage(source.canvas, 0, 0, dest.canvas.width, dest.canvas.height);
  const measured = dest.getImageData(0, 0, vertical ? 1 : to, vertical ? to : 1).data;
  const predicted = (x: number) => Math.floor(((16 - Math.abs(16 - (x % 32))) * 255) / 16);
  const coords: number[] = [];
  const end = (from - 1) * 16;
  for (let j = 0; j < to; j++) {
    const v = measured[j * 4];
    const q = Math.max(0, Math.min(end, Math.floor(((j + 0.5) * 16 * from) / to) - 8));
    if (predicted(q) === v) coords.push(q);
    else if (q < end && predicted(q + 1) === v) coords.push(q + 1);
    else if (q > 0 && predicted(q - 1) === v) coords.push(q - 1);
    else return null;
  }
  if (axes.size >= 16) axes.delete(axes.keys().next().value!);
  axes.set(key, coords);
  return coords;
}

const sampler = `
fn beatPixel(k:u32)->vec4u{
  var packed=0u;
  if(arg(3)==0.0){packed=src[k];}else{packed=tmp[u32(arg(4))+k];}
  return vec4u(packed&255u,(packed>>8u)&255u,(packed>>16u)&255u,255u);
}
`;

function scaleFrame(w: number, h: number, dw: number, dh: number, save: boolean): Pass | null {
  const x = sampleAxis(w, dw, false),
    y = sampleAxis(h, dh, true);
  if (!x || !y) return null;
  const original = save ? w * h : dw * dh;
  return {
    prepare: true,
    count: dw * dh,
    extra: sampler,
    args: [w, h, dw, +!save, original, ...x, ...y],
    body: `
    let width=u32(arg(0));
    let height=u32(arg(1));
    let across=u32(arg(2));
    let q=vec2u(u32(arg(5u+i%across)),u32(arg(5u+across+i/across)));
    let a=min(q/16u,vec2u(width-1u,height-1u));
    let b=min(a+1u,vec2u(width-1u,height-1u));
    let t=q%16u;
    let top=beatPixel(a.x+a.y*width)*(16u-t.x)+beatPixel(b.x+a.y*width)*t.x;
    let bottom=beatPixel(a.x+b.y*width)*(16u-t.x)+beatPixel(b.x+b.y*width)*t.x;
    let rgb=(top*(16u-t.y)+bottom*t.y)/256u;
    let value=rgb.r|(rgb.g<<8u)|(rgb.b<<16u)|0xff000000u;
    if(arg(3)==0.0){tmp[u32(arg(4))+u32(params[3])+i]=value;}
    else{dst[i]=value;}`,
  };
}

export function beatStage(req: WorkerFilterRequest, index: number): Stage | null {
  const { id } = req.chain[index];
  if (req.width > 16384 || req.height > 16384) return null;
  return {
    index,
    history: { id, needsInput: true, inputOnly: true, input: undefined, output: undefined },
    passes: [{ args: [], body: "dst[i]=src[i];", prepare: true }],
  };
}

export function bindBeat(req: WorkerFilterRequest, stage: Stage, trial: boolean) {
  const { width, height, frameIndex } = req;
  const entry = req.chain[stage.index];
  const pixels = width * height;
  const turn = beatTurn(
    width,
    height,
    {
      ...entry.options,
      _frameIndex: frameIndex,
      _chainIndex: entry.place ?? stage.index,
      _playbackTime: req.playbackTime,
      _mediaTime: req.mediaTime,
    },
    req.prevInputs[entry.id]?.byteLength === 4 * pixels,
    trial,
  );
  const { sw, sh, scaled, prior, capture } = turn;
  if (prior) {
    if (!opaqueRGBA(prior.data.buffer)) return null;
    stage.uploads = [prior.data.buffer];
    const show = scaled
      ? scaleFrame(sw, sh, width, height, false)
      : {
          prepare: true,
          args: [],
          body: "dst[i]=tmp[i+u32(params[3])];",
        };
    if (!show) return null;
    stage.passes[0] = show;
  }
  if (scaled && capture) {
    stage.snapshot = { bytes: sw * sh * 4, scratch: 0 };
    // The prior sample occupies the read plane of this snapshot. Only the
    // downsampled frame written by the first pass needs to travel back.
    if (prior) {
      stage.snapshot.previous = prior.data.buffer;
      delete stage.uploads;
    }
    const shrink = scaleFrame(width, height, sw, sh, true);
    if (!shrink) return null;
    stage.passes.unshift(shrink);
  }
  return (frames: ArrayBuffer[]) => {
    if (trial) return;
    let current: ImageData | undefined;
    if (capture) {
      const bytes = scaled
        ? stage.snapshot!.next!
        : (stage.index ? frames[stage.index - 1] : req.imageData).slice(0);
      current = new ImageData(new Uint8ClampedArray(bytes), sw, sh);
    }
    turn.commit(current);
  };
}
