import * as cinema from "../filters/twoColorCinema";
import * as events from "../filters/eventCamera";
import * as tube from "../filters/storageTube";
import type { FilterOptionValues } from "../filters/types";
import { HISTORY_GLSL } from "../utils/historyPass";
import type { WorkerFilterRequest } from "../workers/types";
import type { Stage } from "./device";
import { emitShade } from "./emitShade";

// The same GLSL as the canvas version, which reads one earlier frame.
const programs = new Map([
  ["Two-Color Cinema", { shader: cinema.shader, values: cinema.values, reads: "input" }],
  ["Event Camera", { shader: events.shader, values: events.values, reads: "input" }],
  ["Storage Tube", { shader: tube.shader, values: tube.values, reads: "output" }],
]);
export const historyEffects = new Set(programs.keys());

const pictures = `
fn fx_at(p:vec2f)->vec4f{return sampleAt(vec2i(floor(p)));}
fn fx_was(p:vec2f)->vec4f{
  if(arg(0)<0.5){return fx_at(p);}
  return unpack4x8unorm(tmp[indexAt(vec2i(floor(p)))]);
}
`;
const compiled = new Map<string, string | null>();

export function historyStage(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { filterName, id } = req.chain[index];
  const program = programs.get(filterName);
  if (!program) return null;
  const values: Record<string, number> = program.values(o);
  let code = compiled.get(filterName);
  if (code === undefined) {
    const inputs = new Map([
      ["u_res", { text: "vec2f(dims())", width: 2 }],
      ["u_hasLast", { text: "arg(0)", width: 1 }],
      ["u_frame", { text: "arg(1)", width: 1 }],
      ...Object.keys(values).map((key, i) => [key, { text: `arg(${i + 2})`, width: 1 }] as const),
    ]);
    const translated = emitShade(HISTORY_GLSL + program.shader, inputs);
    code = translated && pictures + translated;
    compiled.set(filterName, code);
  }
  if (!code) return null;
  const needsInput = program.reads === "input";
  const last = needsInput ? req.prevInputs[id] : req.prevOutputs[id];
  // A tube that holds nothing does not look back.
  const known =
    last?.byteLength === req.width * req.height * 4 && !(values.u_hold <= 1) ? last : undefined;
  return {
    index,
    history: {
      id,
      needsInput,
      inputOnly: needsInput,
      input: needsInput ? known : undefined,
      output: needsInput ? undefined : known,
    },
    passes: [
      {
        native: true,
        extra: code,
        args: [+!!known, req.frameIndex, ...Object.values(values)],
        body: "c=fx_shade(pos);",
      },
    ],
  };
}
