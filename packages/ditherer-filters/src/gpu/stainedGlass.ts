import stainedGlass, { preparePanes, finishPanes } from "../filters/stainedGlass";
import type { FilterOptionValues } from "../filters/types";
import { releasePooledCanvas, takePooledCanvas } from "../utils/index";
import { numberOr, uniformValue } from "../utils/shaderFilter";
import type { WorkerFilterRequest } from "../workers/types";
import type { Pass, Stage } from "./device";
import { emitShade } from "./emitShade";
import { textureShader } from "./texturePass";

// The CPU planner makes a small label image, followed by a row-aligned
// list of colors and a final row containing the height of the label image.
// Accumulate weights for up to eight nearby panes, as in stainedGlass.ts.
const panes = `
fn hasDepth()->bool{return false;}
@fragment fn effect(in:Quad)->@location(0) vec4f{
  let size=vec2i(textureDimensions(state));
  let rows=vec2i(round(textureLoad(state,vec2i(0,size.y-1),0).rg*255.0));
  let labels=vec2i(size.x,rows.x+rows.y*256);
  let p=vec2f(in.uv.x,1.0-in.uv.y)*vec2f(dims());
  let q=p/vec2f(dims())*vec2f(labels)-0.5;
  let base=floor(q+0.5);
  var names:array<i32,8>;var weights:array<f32,8>;
  var known=0;var best=0;var most=0.0;
  for(var y=-2;y<=2;y++){for(var x=-2;x<=2;x++){
    let at=base+vec2f(f32(x),f32(y));
    let d=at-q;
    let pane=vec2i(round(textureLoad(state,clamp(vec2i(at),vec2i(0),labels-1),0).rg*255.0));
    let id=pane.x+pane.y*256;
    var k=0;
    for(;k<known;k++){if(names[k]==id){break;}}
    if(k==8){continue;}
    if(k==known){names[k]=id;known++;}
    weights[k]+=exp(-dot(d,d)*0.55);
    if(weights[k]>most){most=weights[k];best=id;}
  }}
  return textureLoad(state,vec2i(best%size.x,labels.y+best/size.x),0);
}`;

export function glassRenderer(helpers: () => string) {
  let finish: string | null | undefined;
  let initial: ReturnType<typeof textureShader> | undefined;
  function pass(options: FilterOptionValues, width: number, height: number): Pass[] | null {
    if (finish === undefined) {
      const shader = emitShade(
        finishPanes.replace(/\bfinish(?=\s*\()/, "shade"),
        new Map([
          ["u_cellSize", { text: "arg(0)", width: 1 }],
          ["u_leadingWidth", { text: "arg(1)", width: 1 }],
          ["u_shine", { text: "arg(2)", width: 1 }],
          ["u_paint", { text: "arg(3)", width: 1 }],
          ["u_leadingColor", { text: "triple(4)", width: 3 }],
        ]),
      );
      finish = shader ? helpers() + shader : null;
      if (finish) initial = textureShader(panes, { finish });
    }
    const { optionTypes, defaults } = stainedGlass;
    if (!initial || !optionTypes || !defaults) return null;
    const color = uniformValue(optionTypes.leadingColor, options.leadingColor);
    if (typeof color === "number") return null;
    const args = ["cellSize", "leadingWidth", "shine", "paint"].map((key) =>
      numberOr(options[key], defaults[key]),
    );
    args.push(...color);
    if (!args.every((value) => Number.isFinite(Math.fround(value)))) return null;
    return [{ args, body: "", render: initial(width, height, false) }];
  }
  function bind(req: WorkerFilterRequest, stage: Stage, trial: boolean) {
    if (stage.index !== 0 || req.inputBitmap || !finish) return null;
    const { width, height, imageData } = req;
    const canvas = takePooledCanvas(width, height);
    try {
      const ctx = canvas.getContext("2d", {
        willReadFrequently: true,
      }) as CanvasRenderingContext2D | null;
      if (!ctx) return null;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(imageData), width, height), 0, 0);
      const { table, commit } = preparePanes(canvas, {
        ...req.chain[0].options,
        _chainIndex: req.chain[0].place ?? 0,
        _chainEntryId: req.chain[0].id,
        _hasVideoInput: req.hasVideoInput,
        _isAnimating: req.isAnimating,
        _frameIndex: req.frameIndex,
      });
      stage.passes[0].render = textureShader(panes, { finish, table })(width, height, false);
      return () => {
        if (!trial) commit();
      };
    } finally {
      releasePooledCanvas(canvas);
    }
  }
  return { pass, bind };
}
