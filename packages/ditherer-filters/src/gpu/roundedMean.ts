// Match Uint8ClampedArray ties and normalized RGBA8 texture decoding.
// Multiplying only one operand by 1/255 can flip a motion threshold.
export const roundedMean = `
fn roundedMean(value:vec3f)->vec3f{
 let low=floor(value);
 let up=(fract(value)>vec3f(0.5))|((fract(value)==vec3f(0.5))&((vec3u(low)&vec3u(1u))==vec3u(1u)));
 let bytes=vec3u(low)+select(vec3u(0),vec3u(1),up);
 return unpack4x8unorm(bytes.r|(bytes.g<<8u)|(bytes.b<<16u)).rgb;
}`;
