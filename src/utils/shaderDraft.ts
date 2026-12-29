import { shaderFragment, knobLabels, shaderHelp, shaderExamples } from "@gyng/ditherer-filters";

export function inspectDraft(text: string) {
  shaderFragment(text);
  const body = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ");
  if (!/\b(?:vec3\s+shade|void\s+mainImage)\s*\(/.test(body))
    throw new Error("Provide vec3 shade(vec2 p) or void mainImage(out vec4 color, in vec2 coord).");
  return {
    labels: knobLabels(text),
    status: "Source rules passed. Preview to test compilation.",
  };
}
export const shaderPrompt = () =>
  [
    "Write a Ditherer Custom shader. Return only the GLSL source, up to 16384 characters. Use descriptive knob labels and keep the default result visible. No discard, extra uniforms or flashing.",
    shaderHelp,
    "Example",
    Object.values(shaderExamples)[0],
    "Desired effect:",
  ].join("\n\n");
