import type { Pass } from "./device";
import type { FilterOptionValues } from "../filters/types";
import { PAPER_TEXTURE, PAPER_BLEND } from "../filters/paperTextureGL";
import { substratePatternFrequency } from "../filters/substrateCopyQualityContracts";

const paperNoise = `
 fn hash21(q:vec2f)->f32{
   return fract(sin(dot(q,vec2f(12.9898,78.233)))*43758.5453);
 }
 fn valueNoise(point:vec2f)->f32{
   let q=floor(point);
   let f=fract(point);
   let v=f*f*(3.0-2.0*f);
   let a=mix(hash21(q),hash21(q+vec2f(1,0)),v.x);
   let b=mix(hash21(q+vec2f(0,1)),hash21(q+1.0),v.x);
   return mix(a,b,v.y);
 }
 fn fbm(at:vec2f)->f32{
   var q=at;
   var weight=0.5;
   var v=0.0;
   for(var j=0;j<5;j++){
     v+=weight*valueNoise(q);
     weight*=0.5;
     q*=2.0;
   }
   return v;
 }
`;

export function paperTexture(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const kind = PAPER_TEXTURE[o.type as keyof typeof PAPER_TEXTURE];
  const blend = PAPER_BLEND[o.blendMode as keyof typeof PAPER_BLEND];
  if (typeof kind !== "number" || typeof blend !== "number") return null;
  // Canvas and linen rely on fragment derivatives at weave crossings.
  // A one-ulp change at a crossing can swap which thread sits on top.
  if (kind === PAPER_TEXTURE.CANVAS || kind === PAPER_TEXTURE.LINEN) return null;
  const repeats = kind === PAPER_TEXTURE.CARDBOARD ? 10 : 12;
  const scale = substratePatternFrequency(Number(o.scale), Math.min(w, h), repeats) / repeats;
  return [
    {
      args: [kind, blend, scale, Number(o.contrast), Number(o.strength)],
      extra: paperNoise,
      body: `
 let pixel=vec2f(pos.x,res.y-pos.y);
 let scale=arg(2);
 let aspect=vec2f(res.x/res.y,1);
 let q=(pixel/res)*scale*aspect;
 var tex=0.5;
 switch i32(arg(0)){
   case 0:{
     let formation=fbm(q*1.7)-0.5;
     let along=valueNoise(vec2f((q.x+q.y*0.28)*9.0,(q.y-q.x*0.12)*1.5))-0.5;
     let across=valueNoise(vec2f((q.x-q.y*0.22)*2.1+17.0,(q.y+q.x*0.18)*8.0))-0.5;
     let fine=valueNoise(q*12.0+vec2f(31,7))-0.5;
     tex=0.5+formation*0.1+along*0.075+across*0.05+fine*0.035;
   }
   case 3:{
     let formation=fbm(q*vec2f(0.85,1.7))-0.5;
     let fiber=valueNoise(q*vec2f(1.15,10))-0.5;
     let clumps=valueNoise(vec2f(q.x*2.0+19.0,q.y*4.5))-0.5;
     tex=0.5+formation*0.16+fiber*0.1+clumps*0.07;
   }
   default:{
     let clouds=(fbm(q*1.35)-0.5)*0.24;
     let blotch=smoothstep(0.68,0.9,fbm(q*0.75))*(-0.13);
     let fiber=(valueNoise(vec2f((q.x+q.y*0.24)*8.0,(q.y-q.x*0.18)*1.8))-0.5)*0.055;
     tex=0.5+clouds+blotch+fiber;
   }
 }
 tex=clamp(mix(0.5,(tex-0.5)*arg(3)+0.5,arg(4)),0.0,1.0);
 if(arg(1)==2.0){c=(1.0-2.0*tex)*c*c+2.0*tex*c;}
 else if(arg(1)==1.0&&tex>=0.5){c=1.0-2.0*(1.0-c)*(1.0-tex);}
 else{c*=2.0*tex;}`,
    },
  ];
}
