import { RANGE, COLOR, BOOL } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";

export default shaderFilter({
  name: "Chroma key",
  description: "Key out a screen color with feathered alpha and spill suppression",
  optionTypes: {
    keyColor: { type: COLOR, default: [0, 255, 0, 255], desc: "Screen color to remove" },
    tolerance: {
      type: RANGE,
      range: [0, 1],
      step: 0.005,
      default: 0.15,
      desc: "Distance from the key in chroma",
    },
    feather: {
      type: RANGE,
      range: [0, 0.5],
      step: 0.005,
      default: 0.08,
      desc: "Soften the matte edge",
    },
    spill: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      desc: "Reduce the screen tint at the edge",
    },
    invert: { type: BOOL, default: false, desc: "Keep the keyed area instead" },
  },
  shader: `vec2 chroma(vec3 c){return (c.rb-lum(c))*vec2(0.635,0.539);}
 vec3 shade(vec2 p){
   vec4 pixel=raw(p);
   float d=distance(chroma(pixel.rgb),chroma(u_keyColor));
   float keep=smoothstep(u_tolerance,u_tolerance+max(0.0001,u_feather),d);
   seen=pixel.a*(u_invert>0.5?1.0-keep:keep);
   vec3 axis=u_keyColor-lum(u_keyColor);
   float tint=max(0.0,dot(pixel.rgb-lum(pixel.rgb),axis))/max(0.0001,dot(axis,axis));
   return pixel.rgb-axis*tint*u_spill*(1.0-keep)*(1.0-u_invert);
 }`,
});
