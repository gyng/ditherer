import type { Pass } from "./device";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";

export type FrameHistory = {
  id: string;
  needsInput: boolean;
  input: ArrayBuffer | undefined;
  output: ArrayBuffer | undefined;
};

export function temporalPass(req: WorkerFilterRequest, index: number, o: FilterOptionValues) {
  const { id, filterName } = req.chain[index];
  const bytes = req.width * req.height * 4;
  const input = req.prevInputs[id],
    output = req.prevOutputs[id];
  const history: FrameHistory = {
    id,
    needsInput: filterName === "Temporal Edge",
    input: input?.byteLength === bytes ? input : undefined,
    output: output?.byteLength === bytes ? output : undefined,
  };
  const stage = (pass: Pass) => ({ history, index, passes: [pass] });
  if (filterName === "Temporal Edge")
    return stage({
      args: [
        Number(o.threshold) / 255,
        Number(o.sensitivity),
        1 - Number(o.decayRate),
        +!!history.input,
        +(!!o.accumulate && !!history.output),
      ],
      native: true,
      body: `
    var edge=vec3f(0);
    if(arg(3)>0.0){edge=max(vec3f(0),abs(c-unpack4x8unorm(tmp[i]).rgb)-arg(0))*arg(1);}
    if(arg(4)>0.0){edge=max(edge,floor(unpack4x8unorm(tmp[i+u32(size.x*size.y)]).rgb*255.0*arg(2))/255.0);}
    c=edge;`,
    });
  if (filterName === "Temporal AA")
    return stage({
      args: [
        +!!history.output,
        Math.max(0, Math.min(0.95, Number(o.blend))),
        Math.max(0, Number(o.slack)) / 255,
      ],
      native: true,
      body: `
    if(arg(0)>0.0){
      var low=c;var high=c;
      for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
        let other=sampleAt(p+vec2i(x,y)).rgb;
        low=min(low,other);
        high=max(high,other);
      }}
      let last=unpack4x8unorm(tmp[i]).rgb;
      c=mix(c,clamp(last,low-arg(2),high+arg(2)),arg(1));
    }`,
    });
  const mode = ["BLEND", "MAX", "ADDITIVE", "RUNNING_AVERAGE"].indexOf(String(o.mode));
  if (filterName !== "Long Exposure" || mode < 0) return null;
  // Max and Additive make a hard decision at the brightness threshold.
  // A one-byte spatial difference upstream could erase an entire trail.
  if (
    (mode === 1 || mode === 2) &&
    req.chain
      .slice(0, index)
      .some(
        (e) =>
          !["Flip", "Invert", "Posterize"].includes(e.filterName) &&
          (req.linearize || e.filterName !== "Grayscale"),
      )
  )
    return null;
  return stage({
    args: [
      +!!history.output,
      mode,
      Number(o.blendFactor),
      Number(o.decay),
      Number(o.brightnessThreshold) / 255,
    ],
    native: true,
    extra: `
    fn settle(next:vec3f,last:vec3f,goal:vec3f)->vec3f{
      let stuck=abs(next-last)<=vec3f(0.5/255.0);
      return select(next,last+sign(goal-last)/255.0,stuck & (abs(goal-last)>=vec3f(0.75/255.0)));
    }`,
    body: `
    if(arg(0)>0.0){
      let last=unpack4x8unorm(tmp[i]).rgb;
      let prev=light(last);
      let cur=light(c);
      let decay=arg(3);
      let retained=prev*(1.0-decay);
      let above=(c.r+c.g+c.b)/3.0>=arg(4);
      switch i32(arg(1)){
        case 0:{c=settle(screen(prev*arg(2)+cur*(1.0-arg(2))),last,c);}
        case 1:{
          var dec=screen(retained);
          if(decay>0.0){dec=settle(dec,last,vec3f(0));}
          c=select(dec,max(c,dec),above);
        }
        case 2:{
          let add=select(vec3f(0),cur*0.3,above);
          let sum=screen(clamp(retained+add,vec3f(0),vec3f(1)));
          let goal=screen(clamp(add/max(decay,0.0001),vec3f(0),vec3f(1)));
          c=select(sum,settle(sum,last,goal),decay>0.0);
        }
        default:{
          let average=screen(retained+cur*decay);
          c=select(average,settle(average,last,c),decay>0.0);
        }
      }
    }`,
  });
}

// GPU slots are a cache, never a substitute for the committed frames.
// Check both inputs on every reuse, including after a seek or failed render.
type Slot = { buffer: GPUBuffer; input?: Uint32Array; output: Uint32Array };
const capacity = 32 * 1024 * 1024;
function same(saved: Uint32Array | undefined, given: ArrayBuffer | undefined) {
  if (!given || !saved || saved.byteLength !== given.byteLength) return false;
  const other = new Uint32Array(given);
  for (let i = 0; i < other.length; i++) if (other[i] !== saved[i]) return false;
  return true;
}

export class FrameCache {
  private slots = new Map<string, Slot>();
  private bytes = 0;
  private remove(id: string) {
    const old = this.slots.get(id);
    if (old) {
      this.slots.delete(id);
      this.bytes -= old.buffer.size;
    }
    return old;
  }
  // Reserve a matching buffer for exclusive use until this request ends.
  borrow(h: FrameHistory, bytes: number) {
    const entry = this.slots.get(h.id);
    if (
      entry &&
      entry.buffer.size === bytes &&
      same(entry.output, h.output) &&
      (!h.needsInput || same(entry.input, h.input))
    )
      return this.remove(h.id)?.buffer;
    return undefined;
  }
  save(id: string, buffer: GPUBuffer, output: ArrayBuffer, input?: ArrayBuffer) {
    if (buffer.size > capacity) return false;
    this.remove(id)?.buffer.destroy();
    while (this.bytes + buffer.size > capacity || this.slots.size >= 16)
      this.remove(this.slots.keys().next().value!)?.buffer.destroy();
    this.slots.set(id, {
      buffer,
      output: new Uint32Array(output.slice(0)),
      ...(input ? { input: new Uint32Array(input.slice(0)) } : {}),
    });
    this.bytes += buffer.size;
    return true;
  }
}
