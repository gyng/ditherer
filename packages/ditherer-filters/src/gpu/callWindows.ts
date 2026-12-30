import { defaults, paintPanes, paneMix, wearOf } from "../filters/infiniteCallWindows";
import type { FilterOptionValues } from "../filters/types";
import { releasePooledCanvas } from "../utils/index";
import type { WorkerFilterRequest } from "../workers/types";
import type { Pass, Stage } from "./device";

// One invocation per compression block. Keep the averages on the byte
// grid, omitting pixels outside the recursive panes just like BLOCK_FS.
const blocks = `
let side=i32(arg(0));
let columns=i32(arg(1));
let Q=i32(arg(2));
let origin=vec2i(i32(i)%columns,i32(i)/columns)*side;
let extent=min(vec2i(side),size-origin);
var sum=vec3i(0);
var n=0;
for(var y=0;y<14;y++){
  if(y>=extent.y){break;}
  for(var x=0;x<14;x++){
    if(x>=extent.x){break;}
    let at=(origin.y+y)*size.x+origin.x+x;
    let v=tmp[u32(at)];
    if((v>>24u)==0u){continue;}
    sum+=vec3i(round(unpack4x8unorm(v).rgb*255.0));n++;
  }
}
let index=u32(size.x*size.y)+i;
if(n==0){tmp[index]=0u;return;}
let noise=(f32((origin.x*29+origin.y*17+i32(arg(3))) & 31)-15.5)*arg(4);
let steps=(2*sum+vec3i(Q*n))/(2*Q*n);
let rgb=vec3f(steps*Q)+noise*vec3f(1.0,0.75,1.1);
tmp[index]=pack4x8unorm(vec4f(floor(rgb+0.5)/255.0,1.0));`;

// Match the order of the GL byte arithmetic. A different rounding of a
// half-integer can feed the next frame's block into a different quantizer bin.
const helpers = `
fn toByte(color:vec3f)->vec3f{return clamp(floor(color+0.5),vec3f(0),vec3f(255));}
fn pane(point:vec2i)->vec4f{
  let size=dims();
  let pixel=round(unpack4x8unorm(tmp[u32(point.y*size.x+point.x)])*255.0);
  if(arg(4)==0.0||pixel.a==0.0){return pixel;}
  let cell=point/i32(arg(0));
  let index=size.x*size.y+cell.y*i32(arg(1))+cell.x;
  let rgb=round(unpack4x8unorm(tmp[u32(index)]).rgb*255.0);
  var value=toByte(pixel.rgb*(1.0-arg(5))+rgb*arg(5));
  if((point.y+i32(arg(2)))%3==0){value=toByte(value*arg(6));}
  return vec4f(value,pixel.a);
}`;
const panes = `
let layer=pane(p);
if(layer.a>0.0){
  var rgb=layer.rgb;
  let shift=i32(arg(3));
  if(shift>0){
    let red=pane(vec2i(min(p.x+shift,size.x-1),p.y)).r;
    let blue=pane(vec2i(max(p.x-shift,0),p.y)).b;
    rgb=toByte(vec3f(rgb.r*(1.0-arg(7))+red*arg(7),rgb.g,rgb.b*(1.0-arg(7))+blue*arg(7)));
  }
  let opacity=layer.a/255.0*arg(8);
  let seen=alpha*(1.0-opacity);
  let covered=seen+opacity;
  c=toByte((round(c*255.0)*seen+rgb*opacity)/max(covered,0.001))/255.0;
  alpha=covered;
}`;

export function callWindowsStage(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { width, height, frameIndex } = req;
  const { id } = req.chain[index];
  const previous = req.prevOutputs[id];
  const output = previous?.byteLength === width * height * 4 ? previous : undefined;
  const history = { id, needsInput: false, input: undefined, output };
  if (!output) return { index, history, passes: [{ native: true, args: [], body: "" }] };
  if (
    ![o.depth, o.scalePerDepth, o.drift, o.mix, o.digitalDegrade, o.accentHue].every(
      Number.isFinite,
    ) ||
    Number(o.depth) < 1 ||
    Number(o.depth) > 12
  )
    return null;
  const { s, blockSize, quantStep, blockBlend, lineDim, shift, chromaMix } = wearOf(
    Number(o.digitalDegrade),
  );
  const worn = s > 0.001;
  const columns = Math.ceil(width / blockSize);
  const count = columns * Math.ceil(height / blockSize);
  const passes: Pass[] = [];
  if (worn)
    passes.push({
      prepare: true,
      count,
      args: [blockSize, columns, quantStep, (frameIndex * 11) & 31, s],
      body: blocks,
    });
  passes.push({
    native: true,
    args: [
      blockSize,
      columns,
      frameIndex % 3,
      worn ? shift : 0,
      +worn,
      blockBlend,
      lineDim,
      chromaMix,
      paneMix(Number(o.mix)),
    ],
    extra: helpers,
    body: panes,
  });
  return { index, history, feedbackScratch: worn ? count * 4 : 0, passes };
}

// Defer Canvas drawing until this plan is actually submitted. The feedback
// plane carries the pane layer, leaving history owned by the worker.
export function bindPanes(req: WorkerFilterRequest, stage: Stage) {
  const { history } = stage;
  if (!history?.output) return true;
  const { width, height, frameIndex } = req;
  const options = { ...defaults, ...req.chain[stage.index].options };
  const layer = paintPanes(
    width,
    height,
    new Uint8ClampedArray(history.output),
    options,
    frameIndex,
  );
  if (!layer) return false;
  try {
    history.output = layer.overlayCtx.getImageData(0, 0, width, height).data.buffer;
    return true;
  } finally {
    releasePooledCanvas(layer.overlayCtx.canvas);
  }
}
