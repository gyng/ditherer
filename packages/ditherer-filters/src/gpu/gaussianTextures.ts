import { gaussianPairs } from "../utils/gaussianBlurPass";
import type { Pass } from "./device";
import { textureShader } from "./texturePass";

// Like drawGaussianBlur, let the hardware blend each pair of taps and
// round the intermediate results in RGBA16F attachments. Even occasional
// one-level differences turn into visible contour lines or halftone dots.
const fragment = (body: string, helpers = "") => `
fn hasDepth()->bool{return false;}
${helpers}
@fragment fn effect(in:Quad)->@location(0) vec4f{
  ${body}
}`;
const axisBlur = (axis: string) =>
  fragment(`
  let axis=${axis};
  var total=textureSampleLevel(state,heightSampler,in.uv,0.0)*arg(2);
  for(var i=0u;i<30u;i++){
    if(i>=u32(arg(3))){break;}
    let offset=axis*arg(6u+2u*i);
    let a=textureSampleLevel(state,heightSampler,in.uv+offset,0.0);
    let b=textureSampleLevel(state,heightSampler,in.uv-offset,0.0);
    total+=(a+b)*arg(7u+2u*i);
  }
  return total;`);
const blur = [axisBlur("vec2f(arg(0),0)"), axisBlur("vec2f(0,arg(1))")] as const;
const premultiply = fragment(`
  let c=textureSampleLevel(source,filtering,in.uv,0.0);
  return vec4f(c.rgb*c.a,c.a);`);
const unpremultiply = fragment(`
  let c=textureSampleLevel(state,heightSampler,in.uv,0.0);
  if(c.a<=0.0){return vec4f(0);}
  return vec4f(c.rgb/c.a,c.a);`);

const linear = `
fn light(c:vec3f)->vec3f{
  return select(c/12.92,pow((c+0.055)/1.055,vec3f(2.4)),c>=vec3f(0.04045));
}`;
const extract = fragment(
  `
  let c=textureSampleLevel(source,filtering,in.uv,0.0);
  return vec4f(max(light(c.rgb)-light(vec3f(arg(4))),vec3f(0)),c.a);`,
  linear,
);
const composite = fragment(
  `
  let base=previousPixel(in.uv);
  let glow=textureSampleLevel(source,heightSampler,in.uv,0.0).rgb*0.5+
           textureSampleLevel(guide,heightSampler,in.uv,0.0).rgb*0.3+
           textureSampleLevel(state,heightSampler,in.uv,0.0).rgb*0.2;
  let c=clamp(light(base.rgb)+glow*arg(5),vec3f(0),vec3f(1));
  let rgb=select(c*12.92,1.055*pow(c,vec3f(1.0/2.4))-0.055,c>=vec3f(0.0031308));
  return vec4f(rgb,base.a);`,
  linear,
);
const gaussianTexture = textureShader(unpremultiply, {
  smooth: false,
  field: { format: "rgba16float", source: premultiply, blur },
});
const bloomTexture = textureShader(composite, {
  smooth: false,
  field: { format: "rgba16float", source: extract, blur, scales: 3 },
});

export function blurTexture(
  width: number,
  height: number,
  sigma: number,
  bloom?: { threshold: number; strength: number },
): Pass {
  const { center, pairs } = gaussianPairs(sigma, Math.ceil(3 * sigma));
  const effect = bloom ? bloomTexture : gaussianTexture;
  return {
    args: [
      1 / width,
      1 / height,
      center,
      pairs.length,
      (bloom?.threshold ?? 0) / 255,
      bloom?.strength ?? 0,
      ...pairs.flat(),
    ],
    body: "",
    render: effect(width, height, false),
  };
}
