import {
  customShader,
  shaderFragment,
  blockedCode,
  type FilterDefinition,
} from "@gyng/ditherer-filters";
import { liveRenderer } from "./renderPreview";

// Validate a draft off-screen. A failure leaves the last committed source intact.
export async function checkShader(text: string, signal?: AbortSignal) {
  shaderFragment(text);
  const input = document.createElement("canvas");
  input.width = input.height = 16;
  const renderer = liveRenderer(true);
  const dispose = () => renderer.dispose();
  try {
    signal?.throwIfAborted();
    signal?.addEventListener("abort", dispose, { once: true });
    const result = await renderer.draw({
      input,
      frameIndex: 0,
      isAnimating: true,
      hasVideoInput: false,
      history: new Map(),
      steps: [
        {
          name: customShader.name,
          filter: customShader,
          options: { ...customShader.defaults, shader: text },
        },
      ],
    });
    if (result.steps.some((s) => s.backend === "GL-unavailable"))
      throw new Error("WebGL2 required for Custom shader");
  } finally {
    signal?.removeEventListener("abort", dispose);
    dispose();
  }
}
export async function checkShaders(steps: { filter: FilterDefinition }[], signal?: AbortSignal) {
  for (const { filter } of steps) {
    const text = filter.options?.shader;
    if (filter.name === "Custom shader" && typeof text === "string" && !blockedCode(filter))
      await checkShader(text, signal);
  }
}
