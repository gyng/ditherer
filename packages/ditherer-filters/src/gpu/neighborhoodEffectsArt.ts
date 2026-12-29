import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";
import { defaults as stampDefaults } from "../filters/stamp";
import { rimDirection } from "../filters/animeProductionContracts";
import { normalizeRangeOption, normalizeColorOption } from "../utils/filterOptions";

function stamp(o: FilterOptionValues, w: number, h: number): Pass[] {
  const threshold = normalizeRangeOption(o.threshold, stampDefaults.threshold, 0, 255, true);
  const roughness = normalizeRangeOption(o.roughness, stampDefaults.roughness, 0, 1);
  const scratch = w * h * 4;
  return [
    {
      args: [threshold],
      scratch,
      prepare: true,
      // The die needs two different counts. Whole-window coverage sets the
      // ink amount. Only a majority in the center cross marks the paper edge.
      body: `
  var coverage=0u;
  var center=0u;
  for(var y=-2;y<=2;y++){
    for(var x=-2;x<=2;x++){
      let tap=sampleAt(p+vec2i(x,y)).rgb*255.0;
      let dark=u32(tap.r*0.2126+tap.g*0.7152+tap.b*0.0722<arg(0));
      coverage+=dark;
      if(abs(x)+abs(y)<=1){center+=dark;}
    }
  }
  tmp[i]=u32(round(f32(coverage)*255.0/25.0)) | (u32(center<3u)<<8u);`,
    },
    {
      args: [
        roughness,
        ...normalizeColorOption(o.inkColor, stampDefaults.inkColor),
        ...normalizeColorOption(o.paperColor, stampDefaults.paperColor),
      ],
      scratch,
      native: true,
      extra: `
fn stampHash(at:vec2f)->f32 {
  return fract(sin(dot(at,vec2f(127.1,311.7)))*43758.5453123);
}
fn pressure(at:vec2f)->f32 {
  let q=floor(at);
  let f=fract(at);
  let u=f*f*(3.0-2.0*f);
  let a=mix(stampHash(q),stampHash(q+vec2f(1,0)),u.x);
  let b=mix(stampHash(q+vec2f(0,1)),stampHash(q+1.0),u.x);
  return mix(a,b,u.y);
}
`,
      body: `
  // Preserve the GL normalized byte read. A plain divide can differ by
  // one bit, which the next sharpening pass would amplify.
  let ink=smoothstep(0.38,0.62,unpack4x8unorm(tmp[i]).r);
  var kept=1.0;
  var density=1.0;
  if(ink>0.0 && arg(0)>0.0){
    // Distances of five pixels and above have zero edge pressure.
    var best=25;
    for(var y=-4;y<=4 && best>0;y++){
      for(var x=-4;x<=4;x++){
        let d=x*x+y*y;
        if(d<best && tmp[indexAt(p+vec2i(x,y))]>=256u){best=d;}
      }
    }
    let demand=(1.0-clamp(sqrt(f32(best))/5.0,0.0,1.0))*arg(0);
    let blotch=pressure(vec2f(p)/6.0)*0.65+pressure(vec2f(p)/13.0)*0.35;
    kept=smoothstep(demand-0.06,demand+0.06,blotch);
    density=mix(1.0-0.28*arg(0),1.0,blotch);
  }
  let shade=mix(triple(4),triple(1),density);
  c=mix(triple(4),shade,ink*kept)/255.0;`,
    },
  ];
}

function sky(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  if (
    !Array.isArray(o.gradientTop) ||
    o.gradientTop.length < 3 ||
    !Array.isArray(o.gradientBottom) ||
    o.gradientBottom.length < 3
  )
    return null;
  // A fixed spiral of nearest samples surrounds every pixel. Resolve offsets
  // once, except at half texels where GL's interpolated UV can change sides.
  const taps: number[] = [];
  for (let i = 0; i < 16; i++) {
    const a = i * 2.39996323,
      r = Math.sqrt((i + 0.5) / 16) * h * 0.035;
    for (const d of [Math.cos(a) * r, -Math.sin(a) * r]) {
      if (0.5 - Math.abs(d - Math.round(d)) < Math.max(w, h) * 4e-7) return null;
      taps.push(Math.round(d));
    }
  }
  return [
    {
      args: [
        ...o.gradientTop.slice(0, 3).map((v) => v / 255),
        ...o.gradientBottom.slice(0, 3).map((v) => v / 255),
        o.mode === "CLOUDS" ? Number(o.cloudAmount) : 0,
        Number(o.cloudSoftness),
        Number(o.cloudScale),
        Number(o.horizonGlow),
        Number(o.skyStart),
        Number(o.maskTolerance),
        Number(o.blend),
        ...taps,
      ],
      native: true,
      extra: `
fn skyHash(at:vec2f)->f32{
  let q=vec2u(vec2i(at)+32768)*vec2u(1597334673u,3812015801u);
  return f32(((q.x ^ q.y)*1597334673u)>>8u)/16777215.0;
}
fn noise(at:vec2f)->f32{
  let cell=floor(at);
  let f=fract(at);
  let v=f*f*(3.0-2.0*f);
  let a=mix(skyHash(cell),skyHash(cell+vec2f(1,0)),v.x);
  let b=mix(skyHash(cell+vec2f(0,1)),skyHash(cell+1.0),v.x);
  return mix(a,b,v.y);
}
fn cloud(at:vec2f)->f32{
  var p=at*vec2f(0.55,0.9)+vec2f(3.1,8.7);
  var q=at*2.1;
  var mass=0.0;
  var heads=0.0;
  var weight=0.5;
  for(var k=0;k<4;k++){
    mass+=noise(p)*weight;
    heads+=(1.0-abs(noise(q)*2.0-1.0))*weight;
    p=mat2x2f(1.58,1.17,-1.17,1.58)*p+vec2f(7.3,3.9);
    q=q*2.05+vec2f(1.7,9.2);
    weight*=0.5;
  }
  return mass*0.72+heads*0.3;
}
fn skyColor(c:vec3f)->f32{
  let high=max(c.r,max(c.g,c.b));
  let low=min(c.r,min(c.g,c.b));
  let sat=select(0.0,(high-low)/high,high>0.001);
  let blue=smoothstep(0.0,0.12,c.b-max(c.r*1.02,c.g*0.9))*smoothstep(0.28,0.6,high);
  let pale=smoothstep(0.38,0.66,high)*(1.0-smoothstep(0.12,0.4,sat));
  return max(blue,pale*mix(0.2,1.0,arg(11)));
}
`,
      body: `
  let y=pos.y/res.y;
  let region=1.0-smoothstep(max(0.02,arg(10)-0.1),arg(10)+0.035,y);
  let own=smoothstep(0.2,0.55,skyColor(c));
  if(region*own>0.0){
    var evidence=0.0;
    var mean=vec3f(0);
    for(var j=13u;j<45u;j+=2u){
      let tap=sampleAt(p+vec2i(i32(arg(j)),i32(arg(j+1u)))).rgb;
      evidence+=skyColor(tap)/16.0;
      mean+=tap/16.0;
    }
    let around=smoothstep(0.3,0.7,evidence);
    let uniformity=1.0-smoothstep(0.16,0.42,length(c-mean));
    let mask=region*own*around*uniformity*arg(12);
    let sky=clamp(y/max(arg(10),0.001),0.0,1.0);
    let near=(sky-0.95)/0.22;
    let horizon=exp(-near*near)*arg(9);
    var color=mix(triple(0),triple(3),pow(sky,0.82));
    color=mix(color,vec3f(1.0,0.82,0.66),horizon*0.4);
    if(arg(6)>0.0 && mask>0.0){
      let at=vec2f(pos.x/res.y,y)*arg(8)*(1.0+sky*vec2f(0.35,0.9));
      let body=cloud(at);
      let cover=mix(0.74,0.4,arg(6));
      let feather=mix(0.012,0.13,arg(7));
      let above=cloud(at-vec2f(0.12,0.34));
      let shade=smoothstep(-0.02,0.16,above-cover+0.02)*smoothstep(0.0,0.2,body-cover+0.04);
      let shadow=mix(triple(0),vec3f(0.86,0.88,0.97),0.72);
      let lit=mix(vec3f(1.0,0.995,0.98),vec3f(1.0,0.93,0.85),horizon);
      let clouds=mix(lit,shadow,smoothstep(0.3,0.42+feather*2.0,shade)*0.85);
      color=mix(color,clouds,smoothstep(cover-feather,cover+feather,body));
    }
    c=mix(c,color,mask);
  }`,
    },
  ];
}

function rimLight(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const width = Number(o.width);
  const side = ["DARK", "LIGHT", "BOTH"].indexOf(String(o.side));
  if (
    !Number.isFinite(width) ||
    width < 1 ||
    width > 24 ||
    side < 0 ||
    !Array.isArray(o.color) ||
    o.color.length < 3 ||
    typeof o.angle !== "number"
  )
    return null;
  const direction = rimDirection(o.angle);
  const radius = Math.max(1, width * 0.4);
  const halo = Number(o.halo);
  const args = [
    Number(o.threshold),
    Number(o.intensity),
    halo,
    side,
    +!!o.protectHighlights,
    ...o.color.slice(0, 3).map((v) => v / 255),
  ];
  // Each shape uses a center and four diagonal taps. Round the combined
  // offsets once, except at half texels where GL can pick either side.
  function shape(distance: number) {
    const x = direction.x * distance,
      y = direction.y * distance;
    for (const d of [x, y, x + radius, y - radius, x - radius, y + radius]) {
      if (0.5 - Math.abs(d - Math.round(d)) < Math.max(w, h) * 4e-7) return false;
      args.push(Math.round(d));
    }
    return true;
  }
  if (!shape(0)) return null;
  // Interleave the rim and halo taps. The last halo has zero weight.
  for (let k = 1; k <= 8; k++) {
    if (!shape((width * k) / 8)) return null;
    if (k < 8 && !shape(halo > 0 ? width * (1 + k / 2) : 0)) return null;
  }
  return [
    {
      args,
      native: true,
      extra: `
fn shape(q:vec2i,start:u32) -> vec3f {
  let center=q+vec2i(i32(arg(start)),i32(arg(start+1u)));
  let a=q+vec2i(i32(arg(start+2u)),i32(arg(start+3u)));
  let b=q+vec2i(i32(arg(start+4u)),i32(arg(start+5u)));
  return (sampleAt(center).rgb*2.0+sampleAt(a).rgb+sampleAt(vec2i(b.x,a.y)).rgb
    +sampleAt(vec2i(a.x,b.y)).rgb+sampleAt(b).rgb)/6.0;
}
fn border(here:vec3f,there:vec3f)->f32{
  let delta=there-here;
  var contrast=sqrt(dot(delta,delta)/3.0);
  let brighter=lum(there)-lum(here);
  if(arg(3)==0.0){contrast*=smoothstep(0.0,0.06,brighter);}
  if(arg(3)==1.0){contrast*=smoothstep(0.0,0.06,-brighter);}
  return smoothstep(arg(0),arg(0)+0.14,contrast);
}
`,
      body: `
  let here=shape(p,8u);
  var rim=0.0;
  var glow=0.0;
  for(var k=0u;k<8u;k++){
    let part=f32(k+1u)/8.0;
    let start=14u+12u*k;
    rim=max(rim,border(here,shape(p,start))*(1.0-part*part*0.75));
    if(arg(2)>0.0 && k<7u){glow+=border(here,shape(p,start+6u))*(1.0-part);}
  }
  let protect=select(1.0,1.0-smoothstep(0.76,1.0,lum(c))*0.75,arg(4)>0.0);
  let strength=(rim+glow/8.0*1.6*arg(2))*arg(1)*protect;
  let tint=clamp(triple(5)*strength,vec3f(0),vec3f(1));
  let highlight=mix(tint,vec3f(1),clamp(strength-1.0,0.0,1.0)*rim*0.7);
  c=1.0-(1.0-c)*(1.0-highlight);`,
    },
  ];
}

function oil(o: FilterOptionValues): Pass[] | null {
  if (typeof o.radius !== "number" || typeof o.levels !== "number") return null;
  const radius = Math.round(o.radius),
    levels = Math.round(o.levels);
  if (radius < 1 || radius > 12 || levels < 4 || levels > 30) return null;
  return [
    {
      args: [radius, levels],
      native: true,
      body: `
  let r=i32(arg(0));
  let last=i32(arg(1))-1;
  let center=min(last,i32(lum(c)*arg(1)));
  var bins:array<vec4f,30>;
  for(var y=max(-r,-p.y);y<=min(r,size.y-p.y-1);y++){
    for(var x=max(-r,-p.x);x<=min(r,size.x-p.x-1);x++){
      if(x*x+y*y>r*r){continue;}
      let tap=sampleAt(p+vec2i(x,y));
      let bin=min(last,i32(lum(tap.rgb)*arg(1)));
      bins[bin]+=tap;
    }
  }
  // The opaque path has integral counts. Prefer the closest bin to the
  // original pixel and then the lower bin when both distances tie.
  var best=0;
  for(var b=1;b<=last;b++){
    if(bins[b].a>bins[best].a || (bins[b].a==bins[best].a && abs(b-center)<abs(best-center))){best=b;}
  }
  c=bins[best].rgb/bins[best].a;`,
    },
  ];
}

export const art = {
  "Anime Sky": sky,
  "Anime Rim Light": rimLight,
  "Oil Painting": oil,
  Stamp: stamp,
};
