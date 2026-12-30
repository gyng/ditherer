import { screenPlates } from "../filters/screenPrint";
import { NEWS_INK } from "../filters/newspaperGL";
import { screenAxis } from "../utils/screenAxis";
import { cmykScreens } from "../filters/cmykHalftone";
import { rgb as rgbBytes } from "./fixedMaterials";
import { rgb, type DisplayEffect } from "./displayEffectsPrint";

// The fragment path sizes its antialiasing band with fwidth. Evaluate the
// same 2×2 quad, including helper samples along odd-size picture edges.
const popArt: DisplayEffect = (o) => [
  {
    args: [
      Number(o.dotSize),
      Number(o.levels),
      Number(o.saturationBoost),
      Number(o.screenAngle),
      ...rgbBytes(o.paperColor),
    ],
    native: true,
    extra: `
 fn spot(q:vec2f, hole:bool, axis:vec2f,pitch:f32)->f32{
  let pixel=q+vec2f(0,.5)-vec2f(dims())*.5;
  let turn=mat2x2f(axis.x,-axis.y,axis.y,axis.x)*pixel;
  let at=turn+0.5*pitch;
  let cell=at-pitch*floor(at/pitch);
  return length(select(cell-0.5*pitch,min(cell,pitch-cell),hole));
 }`,
    body: `
 let source=c*255.0;
 let gray=0.2126*source.r+0.7152*source.g+0.0722*source.b;
 let sat=floor(clamp(gray+(source-gray)*arg(2),vec3f(0),vec3f(255))+0.5);
 let step=255.0/(arg(1)-1.0);
 let post=floor(floor(sat/step+0.5)*step+0.5);
 let dark=clamp(1.0-(0.2126*post.r+0.7152*post.g+0.0722*post.b)/255.0,0.0,1.0);
 let hole=dark>0.7853981633974483;
 let pitch=max(1.0,arg(0));
 let angle=radians(arg(3));
 let axis=vec2f(cos(angle),sin(angle));
 let radius=pitch*sqrt(select(dark,1.0-dark,hole)/3.141592653589793);
 let q=vec2f(p);
 let d=spot(q,hole,axis,pitch);
 let right=vec2f(f32(p.x^1),q.y);
 let above=vec2f(q.x,f32(size.y-1-((size.y-1-p.y)^1)));
 let aa=max(0.5,abs(spot(right,hole,axis,pitch)-d)+abs(spot(above,hole,axis,pitch)-d));
 let outside=select(1.0,smoothstep(radius-aa,radius+aa,d),radius>0.0);
 c=mix(clamp(triple(4),vec3f(0),vec3f(255)),post,select(1.0-outside,outside,hole))/255.0;`,
  },
];

const paperNoise = `
fn grain(p:vec2f)->f32{
 var v=fract(p.xyx*0.1031);
 v+=vec3f(dot(v,v.yzx+33.33));
 return fract((v.x+v.y)*v.z);
}
fn noise(point:vec2f)->f32{
 let corner=floor(point);
 let part=fract(point);
 let t=part*part*(3.0-2.0*part);
 return mix(mix(grain(corner),grain(corner+vec2f(1,0)),t.x),
            mix(grain(corner+vec2f(0,1)),grain(corner+1.0),t.x),t.y);
}`;
const inkBleed: DisplayEffect = (o) => [
  {
    args: [
      Math.max(0, Math.min(12, Math.round(Number(o.spread)))),
      Number(o.absorbency),
      ...rgb(o.paperTint),
      ...rgb(o.inkColor),
      Number(o.grain),
      Number(o.fiberAngle),
      Number(o.anisotropy),
      Number(o.feather),
    ],
    extra:
      paperNoise +
      `
 fn ink(q:vec2f)->f32{
  let pixel=vec2i(floor(q+0.5));
  return 1.0-lum(sampleAt(vec2i(pixel.x,dims().y-1-pixel.y)).rgb);
 }
 fn coverageAt(q:vec2f,d:vec2f)->f32{
  return max(ink(q+d),ink(q-d));
 }`,
    native: true,
    body: `
 let pixel=vec2f(vec2i(p.x,size.y-1-p.y));
 var cover=1.0-lum(c);
 let angle=radians(arg(9))+(noise(pixel/22.0)-0.5)*1.15*arg(10);
 let along=vec2f(cos(angle),sin(angle));
 let across=vec2f(-along.y,along.x);
 let reach=mix(0.8,1.35,arg(10));
 let bleed=mix(0.8,0.42,arg(10));
 for(var j=1;j<=12;j++){
   let s=f32(j);
   if(s>arg(0)){break;}
   let falloff=max(0.0,1.0-s/(arg(0)+1.0));
   let gain=arg(1)*falloff*mix(0.62,1.18,noise(pixel*0.11+s*5.7));
   cover=max(cover,coverageAt(pixel,along*s*reach)*gain);
   cover=max(cover,coverageAt(pixel,across*s*bleed)*gain*0.82);
   let branch=normalize(along+across*(noise(pixel/9.0+s)-0.5));
   cover=max(cover,coverageAt(pixel,branch*s)*gain*0.72);
 }
 cover=clamp(mix(smoothstep(0.03,0.94,cover),cover,arg(11)),0.0,1.0);
 let fiber=sin(abs(dot(pixel-res*0.5,across))*0.19+noise(pixel/31.0)*6.28318);
 let paper=clamp(triple(2)*(1.0+(fiber*0.0225+(grain(pixel)-0.5)*0.035)*arg(8)),vec3f(0),vec3f(1));
 let deposited=clamp(triple(5)*mix(0.88,1.08,noise(pixel*0.23+19.0)),vec3f(0),vec3f(1));
 c=mix(paper,deposited,cover);`,
  },
];

const screenSampling = `
fn nearestPaper(sample:vec2f)->vec3f{
 // Match a GL nearest texel in bottom-up coordinates, including half ties.
 return sampleAt(vec2i(vec2f(floor(sample.x+0.5),ceil(sample.y-0.5)))).rgb;
}
fn turnPlate(point:vec2f,axis:vec3f,units:f32)->vec2f{
   let q=vec2i(round(point*units));let a=vec2i(axis.xy);
   return vec2f(vec2i(q.x*a.x+q.y*a.y,q.y*a.x-q.x*a.y))/(units*axis.z);
 }`;

const cmyk: DisplayEffect = (o, w, h) => {
  const screens = cmykScreens(o);
  const { dotSize, angleC, angleM, angleY, angleK, paperColor } = screens;
  return [
    {
      args: [
        dotSize,
        ...[angleC, angleM, angleY, angleK].flatMap((a) => screenAxis(a, w, h)),
        ...rgb(paperColor),
        screens.shape,
        screens.mode,
        screens.gain,
        screens.black,
        ...screens.slips,
        ...screens.solids,
        ...screens.key,
        ...screens.curve,
      ],
      native: true,
      extra:
        screenSampling +
        `
 fn plate(ink:vec3f,channel:u32)->f32{
   if(arg(17)==2.0){return select(0.0,1.0-lum(ink),channel==3u);}
   let k=(1.0-max(ink.r,max(ink.g,ink.b)))*arg(19);
   if(channel==3u){return k;}
   if(k>=0.99999){return 0.0;}
   return clamp((1.0-ink[channel]-k)/(1.0-k),0.0,1.0);
 }
 fn rank(q:vec2f,pitch:f32)->f32{
   let local=q-floor(q/pitch)*pitch;
   let r=length(local/pitch-0.5);
   let area=3.14159265359*r*r;
   if(r<=0.5){return area;}
   let segment=r*r*acos(clamp(0.5/r,0.0,1.0))-0.5*sqrt(max(0.0,r*r-0.25));
   return clamp(area-4.0*segment,0.0,1.0);
 }
 fn spot(q:vec2f,pitch:f32)->f32{
   let d=q/pitch-floor(q/pitch)-0.5;
   let turn=6.28318530718*d;
   if(arg(16)==1.0){return 0.5-0.25*cos(turn.x)-0.25*cos(turn.y);}
   if(arg(16)==2.0){return 0.5-0.27*cos(turn.x)-0.23*cos(turn.y);}
   if(arg(16)==3.0){return abs(d.x)+abs(d.y);}
   return 2.0*abs(d.y);
 }
 fn solid(i:u32)->vec3f{return triple(28u+3u*i);}
 fn coverage(at_:vec2f,channel:u32)->f32{
   let q=at_-vec2f(arg(20u+2u*channel),arg(21u+2u*channel));
   let pitch=arg(0);
   let axis=triple(1u+channel*3u);
   let cell=(floor(turnPlate(q,axis,8.0)/pitch)+0.5)*pitch;
   let center=turnPlate(cell,axis*vec3f(1,-1,1),8.0)+vec2f(dims())*0.5;
   var total=0.0;
   for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
     let at=center+vec2f(f32(x),f32(y))*pitch/3.0;
     total+=plate(nearestPaper(at),channel);
   }}
   var value=total/9.0;
   value+=4.0*arg(18)*value*(1.0-value);
   if(value<=0.0||value>=1.0){return clamp(value,0.0,1.0);}
   let round_=arg(16)==0.0;
   let place=value*64.0;
   let low=min(63u,u32(place));
   let cut=select(mix(arg(55u+low),arg(56u+low),place-f32(low)),value,round_);
   var dotCount=0.0;
   for(var y=0;y<4;y++){for(var x=0;x<4;x++){
     let sub=q+(vec2f(f32(x),f32(y))+0.5)*0.25-0.5;
     let turned=turnPlate(sub,axis,8.0);
     if(round_){dotCount+=step(rank(turned,pitch),cut);}
     else{dotCount+=step(spot(turned,pitch),cut);}
   }}
   return dotCount/16.0;
 }`,
      body: `
 let q=pos-res*0.5;
 let ink=vec3f(coverage(q,0u),coverage(q,1u),coverage(q,2u));
 let key=coverage(q,3u);
 var result=triple(13)*(1.0-ink)*(1.0-key);
 if(arg(17)==2.0){result=mix(triple(13),triple(52),key);}
 else if(arg(17)==1.0){
   let bare=mix(mix(solid(0u),solid(1u),ink.x),mix(solid(2u),solid(3u),ink.x),ink.y);
   let yellow=mix(mix(solid(4u),solid(5u),ink.x),mix(solid(6u),solid(7u),ink.x),ink.y);
   let three=mix(bare,yellow,ink.z);
   result=triple(13)*mix(three,triple(52)*min(three+0.35,vec3f(1)),key);
 }
 c=floor(result*255.0+0.5)/255.0;`,
    },
  ];
};
const newspaper: DisplayEffect = (o, w, h) => [
  {
    args: [
      Number(o.dotSize),
      Number(o.yellowing),
      Number(o.foldCrease),
      Number(o.inkSmear),
      ...screenAxis(Number(o.screenAngle), w, h),
    ],
    native: true,
    extra:
      screenSampling +
      `
 fn smear(seed:i32)->f32{
   let s=u32(seed)+0x6D2B79F5u;
   let t=(s^(s>>15u))*(1u|s);
   let k=((t^(t>>7u))*(61u|t))^t;
   return f32(k^(k>>14u))/4294967296.0-0.5;
 }`,
    body: `
 let pitch=arg(0);
 let turn=triple(4);
 let q=vec2f(p)-res*0.5;
 let grid=turnPlate(q,turn,2.0);
 let cell=floor(grid/pitch)*pitch;
 var cover=0.0;
 c=floor(vec3f(240,235,220)-arg(1)*vec3f(20,30,60)+0.5);
 for(var y=-1;y<=1;y++){
   for(var x=-1;x<=1;x++){
     let origin=cell+vec2f(f32(x),f32(y))*pitch;
     let center=origin+0.5*pitch;
     let seed=vec2i(origin);
     let displacement=vec2f(smear(seed.x*31+seed.y*997+42),smear(seed.x*101+seed.y*211+1337));
     let d=length((grid-center)-displacement*arg(3)*3.0);
     // Skip up to eight full sets of source samples outside the largest dot.
     if(d>0.7072*pitch+0.5){continue;}
     var total=0u;
     for(var sy=-1;sy<=1;sy++){
       for(var sx=-1;sx<=1;sx++){
         let at=center+vec2f(f32(sx),f32(sy))*pitch/3.0;
         let sample=turnPlate(at,turn*vec3f(1,-1,1),6.0)+res*0.5;
         let color=nearestPaper(sample);
         total+=u32(dot(round(color*255.0),vec3f(2126,7152,722)));
       }
     }
     let tone=1.0-f32(total)/22950000.0;
     let ink=tone+tone*(1.0-tone)*(1.056+0.34*(1.0-2.0*tone));
     if(ink<=0.0){continue;}
     if(ink>=1.0){cover=1.0;continue;}
     let hole=1.0-ink;
     var radius=sqrt(ink/3.1415927);
     if(ink>=0.7853982){radius=0.7071068-0.5*sqrt(hole)*(1.0-0.49*hole);}
     let edge=clamp(radius*pitch-d+0.5,0.0,1.0);
     cover=max(cover,edge*min(1.0,ink*pitch*pitch));
   }
 }
 c=mix(c,vec3f(${NEWS_INK.join()}),cover);
 let crease=max(0.0,1.0-min(abs(q.x),abs(q.y))/8.0)*(arg(2)*40.0);
 c=floor(c-floor(crease+0.5)+0.5)/255.0;`,
  },
];
const screenPrint: DisplayEffect = (o, w, h) => {
  const {
    plates,
    paperColor,
    inkStrength,
    dotGain,
    activeColors,
    plateOffsets,
    screenAngles,
    cellSize,
  } = screenPlates(w, h, o);
  if (!Number.isInteger(plates) || plates < 2 || plates > 4) return null;
  const settings = activeColors.flatMap((v, k) => [...rgb(v), ...plateOffsets[k], screenAngles[k]]);
  return [
    {
      native: true,
      args: [...rgb(paperColor), inkStrength, dotGain, cellSize, plates, ...settings],
      extra: `
 fn screenRank(point:vec2i,axis:vec2f)->f32{
   let turn=mat2x2f(vec2f(axis.x,-axis.y),axis.yx);
   let q=turn*vec2f(point)/arg(5);
   let d=fract(q)-0.5;
   let r=length(d);
   let area=3.14159265*r*r;
   if(r<=0.5){return area;}
   let beyond=r*r*acos(min(1.0,0.5/r))-0.5*sqrt(max(0.0,r*r-0.25));
   return clamp(area-4.0*beyond,0.0,1.0);
 }`,
      body: `
 c=triple(0);
 let beside=vec2i(p.x^1,p.y);
 let above=vec2i(p.x,size.y-1-((size.y-1-p.y)^1));
 for(var layer=0u;layer<u32(arg(6));layer++){
   let start=7u+layer*6u;
   let offset=vec2f(arg(start+3u),arg(start+4u));
   let srcColor=sampleAt(vec2i(floor(vec2f(p)-offset+0.5))).rgb;
   let amount=clamp(1.0-vec4f(srcColor,lum(srcColor))[layer],0.0,1.0);
   let ink=clamp(amount+4.0*arg(4)*amount*(1.0-amount),0.0,1.0);
   if(ink<=0.0){continue;}
   var cover=1.0;
   if(ink<1.0){
     let angle=radians(arg(start+5u));
     let axis=vec2f(cos(angle),sin(angle));
     let rank=screenRank(p,axis);
     let gradient=abs(screenRank(beside,axis)-rank)+abs(screenRank(above,axis)-rank);
     let footprint=max(gradient*0.65,0.01);
     cover=1.0-smoothstep(ink-footprint,ink+footprint,rank);
   }
   if(cover>0.01){c*=mix(vec3f(1),triple(start),cover*arg(3));}
 }`,
    },
  ];
};
export const printInks: Record<string, DisplayEffect> = {
  "Screen Print": screenPrint,
  "CMYK Halftone": cmyk,
  Newspaper: newspaper,
  "Pop Art": popArt,
  "Ink Bleed": inkBleed,
};
