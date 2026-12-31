import { RANGE, COLOR } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";

export default shaderFilter({
  name: "Strobe",
  description: "Flash a color on the show clock. Can trigger photosensitive reactions.",
  animated: true,
  clock: true,
  optionTypes: {
    period: {
      type: RANGE,
      range: [0.5, 16],
      step: 0.5,
      default: 2,
      desc: "Beats per pulse. Fast pulses skip cycles to fit the flash limit.",
    },
    width: {
      type: RANGE,
      range: [0.05, 0.9],
      step: 0.01,
      default: 0.15,
      desc: "Part of a cycle lit",
    },
    amount: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.45,
      desc: "Flash strength. Avoid flashing for sensitive audiences.",
    },
    light: {
      type: COLOR,
      label: "Flash color",
      default: [255, 255, 255, 255],
      desc: "Flash color",
    },
  },
  shader: `vec3 shade(vec2 p){
   float phase=fract(u_beats/max(0.5,u_period));
   return mix(src(p),u_light,phase<u_width?u_amount:0.0);
 }`,
});
