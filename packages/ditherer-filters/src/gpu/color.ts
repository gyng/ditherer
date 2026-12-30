import { pack } from "../utils/colorPass";
import { LEVEL_BYTE_WGSL } from "../palettes/nearest";
import type { ColorOperation } from "../filters/types";
import type { Pass } from "./device";

// Same operation layout as the WebGL renderer. Curves point into a trailing LUT.
export function colorPass(ops: ColorOperation[], precise: boolean): Pass {
  // Standalone Grayscale writes a native RGBA8 fragment. Other color
  // passes explicitly round before storage, including at half levels.
  const native = ops.length === 1 && ops[0].kind === "gray";
  const args = [ops.length, +(precise || native)],
    tables: number[] = [];
  for (const op of ops) {
    pack(op, args);
    if (op.kind === "curve") {
      args[args.length - 7] = 2 + ops.length * 8 + tables.length;
      for (const byte of op.lut) tables.push(byte / 255);
    }
  }
  return {
    native,
    extra: LEVEL_BYTE_WGSL,
    args: args.concat(tables),
    body: `
 for(var k=0u;k<u32(arg(0));k++){
  let j=2u+8u*k;let t=u32(arg(j+7u));let a=triple(j);let b=arg(j+3u);let f=triple(j+4u);
  switch t{
    case 0u:{
      var n=working(c)*a.z+a.x/255.0-0.5;
      if(a.y<0.0){n=0.5+n/(1.0-0.5*a.y);}
      else{
        n=clamp(n,vec3f(-0.5),vec3f(0.5));
        n=n+a.y*(n-1.0)*n*(n-0.5)+0.5;
      }
      c=shown(pow(max(n,vec3f(0)),vec3f(1.0/max(abs(b),0.0001))));
    }
    case 1u:{c=mix(c,1.0-c,f);}
    case 2u:{
      if(params[2]>0.0){
        let l=light(c);
        let gray=fma(l.b,0.0722,fma(l.r,0.2126,l.g*0.7152));
        c=screen(vec3f(gray));
      }else{c=vec3f((c.x+c.y+c.z)/3.0);}
    }
    case 3u:{
      let v=c*255.0;
      let sep=min(vec3f(255),vec3f(
        0.393*v.r+0.769*v.g+0.189*v.b,
        0.349*v.r+0.686*v.g+0.168*v.b,
        0.272*v.r+0.534*v.g+0.131*v.b));
      let mixed=v+(sep-v)*a.x;
      c=select(floor(mixed+0.5),mixed,arg(1)>0.0)/255.0;
    }
    case 4u:{c=levelByte(floor(c*a.x+0.5),a.x);}
    case 5u:{
      let v=clamp((working(c)-a.x)/max(0.000001,a.y-a.x),vec3f(0),vec3f(1));
      c=shown(clamp(a.z+pow(v,vec3f(f.x))*(b-a.z),vec3f(0),vec3f(1)));
    }
    default:{
      let offset=u32(a.y);
      if(a.x==4.0){
        let l=lum(c);let m=arg(offset+4u*u32(floor(l*255.0+0.5)));
        c=mix(vec3f(m),clamp(c*(m/max(l,0.000001)),vec3f(0),vec3f(1)),clamp(l*50.0,0.0,1.0));
      }else{
        for(var channel=0u;channel<3u;channel++){
          if(a.x==0.0||a.x>4.0||u32(a.x)==channel+1u){
            c[channel]=arg(offset+4u*u32(floor(c[channel]*255.0+0.5))+select(0u,channel,a.x>4.0));
          }
        }
      }
    }
  }
  c=clamp(c,vec3f(0),vec3f(1));
  if(arg(1)==0.0){c=rounded(c);}
 }`,
  };
}
