import { gaussianPairs } from "../utils/gaussianBlurPass";
import type { Pass } from "./device";
import {
  getGLCtx,
  ensureFloatTexture,
  ensureTexture,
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
// Some nearest samplers drop the low bits of normalized UVs before
// multiplying by the texture extent. Probe the boundary between texels
// zero and one of a three-pixel row in the same draw as the half test.
// Keep the clamp so the compiler cannot cancel normalization at a tie.
const floatingUV = `
fn nearestTexel(uv:vec2f,size:vec2i)->vec2i {
  return min(size-1,vec2i(clamp(uv,vec2f(0),vec2f(1))*vec2f(size)));
}
`;
const fixedUV = `
fn nearestTexel(uv:vec2f,size:vec2i)->vec2i {
  let fixedPoint=vec2u(clamp(uv,vec2f(0),vec2f(1))*65536.0);
  return min(size-1,vec2i((fixedPoint*vec2u(size))>>vec2u(16)));
}
`;

let rounding: string | undefined;
resetWithGL(() => {
  rounding = undefined;
});

export function halfShader() {
  if (rounding) return rounding;
  // The first GPU draw can precede the reference draw in a new worker.
  // Probe before compiling so this shader stays consistent across that cut.
  const gl = getGLCtx()?.gl;
  if (!gl || gl.isContextLost()) return nearest + floatingUV;
  const target = ensureFloatTexture(gl, "gpu:half", 1, 1);
  if (!target) return (rounding = nearest + floatingUV);
  const row = ensureTexture(gl, "gpu:nearest", 3, 1);
  const probe = linkProgram(
    gl,
    `#version 300 es
precision highp float;
uniform float value;
uniform sampler2D samples;
out vec4 pixel;
void main(){pixel=vec4(value,texture(samples,vec2(0.333336,0.5)).r,0.0,1.0);}`,
    ["value", "samples"],
  );
  try {
    const pixel = new Float32Array(4);
    drawPass(
      gl,
      target,
      1,
      1,
      probe,
      () => {
        gl.uniform1f(probe.uniforms.value ?? null, 0.3);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, row.tex);
        const data = new Uint8Array(12);
        data[4] = 255;
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 3, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
        gl.uniform1i(probe.uniforms.samples ?? null, 0);
      },
      getQuadVAO(gl),
    );
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel);
    const half = pixel[0] > 0 && pixel[0] < 0.3 ? truncate : nearest;
    return (rounding = half + (pixel[1] === 0 ? fixedUV : floatingUV));
  } finally {
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(null);
    gl.deleteProgram(probe.prog);
  }
}

/** Keep the horizontal blur in the second scratch plane. Sharpen and
 * the glow filters composite the vertical result from the first. */
export function gaussian(
  pixels: number,
  sigma: number,
  radius: number,
  source: "source" | "scratch",
): Pass[] {
  const { center, pairs } = gaussianPairs(sigma, radius);
  const args = [center, pairs.length, ...pairs.flat()];
  return [true, false].map((across) => {
    const first = across && source === "source";
    return {
      prepare: true,
      half: true,
      scratch: pixels * 16,
      args,
      extra: `
fn fetch(q: vec2i) -> vec4f {
  return ${first ? "sampleAt(q)" : across ? "getFloat(indexAt(q))" : "getFloat(u32(params[3])+indexAt(q))"};
}
`,
      body: `
  let n = u32(params[3]);
  let axis = vec2i(${across ? "1,0" : "0,-1"});
  var sum = fetch(p)*arg(0);
  for (var j=0u; j<u32(arg(1)); j++) {
    let offset = arg(2u+2u*j);
    let step = axis*i32(offset);
    // Match the texture filter's 8-bit fractional weights.
    let k = round(fract(offset)*256.0)/256.0;
    let a = mix(fetch(p+step),fetch(p+step+axis),k);
    let b = mix(fetch(p-step),fetch(p-step-axis),k);
    sum += ${first ? "(filtered(a)+filtered(b))" : "(quantizeToF16(a)+quantizeToF16(b))"}*arg(3u+2u*j);
  }
  storeFloat(${across ? "n+i" : "i"},asHalf(sum));`,
    };
  });
}
