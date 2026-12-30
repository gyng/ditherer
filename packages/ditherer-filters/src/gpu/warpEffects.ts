import { CAUSTIC_FS } from "../filters/caustics";
import { RIPPLE_FS } from "../filters/ripple";
import { screenMaterial, rgb } from "./fixedMaterials";
import { warpSampler } from "./warpSampler";
import { facet } from "./warpEffectsFacet";
import { pictureInPicture } from "./pictureInPicture";
import { blurredDisplace, foldedLens, warpMaterials } from "./warpMaterials";
import type { Pass } from "./device";
import type { FilterOptionValues } from "../filters/types";

type Warp = (o: FilterOptionValues, w: number, h: number, frame: number) => Pass[] | null;
const radians = (v: unknown) => (Number(v) * Math.PI) / 180;
const pass = (body: string, ...args: number[]): Pass[] => [{ body, args, native: true }];

const remap = (body: string, ...args: number[]): Pass[] => [
  { body, args, native: true, extra: warpSampler },
];
const center = (o: FilterOptionValues, w: number, h: number) => [
  w * Number(o.centerX),
  h * Number(o.centerY),
];

// The original shaders sample in display RGB, even in linear-light mode.
// Most work in integer top-left coordinates. Transform uses pixel centers.
const radial = (o: FilterOptionValues, exponent: number) =>
  remap(
    `
    let origin=res*vec2f(arg(0),arg(1));
    let r=arg(2)*max(res.x,res.y)*0.5;
    let d=vec2f(p)-origin;
    let dist=length(d);
    if(r>=1.0 && dist>0.0 && dist<r){
      let scale=pow(dist/r,arg(3))*r/dist;
      c=warpAt(origin+d*scale,false).rgb;
    }`,
    Number(o.centerX),
    Number(o.centerY),
    Number(o.radius),
    exponent,
  );

// Small interpolation differences in the warp can move a highlight by
// many levels when another filter estimates a gradient from that image.
// Use the hardware sampler and the original shader for these two passes.
const caustics = screenMaterial(CAUSTIC_FS, true, (o, frame) => ({
  u_scale: Number(o.scale),
  u_ior: Number(o.ior),
  u_intensity: Number(o.intensity),
  u_shadow: Number(o.shadow),
  u_tint: rgb(o.tint),
  u_levels: 256,
  u_time: (frame * 0.05) % (Math.PI * 2),
}));
const ripple = screenMaterial(RIPPLE_FS, true, (o, _, w, h) => ({
  u_center: [w * Number(o.centerX), h * Number(o.centerY)],
  u_wavelength: Number(o.wavelength),
  u_amplitude: Number(o.amplitude),
  u_levels: 256,
}));

// Keep log and atan2 on the GPU to match the reference shader at a wrap.
// Its nearest palette rounds the filtered sample to an integer byte.
const droste: Warp = (o) => {
  const inner = Number(o.rInner),
    outer = Number(o.rOuter);
  const minRadius = Math.max(1, Math.min(inner, outer));
  const maxRadius = Math.max(minRadius * 1.1, inner, outer);
  return [
    {
      args: [minRadius, maxRadius, Number(o.twist), radians(o.angle)],
      extra: warpSampler,
      body: `
    let origin=res*0.5;
    let d=vec2f(p)-origin;
    // Preserve the center sample, where atan2(0,0) is undefined.
    if(any(d!=vec2f(0))){
      let r=log(sqrt(d.x*d.x+d.y*d.y));
      let angle=atan2(d.y,d.x)+arg(2)*r+arg(3);
      let base=log(arg(0));
      let span=log(arg(1))-base;
      let step=r-base;
      let wrapped=exp(base+(step-span*floor(step/span)));
      let q=clamp(origin+wrapped*vec2f(cos(angle),sin(angle)),vec2f(0),res-1.0);
      c=warpAt(q,false).rgb;
    }`,
    },
  ];
};

const lenticular: Warp = (o) => {
  const angle = radians(o.angle);
  return [
    {
      args: [
        Math.max(1, Number(o.stripWidth)),
        Math.cos(angle),
        Math.sin(angle),
        Math.max(-1, Math.min(1, Number(o.viewAngle))),
        Math.max(2, Math.min(12, Math.round(Number(o.viewCount)))),
        Math.max(0, Math.min(24, Number(o.parallax))),
        Math.max(0, Math.min(0.5, Number(o.crosstalk))),
        Math.max(0, Math.min(1, Number(o.lensStrength))),
      ],
      native: true,
      extra: `
fn viewPosition(slot:f32)->f32{return slot/(arg(4)-1.0)*2.0-1.0;}
fn view(q:vec2f)->vec3f{
  // Keep the UV clamp after the Y flip to preserve nearest-sample ties.
  let r=vec2f(dims());
  let uv=(clamp(q,vec2f(0),r-1.0)+0.5)/r;
  let at=vec2i(clamp(vec2f(uv.x,1.0-uv.y),vec2f(0),vec2f(1))*r);
  return sampleAt(vec2i(at.x,dims().y-1-at.y)).rgb;
}`,
      body: `
    let dir=vec2f(arg(1),arg(2));
    let projection=dot(vec2f(p),dir);
    let index=floor((projection+0.001)/arg(0));
    let phase=(projection+0.5)/arg(0)-index;
    let center=(index+0.5)*arg(0)-0.5;
    let views=arg(4);
    let angle=fract(0.5+arg(3)*0.5+0.39*(center-dot(res*0.5,dir))/dot(res,abs(dir)));
    let slot=min(views-1.0,floor(angle*views));
    let point=vec2f(p)+dir*(center-projection);
    let near=view(point);
    let depth=0.2126*near.r+0.7152*near.g+0.0722*near.b;
    let scale=0.25+depth*0.75;
    let selected=view(point+dir*(viewPosition(slot)*arg(5)*scale));
    let prev=view(point+dir*viewPosition(max(0.0,slot-1.0))*arg(5)*scale);
    let next=view(point+dir*viewPosition(min(views-1.0,slot+1.0))*arg(5)*scale);
    let lens=phase*2.0-1.0;
    let shine=pow(max(0.0,1.0-lens*lens),12.0);
    c=mix(selected,0.5*(prev+next),arg(6))*(1.0-arg(7)*0.16*lens*lens+arg(7)*0.05*shine);`,
    },
  ];
};

export const warpEffects: Record<string, Warp> = {
  ...warpMaterials,
  "Picture in Picture": pictureInPicture,
  Caustics: caustics,
  Droste: droste,
  Facet: facet,
  Lenticular: lenticular,
  Pinch: (o, w, h) => {
    // Near its pole, a strong pinch can magnify a subpixel center difference.
    const [cx, cy] = center(o, w, h);
    const distance = Math.hypot(Math.round(cx) - cx, Math.round(cy) - cy);
    if (Number(o.strength) > 0.75 && distance > 0 && distance < 0.5) return null;
    return radial(o, 1 - Number(o.strength));
  },
  Spherize: (o) => {
    const strength = Number(o.strength);
    return radial(o, strength > 0 ? 1 + strength : 1 / (1 - strength));
  },
  Swirl: (o, w, h) =>
    pass(
      `
    let origin=vec2f(arg(0),arg(1));
    let d=vec2f(p)-origin;
    let dist=length(d);
    if(dist<arg(2)){
      let t=1.0-dist/arg(2);
      let a=arg(3)*t*t;
      let q=d*cos(a)+vec2f(-d.y,d.x)*sin(a);
      c=interpolateAt(origin+q).rgb;
    }`,
      ...center(o, w, h),
      Math.max(w, h) * Number(o.radius),
      radians(o.angle),
    ),
  Wave: (o) =>
    pass(
      `
    let drive=select(vec2f(p.yx),vec2f(f32(p.x+p.y)),arg(6)>0.0);
    let phase=drive*vec2f(arg(0),arg(1))+vec2f(arg(2),arg(3));
    let offset=sin(phase)*vec2f(arg(4),arg(5));
    c=bilinear(vec2f(p)+offset).rgb;`,
      Number(o.frequencyX),
      Number(o.frequencyY),
      Number(o.phaseX),
      Number(o.phaseY),
      Number(o.amplitudeX),
      Number(o.amplitudeY),
      o.diagonal ? 1 : 0,
    ),
  "Lens distortion": (o, w, h, frame) => {
    const k1 = Number(o.k1),
      k2 = Number(o.k2);
    // A folded lens amplifies subpixel error near the turning point.
    // These coefficients keep the radial derivative above 0.55.
    if (k2 < 0 || (k1 < 0 && k2 < k1 * k1)) return foldedLens(o, w, h, frame);
    return remap(
      `
      let k1=arg(0);let k2=arg(1);let zoom=arg(2);
      let origin=(res-1.0)*0.5;
      let norm=2.0/max(res.x,res.y);
      let d=(vec2f(p)-origin)*norm/zoom;
      let dist=length(d);
      var lo=0.0;var hi=1000.0;var r=dist;
      for(var n=0;n<12;n++){
        let r2=r*r; let r4=r2*r2;
        let f=r*(1.0+k1*r2+k2*r4)-dist;
        if(abs(f)<1e-6){break;}
        if(f>0.0){hi=r;}else{lo=r;}
        let next=r-f/(1.0+3.0*k1*r2+5.0*k2*r4);
        r=select((lo+hi)*0.5,next,next>lo && next<hi);
      }
      let q=origin+d*(r/max(dist,1e-12))/norm;
      let edge=min(q,res-1.0-q);
      let visible=clamp(min(edge.x,edge.y)+1.0,0.0,1.0);
      c=warpAt(q,true).rgb*visible;`,
      k1,
      k2,
      Number(o.zoom),
    );
  },
  Stretch: (o, w, h) =>
    pass(
      `
    let origin=vec2f(arg(0),arg(1));
    let q=origin+(vec2f(p)-origin)*vec2f(arg(2),arg(3));
    c=select(bilinear(q).rgb,vec3f(0),any(q<vec2f(0))||any(q>=res));`,
      ...center(o, w, h),
      1 / Number(o.scaleX),
      1 / Number(o.scaleY),
    ),
  Ripple: (o, w, h) => {
    const [cx, cy] = center(o, w, h).map(Math.fround);
    // Large phases can turn an f32 rounding error into a visible shift.
    const farthest = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy));
    if ((2 * Math.PI * farthest * Number(o.amplitude)) / Number(o.wavelength) > 16384) return null;
    // The one-pixel central disk is unwarped. Avoid ambiguous subpixel
    // centers where rounding across its edge changes a whole sample.
    for (const x of [Math.floor(cx), Math.ceil(cx)]) {
      for (const y of [Math.floor(cy), Math.ceil(cy)]) {
        const distance = Math.hypot(x - cx, y - cy);
        if (distance !== 1 && Math.abs(distance - 1) < 1e-4) return null;
      }
    }
    return ripple(o, w, h, 0);
  },
  "Scanline Warp": (o, _w, _h, frame) => {
    const phase = radians(o.phase) + frame * 0.2;
    // At high frame counts one f32 phase increment can visibly move a row.
    const maxPhase = Math.abs(phase) + 2 * Math.PI * Number(o.frequency);
    if (maxPhase * Number(o.amplitude) > 16384) return null;
    return pass(
      `
    let offset=arg(0)*sin(f32(p.y)*arg(1)*6.28318530718/res.y+arg(2));
    let x=f32(p.x)+offset;
    let q=vec2i(i32(floor(x)),p.y);
    c=mix(sampleAt(q).rgb,sampleAt(q+vec2i(1,0)).rgb,fract(x));`,
      Number(o.amplitude),
      Number(o.frequency),
      phase,
    );
  },
  "Rhythmic Wobble": (o, _w, _h, frame) => {
    const phase = frame * Number(o.frequency) * 0.14;
    const x = phase + 0.37,
      y = phase + 1.91,
      turn = phase + 2.73;
    const angle = (Math.sin(turn) + Math.cos(turn * 1.87) * 0.45) * radians(o.rotation);
    return remap(
      `
      let origin=(res-1.0)*0.5;
      let d=(vec2f(p)-origin)/arg(0);
      let q=vec2f(origin.x+d.x*arg(1)-d.y*arg(2)+arg(3),origin.y+d.x*arg(2)+d.y*arg(1)+arg(4));
      c=warpAt(q,true).rgb;`,
      1 + Math.sin(phase + 4.12) * Number(o.zoomJitter),
      Math.cos(angle),
      Math.sin(angle),
      (Math.sin(x) + Math.sin(x * 2.31) * 0.35) * Number(o.amountX),
      (Math.cos(y) + Math.sin(y * 1.73) * 0.35) * Number(o.amountY),
    );
  },
  Möbius: (o, w, h) => {
    // Keep cz+d away from its pole across the entire picture.
    const c = Math.hypot(Number(o.cRe), Number(o.cIm));
    const d = Math.hypot(Number(o.dRe), Number(o.dIm));
    if (d - (c * Math.hypot(w, h)) / Math.min(w, h) < 0.1) return null;
    return remap(
      `
    let scale=min(res.x,res.y)*0.5;
    let origin=res*0.5;
    let z=(vec2f(p)-origin)/scale;
    let iz=vec2f(-z.y,z.x);
    let num=z*arg(0)+iz*arg(1)+vec2f(arg(2),arg(3));
    let den=z*arg(4)+iz*arg(5)+vec2f(arg(6),arg(7));
    let point=vec2f(dot(num,den),dot(num,vec2f(-den.y,den.x)))/max(dot(den,den),1e-8);
    c=warpAt(clamp(point*scale+origin,vec2f(0),res-1.0),false).rgb;`,
      ...[o.aRe, o.aIm, o.bRe, o.bIm, o.cRe, o.cIm, o.dRe, o.dIm].map(Number),
    );
  },
  Transform: (o) => {
    // Empty can create transparent pixels, outside the opaque compute path.
    const edges = ["Mirror", "Repeat", "Stretch"].indexOf(String(o.edges));
    if (edges < 0) return null;
    return pass(
      `
      let angle=-radians(arg(0));
      let d=pos-res*(0.5+vec2f(arg(1),arg(2)));
      let q=d*cos(angle)+vec2f(-d.y,d.x)*sin(angle);
      var uv=q/(res*max(vec2f(0.001),arg(3)*vec2f(arg(4),arg(5))))+0.5;
      if(arg(6)==0.0){uv=1.0-abs(fract(uv*0.5)*2.0-1.0);}
      if(arg(6)==1.0){uv=fract(uv);}
      c=bilinear(uv*res-0.5).rgb;`,
      Number(o.angle),
      Number(o.panX),
      Number(o.panY),
      Number(o.zoom),
      Number(o.scaleX),
      Number(o.scaleY),
      edges,
    );
  },
  "Polar Transform": (o, w, h) => {
    // Nearest can choose a different texel at a floating-point half tie.
    if (o.interpolation !== "BILINEAR") return null;
    return remap(
      `
      let origin=vec2f(arg(0),arg(1));
      let tau=6.28318530718;let angle=arg(2);let radius=arg(3);
      if(arg(4)>0.0){
        let uv=vec2f(p)/max(vec2f(1),res-1.0);
        let theta=uv.x*tau+angle;
        c=warpAt(origin+vec2f(cos(theta),sin(theta))*uv.y*radius,true).rgb;
      }else{
        let d=vec2f(p)-origin;
        let r=length(d);
        var theta=0.0;
        if(r>0.0){
          theta=atan2(d.y,d.x)-angle;
          if(theta<0.0){theta+=tau;}
          // Keep an exact seam at the first column even after atan rounding.
          if(theta>=tau-0.000002||theta<0.000002){theta=0.0;}
        }
        c=select(warpAt(vec2f(theta/tau,r/radius)*(res-1.0),true).rgb,vec3f(0),r>radius);
      }`,
      ...center(o, w, h),
      radians(o.angle),
      Math.max(1, Math.min(w, h) * 0.5),
      +(o.mode === "POLAR_TO_RECT"),
    );
  },
  Displace: (o, w, h, frame) => {
    if (o.warpSource === "BLURRED") return blurredDisplace(o, w, h, frame);
    if (o.warpSource !== "RAW" || !["X", "Y", "BOTH"].includes(String(o.direction))) return null;
    return remap(
      `
      let offset=(0.2126*c.r+0.7152*c.g+0.0722*c.b-0.5)*arg(0);
      c=warpAt(vec2f(p)+offset*vec2f(arg(1),arg(2)),false).rgb;`,
      Number(o.strength),
      +(o.direction !== "Y"),
      +(o.direction !== "X"),
    );
  },
  "Displacement Map XY": (o, w, h) => {
    const radius = Number(o.blurRadius);
    if (!Number.isInteger(radius) || radius < 0 || radius > 20) return null;
    const channels = [Number(o.channelX), Number(o.channelY)];
    if (channels.some((v) => !Number.isInteger(v) || v < 0 || v > 2)) return null;
    const args = [Number(o.strength), ...channels, radius];
    const warp = `
      let offset=(vec2f(map[u32(arg(1))],map[u32(arg(2))])-0.5)*arg(0)*2.0;
      c=interpolateAt(vec2f(p)+offset).rgb;`;
    if (!radius) return [{ body: "let map=c;" + warp, args }];
    // The WebGL map uses a pair of RGBA8 passes. Quantize after each axis.
    const scratch = w * h * 4;
    return [
      {
        args,
        scratch,
        prepare: true,
        body: `
        let r=i32(arg(3));var sum=vec3f(0);
        for(var j=-r;j<=r;j++){sum+=sampleAt(p+vec2i(j,0)).rgb;}
        tmp[i]=pack4x8unorm(vec4f(sum/f32(2*r+1),1));`,
      },
      {
        args,
        scratch,
        body:
          `
        let r=i32(arg(3));var sum=vec3f(0);
        for(var j=-r;j<=r;j++){
          sum+=unpack4x8unorm(tmp[indexAt(vec2i(p.x,p.y+j))]).rgb;
        }
        let map=rounded(sum/f32(2*r+1));` + warp,
      },
    ];
  },
  "Wallpaper Tiling": (o, w, h) => {
    const group = ["P1", "P2", "PMM", "P4M"].indexOf(String(o.group));
    if (group < 0) return null;
    return pass(
      `
      let d=vec2f(p)-vec2f(arg(0),arg(1));
      let q=d*cos(arg(2))+vec2f(-d.y,d.x)*sin(arg(2));
      let s=arg(3);
      var tile=fract(q/(2.0*s))*2.0*s;
      if(arg(4)==0.0){tile=fract(q/s)*s;}
      else if(arg(4)==1.0){
        tile.y=fract(q.y/s)*s;
        if(tile.x>=s){tile=vec2f(2.0*s,s)-tile;}
      }else{
        tile=s-abs(tile-s);
        if(arg(4)==3.0 && tile.y>tile.x){tile=tile.yx;}
      }
      c=bilinear(tile*(res/s)).rgb;`,
      ...center(o, w, h),
      radians(o.angle),
      Math.max(4, Number(o.cellSize)),
      group,
    );
  },
  Zigzag: (o) => {
    const angle = radians(o.angle);
    return pass(
      `
      let d=vec2f(p);
      let normal=d.x*arg(1)-d.y*arg(0);
      let along=d.x*arg(0)+d.y*arg(1);
      let spacing=arg(2);let amplitude=arg(3);let period=2.0*spacing;
      let saw=1.0-abs(fract(along/period)*2.0-1.0);
      let bent=normal+saw*amplitude-amplitude*0.5;
      let offset=bent-floor(bent/spacing+0.5)*spacing;
      let reach=(1.0-lum(c))*spacing*0.4;
      let slope=amplitude/spacing;
      let span=sqrt(1.0+slope*slope);
      var ink=0.0;
      for(var line=-3;line<=3;line++){
        let d=offset+f32(line)*spacing;
        ink+=max(0.0,min(reach,d+span*0.5)-max(-reach,d-span*0.5));
      }
      c=vec3f(1.0-min(1.0,ink/span));`,
      Math.cos(angle),
      Math.sin(angle),
      Number(o.lineSpacing),
      Number(o.amplitude),
    );
  },
};
