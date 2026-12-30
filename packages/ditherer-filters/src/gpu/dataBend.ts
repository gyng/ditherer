import type { FilterOptionValues } from "../filters/types";
import { bendSettings } from "../filters/dataBend";
import type { Pass } from "./device";

// The offset is measured in bytes including alpha. Read the packed
// source directly, including when a delayed sample crosses a scanline.
const bend = `
fn byteAt(i:u32)->f32{return f32((src[i>>2u]>>((i&3u)*8u))&255u);}
fn whole(value:f32)->f32{return floor(value+0.5002);}
fn bend(i:u32)->f32{
  let mode=u32(arg(0));
  let offset=u32(arg(1));
  var decay=arg(2);
  if(mode==0u){
    if(i<offset){return byteAt(i);}
    return whole(byteAt(i)+(byteAt(i-offset)-128.0)*decay);
  }
  if(mode==1u){
    var value=byteAt(i);
    for(var echo=1u;echo<=5u;echo++){
      decay*=0.6;
      if(i<offset*echo){break;}
      value+=(byteAt(i-offset*echo)-128.0)*decay;
    }
    return whole(value);
  }
  if(mode==2u){
    return whole(byteAt(i-i%offset)/arg(3))*arg(3);
  }
  let place=i%(offset*2u);
  if(place>=offset){return byteAt(i);}
  let size=dims();
  let last=min(i-place+offset,u32(size.x*size.y)*4u)-1u;
  return byteAt(last-place);
}
`;
export function dataBend(options: FilterOptionValues): Pass[] {
  const { mode, intensity, bytes, step } = bendSettings(options);
  return [
    {
      native: true,
      args: [mode, bytes, intensity, step],
      extra: bend,
      body: "let at=4u*i;c=vec3f(bend(at),bend(at+1u),bend(at+2u))/255.0;",
    },
  ];
}
