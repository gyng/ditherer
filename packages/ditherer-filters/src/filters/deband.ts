import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";
const filter = shaderFilter({
  name: "Deband",
  description: "Smooth steps in gradients and add fine grain without blurring edges",
  optionTypes: {
    radius: {
      type: RANGE,
      range: [1, 32],
      step: 1,
      default: 8,
      desc: "Distance to sample in pixels",
    },
    threshold: {
      type: RANGE,
      range: [1, 48],
      step: 1,
      default: 7,
      desc: "Largest channel difference to smooth",
    },
    grain: {
      type: RANGE,
      range: [0, 4],
      step: 0.1,
      default: 0.8,
      desc: "Fine, stationary noise in RGB levels",
    },
  },
  shader: `
vec3 shade(vec2 p){
 vec4 center=raw(p);
 vec3 sum=center.rgb*center.a;
 float total=center.a;
 for(int i=0;i<16;i++){
 float a=float(i)*2.399963;
 vec4 s=raw(p+round(vec2(cos(a),sin(a))*sqrt((float(i)+0.5)/16.0)*u_radius));
 vec3 delta=abs(s.rgb-center.rgb);
 float d=max(max(delta.x,delta.y),delta.z)*255.0;
 // The largest difference still counts by half. Above it nothing does.
 float w=s.a*(1.0-0.5*smoothstep(0.5*u_threshold,u_threshold,d))*step(d,u_threshold+0.01);
 sum+=s.rgb*w;
 total+=w;
 }
 return sum/max(total,0.00001)+(hash(p)-hash(p+37.0))*u_grain/255.0;
}`,
});
export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
