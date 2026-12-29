import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

// All three plates share the same grid of source samples. Include the cells
// outside the picture that can reach its left or top edge after registration.
export function colorHalftone(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const pitch = Number(o.dotSize);
  // Odd pitches put the center tap on a device-dependent nearest-texel tie.
  if (!Number.isInteger(pitch) || pitch < 3 || pitch > 16 || pitch % 2) return null;
  const offsets = [o.offsetR, o.offsetG, o.offsetB].map(Number);
  if (!offsets.every((v) => v >= 0 && v <= 10)) return null;
  const left = Math.ceil(Math.max(offsets[0], offsets[1]) / pitch);
  const top = Math.ceil(offsets[2] / pitch);
  const columns = Math.ceil(w / pitch) + left;
  const count = columns * (Math.ceil(h / pitch) + top);
  const scratch = count * 12;
  const grid = [pitch, columns, left, top];
  return [
    {
      args: [...grid, Math.round(pitch / 3)],
      scratch,
      count,
      prepare: true,
      body: `
    let columns=u32(arg(1));
    let cell=vec2i(vec2u(i%columns,i/columns))-vec2i(i32(arg(2)),i32(arg(3)));
    let center=cell*i32(arg(0))+i32(arg(0)*0.5);
    var sum=vec3f(0);
    for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
      sum+=sampleAt(center+vec2i(x,y)*i32(arg(4))).rgb;
    }}
    let values=bitcast<vec3u>(sum/9.0);
    tmp[3u*i]=values.x;
    tmp[3u*i+1u]=values.y;
    tmp[3u*i+2u]=values.z;`,
    },
    {
      args: [...grid, ...offsets],
      scratch,
      native: true,
      extra: `
fn plate(point:vec2f, channel:u32)->f32{
  let pitch=arg(0);
  let cell=floor(point/pitch);
  let slot=vec2u(cell+vec2f(arg(2),arg(3)));
  let value=bitcast<f32>(tmp[3u*(slot.y*u32(arg(1))+slot.x)+channel]);
  if(value<=0.0||value>=1.0){return clamp(value,0.0,1.0);}
  let local=point-cell*pitch;
  let hole=value>0.78539816339;
  let radius=pitch*sqrt(select(value,1.0-value,hole)/3.14159265359);
  let delta=select(abs(local-pitch*0.5),min(local,pitch-local),hole);
  let distance=length(delta);
  var slope=1.0;
  if(distance>0.0){slope=(delta.x+delta.y)/distance;}
  let edge=smoothstep(radius-slope,radius+slope,distance);
  return select(1.0-edge,edge,hole);
}`,
      body: `
    let q=vec2f(p);
    c=vec3f(plate(q-vec2f(arg(4),0),0u),
            plate(q-vec2f(arg(5),0),1u),
            plate(q-vec2f(0,arg(6)),2u));`,
    },
  ];
}
