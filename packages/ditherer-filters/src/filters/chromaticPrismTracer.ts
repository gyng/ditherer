import { PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter } from "./types";
import { nearest } from "../palettes/index";
import { fragmentFilter } from "../utils/fragmentFilter";

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;out vec4 fragColor;uniform sampler2D u_source;uniform vec2 u_res;uniform vec2 u_center;
uniform float u_size;uniform float u_angle;uniform float u_ior;uniform float u_dispersion;uniform float u_reflections;uniform float u_blend;
vec2 rotate2(vec2 p,float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c)*p;}
float triangleSdf(vec2 p){const float k=1.7320508;p.x=abs(p.x)-1.0;p.y=p.y+0.5773503;if(p.x+k*p.y>0.0)p=vec2(p.x-k*p.y,-k*p.x-p.y)/2.0;p.x-=clamp(p.x,-2.0,0.0);return -length(p)*sign(p.y);}
/** The share of light that stays inside, for a ray that meets a face with this cosine. */
float fresnel(float c,float ior){float s=ior*ior*(1.0-c*c);if(s>=1.0)return 1.0;float t=sqrt(1.0-s);
  float across=(ior*c-t)/(ior*c+t);float along=(c-ior*t)/(c+ior*t);return 0.5*(across*across+along*along);}
/** Follows a ray of one color. At each face a part leaves for the picture and the rest is reflected. */
float traceChannel(vec2 p,float index,vec3 channel){float ior=max(index,1.0001);
  // Snell's law at the base, for a ray that comes in at 40 degrees. Red is bent least.
  vec2 direction=refract(vec2(0.6402,-0.7682),vec2(0.0,1.0),1.0/ior);
  float a=radians(u_angle),light=1.0,sum=0.0;vec2 aspect=vec2(u_res.x/max(u_res.y,1.0),1.0);
  for(int i=0;i<=4;i++){float way=1e6;vec2 face=vec2(0.0,-1.0);
    for(int k=0;k<3;k++){vec2 normal=vec2(0.0,-1.0);if(k==1)normal=vec2(-0.8660254,0.5);if(k==2)normal=vec2(0.8660254,0.5);
      float toward=dot(direction,normal);if(toward>0.00001){float d=max(0.5773503-dot(p,normal),0.0)/toward;if(d<way){way=d;face=normal;}}}
    p+=direction*way;float kept=fresnel(dot(direction,face),ior);if(float(i)>=u_reflections)kept=0.0;
    sum+=light*(1.0-kept)*dot(texture(u_source,clamp(u_center+rotate2(p,a)*u_size/aspect,0.0,1.0)).rgb,channel);
    light*=kept;if(light<0.002)break;direction=reflect(direction,face);}
  return sum;}
void main(){float a=radians(u_angle);vec2 aspect=vec2(u_res.x/max(u_res.y,1.0),1.0);vec2 local=rotate2((v_uv-u_center)*aspect/u_size,-a);
  float sdf=triangleSdf(local);vec4 src=texture(u_source,v_uv);if(sdf>0.0){fragColor=src;return;}
  vec3 spectrum=vec3(traceChannel(local,u_ior-u_dispersion*0.08,vec3(1.0,0.0,0.0)),
    traceChannel(local,u_ior,vec3(0.0,1.0,0.0)),traceChannel(local,u_ior+u_dispersion*0.08,vec3(0.0,0.0,1.0)));
  float edge=exp(-abs(sdf)*18.0);vec3 rgb=mix(src.rgb,spectrum,u_blend)+edge*vec3(0.35,0.5,0.8);fragColor=vec4(clamp(rgb,0.0,1.0),src.a);}`;
export const optionTypes = {
  centerX: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.5,
    desc: "Horizontal prism position",
  },
  centerY: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.5,
    desc: "Vertical prism position",
  },
  size: {
    type: RANGE,
    range: [0.1, 0.9],
    step: 0.01,
    default: 0.48,
    desc: "Triangular prism size",
  },
  angle: { type: RANGE, range: [-180, 180], step: 1, default: 0, desc: "Prism rotation" },
  ior: {
    type: RANGE,
    range: [1.01, 2.5],
    step: 0.01,
    default: 1.52,
    desc: "Base glass index of refraction",
  },
  dispersion: {
    type: RANGE,
    range: [0, 3],
    step: 0.05,
    default: 1.1,
    desc: "Wavelength-dependent ray separation",
  },
  reflections: {
    type: RANGE,
    range: [0, 4],
    step: 1,
    default: 1,
    desc: "How often light can be reflected inside before all of it leaves",
  },
  blend: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.9,
    desc: "Strength of the traced spectral image",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};
export const defaults = {
  centerX: optionTypes.centerX.default,
  centerY: optionTypes.centerY.default,
  size: optionTypes.size.default,
  angle: optionTypes.angle.default,
  ior: optionTypes.ior.default,
  dispersion: optionTypes.dispersion.default,
  reflections: optionTypes.reflections.default,
  blend: optionTypes.blend.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};
const chromaticPrismTracer = fragmentFilter({
  name: "Chromatic Prism Tracer",
  key: "chromaticPrismTracer",
  source: FS,
  defaults,
  smooth: true,
  uniforms: (options) => ({
    u_center: [options.centerX, 1 - options.centerY],
    u_size: options.size,
    u_angle: options.angle,
    u_ior: options.ior,
    u_dispersion: options.dispersion,
    u_reflections: options.reflections,
    u_blend: options.blend,
  }),
  details: (options) => `ior=${options.ior}`,
});

export default defineFilter({
  name: "Chromatic Prism Tracer",
  func: chromaticPrismTracer,
  optionTypes,
  options: defaults,
  defaults,
  description: "Trace separate red, green, and blue rays through a virtual triangular prism",
  requiresGL: true,
});
