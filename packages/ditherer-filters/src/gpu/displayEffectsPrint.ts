import type { Pass } from "./device";
import type { FilterOptionValues } from "../filters/types";

export type DisplayEffect = (
  o: FilterOptionValues,
  w: number,
  h: number,
  frame: number,
) => Pass[] | null;
export const rgb = (color: unknown) =>
  Array.isArray(color) && color.length >= 3
    ? color.slice(0, 3).map((v) => Number(v) / 255)
    : [NaN, NaN, NaN];

// Match the WebGL shaders' grid and bottom-right seam test.
const tileShape =
  (shape: string): DisplayEffect =>
  (o) => {
    const pitch = Number(o.cellSize);
    if (!Number.isInteger(pitch) || pitch < 4 || pitch > 64) return null;
    return [
      {
        args: [pitch, o.outline ? 1 : 0, ...rgb(o.outlineColor)],
        extra: shape,
        body: `
    let cell=cellAt(p);
    var seam=false;
    if(arg(1)>0.0){
      let right=cellAt(min(p+vec2i(1,0),size-1));
      let down=cellAt(min(p+vec2i(0,1),size-1));
      seam=any(right!=cell)||any(down!=cell);
    }
    c=select(sampleAt(centerOf(cell)).rgb,triple(2),seam);`,
      },
    ];
  };
const hexGrid = tileShape(`
fn cellAt(pixel:vec2i)->vec2f{
  let pitch=0.5*arg(0);
  let q=vec2f(pixel)-pitch;
  let x=(1.7320508f/3.0*q.x-q.y*(1.0/3.0))/pitch;
  let z=(2.0/3.0*q.y)/pitch;
  let cube=vec3f(x,-x-z,z);
  var cell=floor(cube+0.5);
  let d=abs(cell-cube);
  if(d.x>d.y && d.x>d.z){cell.x=-cell.y-cell.z;}
  else if(d.z>=d.y){cell.z=-cell.x-cell.y;}
  return cell.xz;
}
fn centerOf(cell:vec2f)->vec2i{
  let pitch=0.5*arg(0);
  let center=pitch+vec2f(pitch*1.7320508*(cell.x+cell.y*0.5),pitch*1.5*cell.y);
  return vec2i(floor(center+0.5));
}`);
const hex: DisplayEffect = (o, w, h, frame) => {
  const pitch = Number(o.cellSize);
  // On a vertical boundary, rounding the two axial coordinates can send
  // the same pixel into opposite cells when the radius has no exact reciprocal.
  if (pitch % 2 === 0 && (pitch & (pitch - 1)) !== 0) return null;
  return hexGrid(o, w, h, frame);
};
const triangle = tileShape(`
fn cellAt(pixel:vec2i)->vec3i{
  let pitch=i32(arg(0));
  let cell=vec2i(floor(vec2f(pixel)/arg(0)));
  let q=pixel-cell*pitch;
  return vec3i(cell,select(1,2,q.x+q.y>=pitch));
}
fn centerOf(cell:vec3i)->vec2i{
  let pitch=i32(arg(0));
  return cell.xy*pitch+(pitch*cell.z+1)/3;
}`);

// Reduce each cell once. The second dispatch only shades its pixels.
function tiles(
  w: number,
  h: number,
  pitch: number,
  words: number,
  args: number[],
  prepare: string,
  body: string,
  extra = "",
): Pass[] {
  const cols = Math.ceil(w / pitch);
  const count = cols * Math.ceil(h / pitch);
  const scratch = count * words * 4;
  const settings = [pitch, cols, ...args];
  return [
    {
      args: settings,
      scratch,
      count,
      prepare: true,
      extra,
      body:
        `
    let cell=vec2i(i32(i)%i32(arg(1)),i32(i)/i32(arg(1)));
    let origin=cell*i32(arg(0));
    ` + prepare,
    },
    {
      args: settings,
      scratch,
      native: true,
      body:
        `
    let cell=vec2i(floor(vec2f(p)/arg(0)));
    let slot=u32(cell.y*i32(arg(1))+cell.x);
    let local=p-cell*i32(arg(0));
    ` + body,
    },
  ];
}

const mosaic: DisplayEffect = (o, w, h) => {
  const tile = Math.round(Number(o.tileSize));
  const grout = Math.round(Number(o.groutWidth));
  const jitter = Number(o.jitter);
  if (
    !Number.isFinite(tile + grout) ||
    tile < 4 ||
    tile > 40 ||
    grout < 1 ||
    grout > 6 ||
    jitter < 0 ||
    jitter > 1
  )
    return null;
  return tiles(
    w,
    h,
    tile + grout,
    1,
    [tile, jitter, ...rgb(o.groutColor)],
    `
    let extent=min(size-origin,vec2i(i32(arg(2))));
    var sum=vec3u(0);
    for(var y=0;y<extent.y;y++){for(var x=0;x<extent.x;x++){
      let color=src[indexAt(origin+vec2i(x,y))];
      sum+=vec3u(color,color>>8u,color>>16u)&vec3u(255u);
    }}
    var hash=u32(cell.x)*1664525u+u32(cell.y)*1013904223u+42u;
    hash=(hash^(hash>>16u))*2246822519u;
    hash^=hash>>13u;
    let jitter=(f32(hash&0xffffffu)/16777216.0-0.5)*arg(3)*40.0;
    let tone=floor(vec3f(sum)/f32(extent.x*extent.y)+jitter+0.5);
    tmp[i]=pack4x8unorm(vec4f(tone/255.0,1));`,
    `
    c=select(unpack4x8unorm(tmp[slot]).rgb,triple(4),any(local>=vec2i(i32(arg(2)))));`,
  );
};

const stitch: DisplayEffect = (o, w, h) => {
  const pitch = Number(o.stitchSize);
  if (!Number.isInteger(pitch) || pitch < 4 || pitch > 32) return null;
  return tiles(
    w,
    h,
    pitch,
    3,
    [Number(o.gapBetween), ...rgb(o.fabricColor)],
    `
    var sum=vec3f(0);
    for(var j=0;j<4;j++){for(var k=0;k<4;k++){
      let offset=vec2i((vec2f(f32(k),f32(j))+0.5)*arg(0)*0.25);
      sum+=sampleAt(origin+offset).rgb;
    }}
    tmp[3u*i]=bitcast<u32>(sum.x);
    tmp[3u*i+1u]=bitcast<u32>(sum.y);
    tmp[3u*i+2u]=bitcast<u32>(sum.z);`,
    `
    let q=vec2f(local);
    c=triple(3);
    if(all(q>=vec2f(arg(2)))&&all(q<vec2f(arg(0)-arg(2)))){
      let d=abs(vec2f(q.x-q.y,q.x+q.y-(arg(0)-1.0)))*0.70710678;
      let r=max(0.6,arg(0)*0.15);
      let coverage=clamp(r-d+0.5,vec2f(0),vec2f(1));
      var shade=vec2f(0.9,1)-0.25*(d/r)*(d/r);
      shade.x*=1.0-0.3*clamp(r+1.5-d.y,0.0,1.0);
      let thread=bitcast<vec3f>(vec3u(tmp[3u*slot],tmp[3u*slot+1u],tmp[3u*slot+2u]))/16.0;
      c=mix(c,thread*max(shade.x,0.0),coverage.x);
      c=mix(c,thread*max(shade.y,0.0),coverage.y);
    }`,
  );
};

// The line screen reads nearest texels at fractional locations. Keep sizes
// with half-texel ties in the reference renderer, including the gradient taps.
const halftoneLine: DisplayEffect = (o, w, h) => {
  const pitch = Number(o.cellSize);
  const mode = ["CONSTANT", "LUMINANCE", "GRADIENT"].indexOf(String(o.angleMode));
  if (!Number.isInteger(pitch) || pitch < 8 || pitch > 48 || mode < 0) return null;
  if (pitch % 8 === 4 || (mode === 2 && pitch % 8 !== 0)) return null;
  return tiles(
    w,
    h,
    pitch,
    2,
    [
      mode,
      (Number(o.baseAngle) * Math.PI) / 180,
      ...rgb(o.inkColor),
      ...rgb(o.paperColor),
      +(o.sharp === true),
    ],
    `
    var sum=0.0;
    for(var j=0;j<4;j++){for(var k=0;k<4;k++){
      let point=vec2f(origin)+(vec2f(f32(k),f32(j))+0.5)*arg(0)*0.25;
      sum+=luma(point);
    }}
    let lightness=sum/16.0;
    var angle=arg(3);
    if(arg(2)==1.0){angle+=lightness/255.0*1.57079632679;}
    if(arg(2)==2.0){
      let mid=min(res-1.0,vec2f(origin)+arg(0)*0.5);
      let x=vec2f(arg(0)*0.25,0);let y=x.yx;
      let gx=line(mid+x,y)-line(mid-x,y);
      let gy=line(mid+y,x)-line(mid-y,x);
      if(length(vec2f(gx,gy))>0.01){angle+=atan2(gy,gx)+1.57079632679;}
    }
    tmp[i*2u]=bitcast<u32>(lightness/255.0);
    tmp[i*2u+1u]=bitcast<u32>(angle);`,
    `
    let pair=bitcast<vec2f>(vec2u(tmp[2u*slot],tmp[2u*slot+1u]));
    var d=clamp(1.0-pair.x,0.0,1.0);
    if(arg(10)>0.0){
      var sum=0.0;
      for(var j=-1;j<=1;j++){for(var k=-1;k<=1;k++){
        sum+=lum(sampleAt(p+vec2i(floor(vec2f(f32(k),f32(j))*arg(0)*0.2+0.5))).rgb);
      }}
      d=clamp(1.0-sum/9.0,0.0,1.0);
    }
    let q=select(vec2f(local)-(arg(0)-1.0)*0.5,vec2f(p),arg(2)==0.0);
    let a=pair.y;
    let normal=vec2f(-sin(a),cos(a));
    let phase=abs(fract(dot(q,normal)/arg(0)+0.5)-0.5)*2.0;
    let aa=1.5/arg(0);
    let coverage=select(1.0-smoothstep(d-aa,d+aa,phase),d,d==0.0||d==1.0);
    c=mix(triple(7),triple(4),coverage);`,
    `
fn luma(point:vec2f)->f32{
  return lum(sampleAt(vec2i(floor(point+0.5))).rgb)*255.0;
}
fn line(p:vec2f,x:vec2f)->f32{
  return luma(p-x)/255.0+2.0*(luma(p)/255.0)+luma(p+x)/255.0;
}`,
  );
};

const thermalPrinter: DisplayEffect = (o, w) => {
  const resolution = Number(o.resolution);
  const fade = Number(o.fadeGradient);
  const density = Number(o.dotDensity);
  if (
    !Number.isFinite(resolution) ||
    resolution < 50 ||
    resolution > 576 ||
    fade < 0 ||
    fade > 1 ||
    density < 0 ||
    density > 1
  )
    return null;
  const scale = Math.max(1, Math.round(w / resolution));
  // In the default binary palette, ink channels are at most 70 and the
  // paper channels are at least 240. Both map directly to black and white.
  const palette = o.palette as
    | { name?: string; options?: { levels?: number; colors?: unknown[] } }
    | undefined;
  const levels = palette?.options?.levels;
  if (
    palette?.name !== "nearest" ||
    palette.options?.colors?.length ||
    (levels !== 2 && levels !== 256)
  )
    return null;
  return [
    {
      args: [scale, fade, density, +(levels === 2)],
      body: `
    let cell=vec2i(floor(vec2f(p)/arg(0)));
    let q=min(size-1,cell*i32(arg(0))+i32(arg(0))/2);
    let edge=f32(min(q.y,size.y-1-q.y))/max(1.0,res.y-1.0);
    let curl=select(1.0,min(1.0,edge/(arg(1)*0.1+0.05)),arg(1)>0.0);
    let v=sampleAt(q).rgb;
    let l=0.2126*v.r+0.7152*v.g+0.0722*v.b;
    let darkness=(1.0-l)*arg(2)*curl;
    let s=u32(cell.x*31+cell.y*997+42)+0x6D2B79F5u;
    var t=(s^(s>>15u))*(1u|s);
    t=((t^(t>>7u))*(61u|t))^t;
    let random=f32(t^(t>>14u))/4294967296.0;
    var rank=0;
    for(var bit=0u;bit<3u;bit++){
      let x=(cell.x>>bit)&1;
      let y=(cell.y>>bit)&1;
      rank+=((x^y)*2+y)<<(2u*(2u-bit));
    }
    let roll=mix((f32(rank)+0.5)/64.0,random,0.2);
    let fade=1.0-arg(1)*(1.0-curl);
    let ink=vec3f(30,25,35)+(1.0-fade)*vec3f(40,30,20);
    let printed=darkness>roll*0.8;
    c=select(vec3f(248,245,240),ink,printed)/255.0;
    if(arg(3)>0.0){c=select(vec3f(1),vec3f(0),printed);}`,
    },
  ];
};

const photocopier: DisplayEffect = (o) => [
  {
    args: [Number(o.contrast), Number(o.edgeDarken), Number(o.speckle), Number(o.generationLoss)],
    extra: `
fn tonerNoise(point:vec2i)->f32{
  var v=fract(vec2f(point)*vec2f(443.897,441.423));
  v+=dot(v,v.yx+19.19);
  return fract((v.x+v.y)*v.x);
}
fn luma(q:vec2i)->f32{
  let v=sampleAt(q).rgb;
  return 0.2126*v.r+0.7152*v.g+0.0722*v.b;
}`,
    body: `
    let x=vec2i(1,0);let y=x.yx;
    let r=i32(1.0+floor(arg(3)*2.0+0.5));
    let v=luma(p);
    let mean=(v+luma(p-r*x)+luma(p+r*x)+luma(p-r*y)+luma(p+r*y))*0.2;
    let softened=mix(v,mean,arg(3)*0.72);
    let dense=clamp(softened+(softened-0.5)*arg(3)*0.18,0.0,1.0);
    let dist=min(1.0,abs(dense*2.0-1.0));
    var tone=clamp(0.5+sign(dense-0.5)*0.5*pow(dist,1.0/max(0.25,arg(0))),0.0,1.0);
    if(arg(1)>0.0){
      let ring=i32(max(2.0,floor(min(res.x,res.y)/80.0+0.5)));
      var around=0.0;
      for(var j=-1;j<=1;j++){for(var k=-1;k<=1;k++){
        if(j==0&&k==0){continue;}
        around+=luma(p+vec2i(k,j)*ring)+luma(p+vec2i(k,j)*(ring/2));
      }}
      let toner=(1.0-tone)*(1.0-0.7*arg(1))+(around/16.0-v)*1.6*arg(1);
      tone=1.0-clamp(toner,0.0,1.0);
    }
    let amt=clamp(arg(2),0.0,1.0);
    let density=1.0-tone;
    if(tonerNoise(p+vec2i(17,31))<amt*0.16*(0.25+0.75*tone)){
      tone-=amt*(0.08+0.34*tonerNoise(p+vec2i(5,97)));
    }
    if(tonerNoise(p+vec2i(73,11))<amt*0.12*(0.2+0.8*density)){
      tone+=amt*(0.06+0.3*tonerNoise(p+vec2i(109,43)));
    }
    c=vec3f(tone);`,
  },
];

const mezzotint: DisplayEffect = (o) => [
  {
    args: [
      Number(o.dotSize),
      Number(o.density),
      Number(o.burnish),
      Number(o.burrStrength),
      Number(o.plateWear),
      ...rgb(o.inkColor),
      ...rgb(o.paperColor),
    ],
    native: true,
    extra: `
fn grain(pixel:vec2f)->f32{
  var q=fract(pixel.xyx*0.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
fn rocker(pixel:vec2f,axis:vec2f,offset:f32)->f32{
  let along=dot(pixel,axis)/max(1.0,arg(0));
  let tooth=0.5+0.5*sin(6.2831853*along+offset+0.35*sin(along*1.73+offset*2.0));
  return smoothstep(0.18,0.82,tooth);
}`,
    body: `
    let x=vec2i(1,0);
    var mean=light(c)*0.4;
    mean+=light(sampleAt(p+x).rgb)*0.15;
    mean+=light(sampleAt(p-x).rgb)*0.15;
    mean+=light(sampleAt(p-x.yx).rgb)*0.15;
    mean+=light(sampleAt(p+x.yx).rgb)*0.15;
    let l=clamp((lum(mean)-0.004)/0.72,0.0,1.0);
    let wear=clamp(arg(4),0.0,1.0);
    var ink=(1.0-pow(l,max(0.05,arg(2))))*clamp(arg(1),0.0,1.0)*(1.0-wear*0.55);
    let pixel=vec2f(f32(p.x),f32(size.y-1-p.y));
    let cell=floor(pixel/(max(1.0,arg(0))*11.0));
    let a=(grain(cell+vec2f(3,7))-0.5)*1.7;
    let b=(grain(cell+vec2f(17,5))-0.5)*1.7;
    var shape=rocker(pixel,vec2f(1,0),0.31+a)+rocker(pixel,vec2f(0,1),1.17+b);
    shape+=rocker(pixel,vec2f(0.7071068),2.03-a);
    shape+=rocker(pixel,vec2f(-0.7071068,0.7071068),2.89-b);
    let burr=arg(3)*(1.0-wear*0.75)*ink*(1.0-ink*0.45);
    ink=clamp(ink+(shape*0.25-0.5)*2.0*burr,0.0,1.0);
    let texture=(grain(pixel*0.37)-0.5)*0.025*(1.0-ink);
    let paper=clamp(light(triple(8))+texture,vec3f(0),vec3f(1));
    c=screen(mix(paper,light(triple(5)),ink));`,
  },
];

const ruledLine = `
fn lineCoverage(d:f32,width:f32)->f32{
  if(width<=0.0){return 0.0;}
  return clamp((width-abs(d))/0.75+0.5,0.0,1.0);
}
fn ruled(point:f32,spacing:f32,fill:f32)->f32{
  let m=point-spacing*floor(point/spacing);
  return lineCoverage(min(m,spacing-m),0.25*fill*spacing);
}
fn printLuma(v:vec3f)->f32{
  return clamp(0.2126*v.r+0.7152*v.g+0.0722*v.b,0.0,1.0);
}
fn darkness(v:vec3f)->f32{return 1.0-printLuma(v);}
fn formLuma(p:vec2i,step:f32)->f32{
  let taps=array<f32,3>(6.0,4.0,1.0);
  var sum=0.0;
  for(var y=-2;y<=2;y++){for(var x=-2;x<=2;x++){
    let q=p+vec2i(floor(vec2f(f32(x),f32(y))*step*0.75+0.5));
    sum+=printLuma(sampleAt(q).rgb)*(taps[abs(x)]*taps[abs(y)]);
  }}
  return sum/256.0;
}`;

const engraving: DisplayEffect = (o) => {
  const spacing = Number(o.lineSpacing);
  const angle = Number(o.angle);
  if (spacing < 2 || spacing > 12 || angle < 0 || angle > 180) return null;
  return [
    {
      args: [spacing, (angle * Math.PI) / 180, ...rgb(o.inkColor), ...rgb(o.paperColor)],
      extra: ruledLine,
      body: `
    let step=arg(0);
    let bend=formLuma(p,step)*step*2.0;
    let axis=vec2f(cos(arg(1)),sin(arg(1)));
    let q=vec2f(dot(vec2f(p),vec2f(-axis.y,axis.x)),dot(vec2f(p),axis))+bend;
    let tone=darkness(c);
    let a=ruled(q.x,step,clamp(tone/0.55,0.0,1.0));
    let b=ruled(q.y,step,clamp((tone-0.4)/0.4,0.0,1.0));
    let d=q-step*floor(q/step)-step*0.5;
    let radius=clamp((tone-0.72)/0.28,0.0,1.0)*step*0.32;
    let spot=lineCoverage(length(d),radius);
    c=mix(triple(5),triple(2),1.0-(1.0-a)*(1.0-b)*(1.0-spot));`,
    },
  ];
};

const woodcut: DisplayEffect = (o) => [
  {
    args: [
      Math.max(2, Number(o.lineWeight) + 2),
      Number(o.threshold),
      Number(o.edgeStrength),
      ...rgb(o.inkColor),
      ...rgb(o.paperColor),
    ],
    native: true,
    extra: ruledLine,
    body: `
    var magnitude=0.0;
    let dx=vec2i(1,0);
    let dy=dx.yx;
    if(arg(2)>0.0){
      for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
        let q=p+vec2i(x,y);
        let gx=printLuma(sampleAt(q+dx).rgb)-printLuma(sampleAt(q-dx).rgb);
        let gy=printLuma(sampleAt(q+dy).rgb)-printLuma(sampleAt(q-dy).rgb);
        magnitude+=length(vec2f(gx,gy));
      }}
    }
    let edge=clamp((magnitude/9.0*255.0*arg(2)-18.0)/40.0,0.0,1.0);
    var ink=1.0;
    if(edge<1.0){
      let step=arg(0);
      let proj=dot(vec2f(p),vec2f(-0.2588,0.9659))+formLuma(p,step)*step*3.0;
      let tone=clamp(printLuma(c)/(2.0*clamp(arg(1)/255.0,0.02,0.98)),0.0,1.0);
      ink=max(1.0-ruled(proj,step,2.0*tone),edge);
    }
    c=mix(triple(6),triple(3),ink);`,
  },
];

const crosshatch: DisplayEffect = (o) => {
  const spacing = Number(o.density);
  const a = (Number(o.angle1) * Math.PI) / 180;
  const b = (Number(o.angle2) * Math.PI) / 180;
  if (spacing < 2 || spacing > 20 || a < 0 || b < 0 || a > Math.PI || b > Math.PI) return null;
  const mid = (a + b) / 2;
  const axes = [a, b, mid, mid + Math.PI / 2].flatMap((angle) => [
    -Math.sin(angle),
    Math.cos(angle),
  ]);
  return [
    {
      args: [spacing, ...rgb(o.inkColor), ...rgb(o.paperColor), ...axes],
      extra: ruledLine,
      body: `
    let d=darkness(c)*4.0;
    var ink=0.0;
    for(var k=0u;k<4u;k++){
      let fill=clamp(d-f32(k),0.0,1.0);
      if(fill>0.0){
        let direction=vec2f(arg(7u+2u*k),arg(8u+2u*k));
        let amount=ruled(dot(vec2f(p),direction),arg(0),fill);
        ink=1.0-(1.0-ink)*(1.0-amount);
      }
    }
    c=mix(triple(4),triple(1),ink);`,
    },
  ];
};

export const printEffects: Record<string, DisplayEffect> = {
  Engraving: engraving,
  Woodcut: woodcut,
  Crosshatch: crosshatch,
  "Thermal Printer": thermalPrinter,
  Photocopier: photocopier,
  Mezzotint: mezzotint,
  "Hex Pixelate": hex,
  "Triangle Pixelate": triangle,
  "Mosaic Tile": mosaic,
  "Cross Stitch": stitch,
  "Halftone Line": halftoneLine,
};
