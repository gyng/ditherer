import { gaussianPairs } from "../utils/gaussianBlurPass";
import type { Pass } from "./device";
import {
  getExistingGLCtx,
  ensureFloatTexture,
  linkProgram,
  drawPass,
  getQuadVAO,
} from "../gl/index";
import { resetWithGL } from "../gl/lifetime";

// The same RGBA16F fragment write can round to nearest or toward zero.
// The difference compounds through diffusion and can change which side
// of an ink threshold a pixel lands on. Match the active WebGL renderer
// once per context. A clear rounds differently from a draw on Metal.
const nearest = `
fn asHalf(v:vec4f) -> vec4f {
  return vec4f(unpack2x16float(pack2x16float(v.xy)),unpack2x16float(pack2x16float(v.zw)));
}
`;
const truncate = `
fn asHalf(value:vec4f) -> vec4f {
  let normal = bitcast<vec4f>(bitcast<vec4u>(value) & vec4u(0xffffe000u));
  let subnormal = trunc(value*16777216.0)/16777216.0;
  return select(subnormal,normal,abs(value) >= vec4f(0.00006103515625));
}
`;

let rounding: string | undefined;
resetWithGL(() => {
  rounding = undefined;
});

export function halfShader() {
  if (rounding) return rounding;
  const gl = getExistingGLCtx()?.gl;
  if (!gl || gl.isContextLost()) return nearest;
  const target = ensureFloatTexture(gl, "gpu:half", 1, 1);
  if (!target) return (rounding = nearest);
  const probe = linkProgram(
    gl,
    `#version 300 es
precision highp float;
uniform float value;
out vec4 pixel;
void main(){pixel=vec4(value);}`,
    ["value"],
  );
  try {
    const pixel = new Float32Array(4);
    drawPass(
      gl,
      target,
      1,
      1,
      probe,
      () => gl.uniform1f(probe.uniforms.value ?? null, 0.3),
      getQuadVAO(gl),
    );
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel);
    return (rounding = pixel[0] > 0 && pixel[0] < 0.3 ? truncate : nearest);
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(null);
    gl.deleteProgram(probe.prog);
  }
}

/** Gaussian across then down, leaving the result in the first half-float
 * plane. Reuse the horizontal plane for every scale. Bloom alone needs a
 * third plane to keep the first scale. Composite in the final vertical
 * pass so no weighted sum is ever rounded to half precision. */
export function gaussian(
  pixels: number,
  sigma: number,
  radius: number,
  source: "source" | "scratch",
  bloomStrength?: number,
): Pass[] {
  const { center, pairs } = gaussianPairs(sigma, radius);
  const kernel = [center, pairs.length, ...pairs.flat()];
  const passes: Pass[] = [];
  const bloom = bloomStrength !== undefined;
  const scratch = pixels * (bloom ? 24 : 16);
  for (let scale = 0; scale < (bloom ? 3 : 1); scale++) {
    for (const across of [true, false]) {
      const first = across && source === "source";
      const extra = `
fn fetch(q: vec2i) -> vec4f {
  return ${first ? "sampleAt(q)" : across ? "getFloat(indexAt(q))" : "getFloat(u32(params[3])+indexAt(q))"};
}
`;
      const composite = !across && scale === 2;
      const store = composite
        ? `let glow = getFloat(2u*n+i).rgb*0.5 + getFloat(i).rgb*0.3 + blurred.rgb*0.2;
           c = screen(light(c)+glow*arg(0));`
        : `storeFloat(${across ? "n+i" : "i"},blurred);`;
      passes.push({
        prepare: !composite,
        native: composite,
        half: true,
        scratch,
        args: [bloomStrength ?? 0, ...kernel],
        extra,
        body: `
  let n = u32(params[3]);
  let axis = vec2i(${across ? "1,0" : "0,-1"});
  var sum = fetch(p)*arg(1);
  for (var j=0u; j<u32(arg(2)); j++) {
    let offset = arg(3u+2u*j);
    let step = axis*i32(offset);
    // Match the texture filter's 8-bit fractional weights.
    let k = round(fract(offset)*256.0)/256.0;
    let a = mix(fetch(p+step),fetch(p+step+axis),k);
    let b = mix(fetch(p-step),fetch(p-step-axis),k);
    sum += ${first ? "(filtered(a)+filtered(b))" : "(quantizeToF16(a)+quantizeToF16(b))"}*arg(4u+2u*j);
  }
  let blurred = asHalf(sum);
  ${store}
  ${!across && bloom && scale === 0 ? "storeFloat(2u*n+i,blurred);" : ""}`,
      });
    }
  }
  return passes;
}
