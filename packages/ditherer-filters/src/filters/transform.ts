import { RANGE, ENUM } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";

export default shaderFilter({
  name: "Transform",
  description: "Pan, zoom, scale and rotate inside the frame",
  smooth: true,
  optionTypes: {
    zoom: {
      type: RANGE,
      range: [0.05, 8],
      step: 0.01,
      default: 1.1,
      desc: "Scale both axes around the center",
    },
    panX: {
      type: RANGE,
      range: [-2, 2],
      step: 0.01,
      default: 0,
      desc: "Horizontal shift in picture widths",
    },
    panY: {
      type: RANGE,
      range: [-2, 2],
      step: 0.01,
      default: 0,
      desc: "Vertical shift in picture heights",
    },
    scaleX: { type: RANGE, range: [0.05, 4], step: 0.01, default: 1, desc: "Width multiplier" },
    scaleY: { type: RANGE, range: [0.05, 4], step: 0.01, default: 1, desc: "Height multiplier" },
    angle: {
      type: RANGE,
      range: [-180, 180],
      step: 0.5,
      default: 0,
      desc: "Clockwise turn in degrees",
    },
    edges: {
      type: ENUM,
      options: ["Mirror", "Repeat", "Stretch", "Empty"].map((value) => ({ name: value, value })),
      default: "Mirror",
      desc: "How to fill the space outside the picture",
    },
  },
  shader: `vec3 shade(vec2 p) {
   vec2 q=turn(-radians(u_angle))*(p-u_res*(0.5+vec2(u_panX,u_panY)));
   vec2 uv=q/(u_res*max(vec2(0.001),u_zoom*vec2(u_scaleX,u_scaleY)))+0.5;
   if(u_edges<0.5) uv=1.0-abs(mod(uv,2.0)-1.0);
   else if(u_edges<1.5) uv=fract(uv);
   else if(u_edges>2.5 && any(notEqual(clamp(uv,0.0,1.0),uv))){seen=0.0;return vec3(0.0);}
   vec4 sampleColor=raw(uv*u_res);
   seen=sampleColor.a;
   return sampleColor.rgb;
 }`,
});
