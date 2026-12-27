import { allowCode, codeAllowed, customShader } from "@gyng/ditherer-filters";
import { liveRenderer } from "utils/renderPreview";
import { requireReview } from "utils/codeReview";
import { fitInto, mixSize } from "./mixFrames";
import { endpoint, type Effect } from "./fader";

export const transitionExamples = {
  Iris: `vec3 shade(vec2 p) {
  float radius = length((p / u_res - 0.5) * 2.0);
  float edge = u_progress * 1.6;
  return mix(previous(p), src(p), smoothstep(edge - 0.15, edge, radius));
}`,
  Split: `vec3 shade(vec2 p) {
  float edge = abs(p.y / u_res.y - 0.5) * 2.0;
  return mix(src(p), previous(p), step(edge, u_progress));
}`,
};
const builtins = {
  fade: "return mix(src(p), previous(p), t);",
  wipe: `float a=radians(u_knob2);
 vec2 axis=vec2(cos(a),sin(a));
 float d=dot(p/u_res-0.5,axis)/dot(abs(axis),vec2(1.0))+0.5;
 float w=max(0.00001,u_knob3*0.5);
 float e=mix(-w,1.0+w,t);
 return mix(previous(p),src(p),smoothstep(e-w,e+w,d));`,
  bayer: `ivec2 q=ivec2(p);
 int x=q.x ^ q.y;
 int n=((x&1)<<5)|((q.y&1)<<4)|((x&2)<<2)|((q.y&2)<<1)|((x&4)>>1)|((q.y&4)>>2);
 return (float(n)+0.5)<64.0*t?previous(p):src(p);`,
  luma: `vec3 b=previous(p);
 float l=dot(b,vec3(0.2126,0.7152,0.0722));
 return mix(src(p),b,smoothstep(1.0-l,1.1-l,1.1*t));`,
  slide: `vec2 q=p+vec2(t*u_res.x,0.);
 return q.x<u_res.x?src(q):previous(q-vec2(u_res.x,0.));`,
  glitch: `vec2 block=floor(p/vec2(32.,12.));
 float key=fract(sin(dot(block,vec2(13.13,71.7)))*1183.27);
 vec2 q=p+vec2((key-0.5)*100.0*sin(t*3.14159),0.);
 return t>key?previous(q):src(q);`,
};
const sources = Object.fromEntries(
  Object.entries(builtins).map(([key, body]) => [
    key,
    "vec3 shade(vec2 p){float t=u_progress;" + body + "}",
  ]),
);
// Only constant bundled texts. A set or an agent can never extend this list.
for (const text of [...Object.values(sources), ...Object.values(transitionExamples)])
  allowCode({ kind: "Custom shader", text });
export function reviewEffect(effect?: Effect, origin = "agent") {
  if (effect?.type === "custom")
    requireReview(
      [{ filter: { name: "Custom shader", options: { shader: effect.shader } } }],
      origin,
    );
}
export class TransitionRenderer {
  private renderer: ReturnType<typeof liveRenderer> | null = null;
  private first = document.createElement("canvas");
  private other = document.createElement("canvas");

  textures = 0;
  async render(
    a: HTMLCanvasElement,
    b: HTMLCanvasElement,
    t: number,
    effect: Effect,
    screen?: { width: number; height: number },
  ) {
    const end = endpoint(t);
    if (end) return end === "A" ? a : b;
    const shader = effect.type === "custom" ? effect.shader! : sources[effect.type];
    if (!codeAllowed({ kind: "Custom shader", text: shader }))
      throw new Error("Review the transition shader first");
    const renderer = (this.renderer ??= liveRenderer(true));
    const size = mixSize(a, b, screen);
    const input = a.width === size.width && a.height === size.height ? a : this.first;
    if (input !== a) fitInto(input, a, size);
    const ctx = fitInto(this.other, b, size, true);
    const output = ctx.getImageData(0, 0, size.width, size.height).data;
    const result = await renderer.draw({
      input,
      frameIndex: 0,
      transition: true,
      isAnimating: true,
      hasVideoInput: true,
      history: new Map([[0, { output }]]),
      steps: [
        {
          name: "Transition",
          filter: customShader,
          options: {
            ...customShader.defaults,
            shader,
            knob1: t,
            knob2: effect.angle ?? 0,
            knob3: effect.softness ?? 0.08,
          },
        },
      ],
    });
    if (result.steps.length !== 1 || result.steps[0].backend?.startsWith("GL-unavailable"))
      throw new Error("Transition needs WebGL2");
    this.textures = result.textures ?? 0;

    return result.canvas;
  }
  dispose() {
    this.renderer?.dispose();
    this.renderer = null;
    this.first.width = this.other.width = 0;
    this.textures = 0;
  }
}
