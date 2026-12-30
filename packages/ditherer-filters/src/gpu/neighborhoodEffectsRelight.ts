import type { FilterOptionValues } from "../filters/types";
import { SURFACE } from "../utils/shape";
import type { Pass } from "./device";

import { textureShader } from "./texturePass";

const lighting = `
fn hasDepth()->bool{return arg(19)>0.5;}
fn hash(p:vec2f)->f32{
  var q=fract(p.xyx*0.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
fn lamp(p:vec2f,n:vec3f,here:f32,base:vec3f,at:vec2f,color:vec3f,power:f32)->vec3f{
  let res=vec2f(textureDimensions(source));
  let unit=min(res.x,res.y);
  let depth=arg(15);
  let shadows=arg(17);
  let material=arg(18);
  let to=vec3f((at*res-p)/unit,arg(2)+0.35*depth*(0.5-here));
  let far=length(to);
  let l=to/far;
  let lit=max(dot(n,l),0.0);
  var shade=1.0;
  if(shadows>0.0 && lit>0.0){
    let reachPx=min(length(to.xy)*unit,unit*0.45);
    let dir=normalize(to.xy+1e-5);
    let rise=to.z/max(length(to.xy),0.02);
    let jitter=hash(p);
    for(var i=0;i<24;i++){
      let t=(f32(i)+jitter)/24.0;
      let walked=reachPx*t*t+1.5;
      let over=(nearAt(p+dir*walked)-here)*0.35*depth-rise*walked/unit;
      shade=min(shade,1.0-smoothstep(0.004,0.035,over));
    }
  }
  let fade=1.0/(1.0+pow(far/arg(7),2.0)*1.6);
  let h=normalize(l+vec3f(0.0,0.0,1.0));
  let shine=max(dot(n,h),0.0);
  var gloss=0.0;
  if(material>2.5){gloss=pow(shine,26.0)*1.7;}
  else if(material>1.5){gloss=pow(shine,110.0)*1.5;}
  else if(material>0.5){gloss=pow(shine,18.0)*0.28;}
  let tint=select(vec3f(1),base*1.6,material>2.5);
  let body=select(1.0,0.6,material>2.5);
  let got=base*lit*body+tint*gloss*step(0.0001,lit);
  return color*color*power*fade*got*mix(1.0,shade,shadows);
}
@fragment fn effect(in:Quad)->@location(0) vec4f{
  let res=vec2f(textureDimensions(source));
  let p=vec2f(in.uv.x,1.0-in.uv.y)*res;
  let c=src(p);
  let base=c*c;
  let here=nearAt(p);
  let unit=min(res.x,res.y);
  let wide=normalAt(p,max(4.0,unit/22.0),0.75*arg(15),unit);
  let narrow=normalAt(p,max(2.0,unit/90.0),0.3*arg(15),unit);
  var n=normalize(vec3f(wide.xy/wide.z*0.75+narrow.xy/narrow.z*0.4,1.0));
  let dx=vec2f(1,0);
  let fine=vec2f(lum(src(p+dx))-lum(src(p-dx)),lum(src(p+dx.yx))-lum(src(p-dx.yx)));
  n=normalize(n+vec3f(-fine*arg(16)*1.6,0.0));
  var sum=base*arg(14)*(0.75+0.25*n.z);
  var lamps=lamp(p,n,here,base,vec2f(arg(0),arg(1)),triple(3),arg(6)*1.5);
  if(arg(8)>0.5){lamps+=lamp(p,n,here,base,vec2f(arg(9),arg(10)),triple(11),arg(20)*1.5);}
  sum+=lamps;
  let strong=min(1.0,8.0*max(lamps.r,max(lamps.g,lamps.b)));
  sum=mix(sum,1.0-exp(-sum),strong*smoothstep(0.5,1.2,max(sum.r,max(sum.g,sum.b))));
  return vec4f(sqrt(max(sum,vec3f(0))),1);
}`;

const render = textureShader(lighting);

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(Math.fround(value));
const isColor = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(isNumber);

export function relight(o: FilterOptionValues, width: number, height: number): Pass[] | null {
  const shape = o.surface === SURFACE.SHAPE;
  const material = ["MATTE", "SATIN", "WET", "METAL"].indexOf(String(o.material));
  if (
    (!shape && o.surface !== SURFACE.BRIGHTNESS) ||
    material < 0 ||
    typeof o.second !== "boolean" ||
    !isColor(o.lightColor) ||
    !isColor(o.secondColor)
  )
    return null;
  // A shadow ray can land exactly between two texels. Only guessed shape
  // interpolates the height there. A nearest brightness tap can jump.
  if (!shape && o.shadows !== 0 && o.depth !== 0) return null;
  const args = [
    o.lightX,
    o.lightY,
    o.lightHeight,
    ...o.lightColor.slice(0, 3).map((v) => v / 255),
    o.brightness,
    o.reach,
    +o.second,
    o.secondX,
    o.secondY,
    ...o.secondColor.slice(0, 3).map((v) => v / 255),
    o.ambient,
    o.depth,
    o.detail,
    o.shadows,
    material,
    +shape,
    o.secondBrightness,
  ];
  if (!args.every(isNumber) || args[7] <= 0) return null;
  return [{ args, body: "", render: render(width, height, shape) }];
}
