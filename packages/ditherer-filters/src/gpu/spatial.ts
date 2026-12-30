import { gaussian } from "./half";
import { blurTexture } from "./gaussianTextures";
import type { Pass } from "./device";
import { kernels } from "../filters/convolve";
import { CA_FS } from "../filters/chromaticAberration";
import { screenMaterial } from "./fixedMaterials";
import { postPalette } from "./palette";
import { parseCssColorRgb } from "../filters/halftoneGL";
import { sigmaForRadius } from "../filters/opticalConvolutionContracts";
import type { FilterOptionValues } from "../filters/types";

function blur(name: string, o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const bloom = name === "Bloom",
    sharp = name === "Sharpen";
  if (bloom && o.thresholdMode !== "ABSOLUTE") return null;
  const r = Math.round(Number(o.radius));
  const sigma = bloom ? sigmaForRadius(r * 2) : sharp ? sigmaForRadius(r) : Number(o.sigma);
  if ((bloom || sharp) && (!Number.isFinite(r) || r < 1 || r > (bloom ? 30 : 20))) return null;
  if (!Number.isFinite(sigma) || sigma < 0.5 || sigma > 20) return null;
  const threshold = Number(o.threshold ?? 0),
    strength = Number(o.strength ?? 0);
  if (!sharp) return [blurTexture(w, h, sigma, bloom ? { threshold, strength } : undefined)];
  // A tiny blur difference can flip Sharpen's gate, changing entire
  // channels near the threshold. Keep thresholded sharpening on WebGL.
  if (threshold !== 0) return null;
  return [
    ...gaussian(w * h, sigma, r, "source"),
    {
      args: [strength],
      body: `
  let src255 = c*255.0;
  let delta = src255-getFloat(i).rgb*255.0;
  c = floor(src255+delta*arg(0)+0.5)/255.0;`,
    },
  ];
}

function halftone(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const side = Number(o.size),
    multiple = Number(o.sizeMultiplier),
    bg = parseCssColorRgb(String(o.background));
  if (!bg || !Number.isInteger(side) || side < 1 || side > 512) return null;
  const nx = Math.ceil(w / side),
    ny = Math.ceil(h / side);
  const nearest = (o.palette as { name?: string })?.name === "nearest";
  // Custom palettes match the finished dots. Their size is never quantized.
  const levels = nearest ? Math.max(1, Number(o.levels) | 0) : 256;
  if (levels > 256) return null;
  const args = [
    side,
    multiple,
    Number(o.offset),
    o.squareDots ? 1 : 0,
    levels > 1 ? levels - 1 : 255,
    nx,
    ny,
    Math.min(4, Math.max(0, Math.ceil(multiple * 0.5 + 0.7 / side - 0.5))),
    ...bg,
  ];
  const palette = nearest ? null : postPalette(o.palette, args.length);
  if (!nearest && !palette) return null;
  // Match the native byte attachment before the dot pass scales cell values.
  const scratch = nx * ny * 4;
  return [
    {
      args,
      scratch,
      count: nx * ny,
      prepare: true,
      body: `
 let cell=vec2i(i32(i)%i32(arg(5)),i32(i)/i32(arg(5)))*i32(arg(0));
 let extent=min(size-cell,vec2i(i32(arg(0))));
 let steps=min(extent,vec2i(32));
 var avg=vec3f(0);
 for(var y=0;y<steps.y;y++){for(var x=0;x<steps.x;x++){
 // The GL texture counts from the bottom. At an integer texel boundary
 // (e.g. every 64-pixel cell) its nearest row is the one just above it.
 let at=vec2f(cell)+(vec2f(f32(x),f32(y))+0.5)*(vec2f(extent)/vec2f(steps));
 let q=vec2i(i32(at.x),i32(ceil(at.y))-1);
 let tap=sampleAt(q).rgb;
 if(params[2]>0.0){avg+=light(tap);}else{avg+=round(tap*255.0);}
 }}
 let count=steps.x*steps.y;
 if(params[2]>0.0){
  avg=floor(screen(avg/f32(count))*arg(4)+0.5)/arg(4);
 }else{
  let divisor=255*count;
  avg=vec3f((vec3i(avg)*i32(arg(4))+divisor/2)/divisor)/arg(4);
 }
 tmp[i]=pack4x8unorm(vec4f(avg,1));`,
    },
    {
      args: palette ? [...args, ...palette.args] : args,
      extra: palette?.extra ?? "",
      scratch,
      native: true,
      body:
        `
 let s=arg(0);let reach=i32(arg(7));
 for(var ch=0;ch<3;ch++){
 let theta=f32(ch+1)*2.09439510239;
 let center=pos-s*arg(2)*vec2f(cos(theta),sin(theta));
 let block=vec2i(floor(center/s));
 var left=1.0;
 for(var y=-reach;y<=reach;y++){for(var x=-reach;x<=reach;x++){
 let at=block+vec2i(x,y);
 if(any(at<vec2i(0))||any(at>=vec2i(i32(arg(5)),i32(arg(6))))){continue;}
 let radius=unpack4x8unorm(tmp[u32(at.y*i32(arg(5))+at.x)])[ch]*s*0.5*arg(1);
 let d=abs(center-(vec2f(at)+0.5)*s);
 let mark=select(1.0-smoothstep(radius-0.7,radius+0.7,length(d)),clamp(radius-max(d.x,d.y)+0.5,0.0,1.0),arg(3)>0.0);
 left*=1.0-mark*min(1.0,radius*2.0);
 }}
 c[ch]=1.0-(1.0-arg(8u+u32(ch)))*left;
 }` + (palette?.body ?? ""),
    },
  ];
}

// Match WebGL's linear texture sampling. A one-byte interpolation tie
// can change a whole 8×8 block if JPEG compression follows this step.
const aberration = screenMaterial(CA_FS, true, (o) => {
  const angle = (Number(o.angle) * Math.PI) / 180;
  return {
    u_mode: +(o.mode === "INDEPENDENT"),
    u_strength: Number(o.strength),
    u_dx: Math.cos(angle),
    u_dy: Math.sin(angle),
    u_radial: +!!o.radial,
    u_rOffset: [Number(o.rOffsetX), Number(o.rOffsetY)],
    u_gOffset: [Number(o.gOffsetX), Number(o.gOffsetY)],
    u_bOffset: [Number(o.bOffsetX), Number(o.bOffsetY)],
    u_levels: 256,
  };
});

export function spatial(
  name: string,
  o: FilterOptionValues,
  w: number,
  h: number,
  frame: number,
): Pass[] | null {
  const pass = (body: string, ...args: number[]) => [{ body, args }];
  const num = (...keys: string[]) => keys.map((key) => Number(o[key]));
  const color = (key: string) => (o[key] as number[]).slice(0, 3).map((v) => v / 255);
  const angle = (Number(o.angle) * Math.PI) / 180;
  switch (name) {
    case "Gaussian Blur":
    case "Bloom":
    case "Sharpen":
      return blur(name, o, w, h);
    case "Halftone":
      return halftone(o, w, h);
    case "Flip":
      return pass(
        "c=sampleAt(select(p,size-1-p,vec2<bool>(arg(0)>0.0,arg(1)>0.0))).rgb;",
        +(o.mode !== "VERTICAL"),
        +(o.mode !== "HORIZONTAL"),
      );
    case "Mirror":
      return pass(
        `
 let center=vec2f(arg(0),arg(1));var q=vec2f(p);
 if(arg(2)>0.0){
 let d=q-center;let a=atan2(d.y,d.x);let slice=6.28318530718/arg(2);
 let b=fract(a/slice)*slice;let t=min(b,slice-b);
 q=center+length(d)*vec2f(cos(t),sin(t));
 }else{
 if(arg(3)>0.0&&q.x>center.x){q.x=floor(2.0*center.x-q.x+0.5);}
 if(arg(4)>0.0&&q.y>center.y){q.y=floor(2.0*center.y-q.y+0.5);}
 }
 c=bilinear(q).rgb;`,
        w * (0.5 + Number(o.offsetX) * 0.5) - 0.5,
        h * (0.5 + Number(o.offsetY) * 0.5) - 0.5,
        o.mode === "KALEIDOSCOPE" ? Number(o.segments) : 0,
        +(o.mode !== "VERTICAL"),
        +(o.mode !== "HORIZONTAL"),
      );
    case "Vignette":
      return pass(
        `
 let q=pos-res*0.5;
 let dist=select(length(q)/length(res)*2.8284271,length(q/res)*2.0,arg(3)>0.0);
 c*=1.0-smoothstep(arg(1)-arg(2),arg(1)+arg(2),dist)*arg(0);`,
        ...num("strength", "radius", "softness"),
        +(o.shape === "ELLIPSE"),
      );
    case "Pixelate": {
      const nx = Math.max(1, Math.floor(w * Number(o.scaleXOverride || o.scale)));
      const ny = Math.max(1, Math.floor(h * Number(o.scaleYOverride || o.scale)));
      if (nx > w || ny > h) return null;
      // Use the same integer cell boundaries as the WebGL renderer.
      const grid = [nx, ny];
      const palette = postPalette(o.palette, grid.length);
      if (!palette) return null;
      const count = nx * ny;
      const reuse = count * 2 <= w * h;
      const lookup = "p*vec2i(i32(arg(0)),i32(arg(1)))/size";
      const cell = reuse ? "vec2i(i32(i)%down.x,i32(i)/down.x)" : lookup;
      // Sample and match only once per block when at least two pixels share
      // it. Near full size the second dispatch and scratch buffer cost more.
      const mean = {
        args: [...grid, ...palette.args],
        extra: palette.extra,
        body: `
 let down=vec2i(i32(arg(0)),i32(arg(1)));
 let cell=vec2f(${cell});
 var total=vec3f(0);
 for(var y=0;y<8;y++){for(var x=0;x<8;x++){
 let q=vec2i((cell+(vec2f(f32(x),f32(y))+0.5)/8.0)*(res/vec2f(down)));
 total+=working(sampleAt(q).rgb);
 }}
 c=shown(total/64.0);
 ${palette.body}`,
      };
      if (!reuse) return [{ ...mean, native: true }];
      const scratch = count * 4;
      return [
        {
          ...mean,
          prepare: true,
          scratch,
          count,
          body: mean.body + "tmp[i]=pack4x8unorm(vec4f(c,1));",
        },
        {
          args: grid,
          prepare: true,
          scratch,
          body: `
 let cell=${lookup};
 dst[i]=tmp[u32(cell.y*i32(arg(0))+cell.x)];`,
        },
      ];
    }
    case "Channel Mixer":
      return pass(
        "c=vec3f(dot(c,triple(0)),dot(c,triple(3)),dot(c,triple(6)));",
        ...num("rr", "rg", "rb", "gr", "gg", "gb", "br", "bg", "bb"),
      );
    case "Duotone":
      return pass(
        `
 let l=lum(c);let shadow=pow(max(0.0,1.0-l),max(0.25,arg(9)));
 let glow=0.72*pow(max(0.0,4.0*l*(1.0-l)),max(0.25,arg(10)));
 c=mix(mix(triple(6),triple(3),glow),triple(0),shadow);`,
        ...color("shadowColor"),
        ...color("highlightColor"),
        ...color("paperColor"),
        ...num("shadowCurve", "highlightCurve"),
      );
    case "Gradient Map":
      return pass(
        `
 let l=lum(c)*2.0;
 c=mix(c,select(mix(triple(0),triple(3),l),mix(triple(3),triple(6),l-1.0),l>=1.0),arg(9));`,
        ...color("color1"),
        ...color("color2"),
        ...color("color3"),
        Number(o.mix),
      );
    case "Solarize":
      return pass(
        `
 let t=clamp(arg(0),0.01,0.99);let band=0.5*min(t,1.0-t);
 let reflected=max(vec3f(0),t-(c-t)*(t/(1.0-t)));
 c=mix(c,reflected,arg(1)*smoothstep(vec3f(t-band),vec3f(t+band),c));`,
        Number(o.threshold) / 255,
        Number(o.strength),
      );
    case "Convolve":
    case "Emboss": {
      const emboss = name === "Emboss";
      const kernel = kernels[o.kernel as keyof typeof kernels];
      if (!emboss && !kernel?.matrix) return null;
      const weights = emboss
        ? Array.from(
            { length: 9 },
            (_, i) => ((i % 3) - 1) * Math.cos(angle) - (Math.floor(i / 3) - 1) * Math.sin(angle),
          )
        : kernel.matrix.flat();
      return pass(
        `
 let side=i32(arg(0));var v=vec3f(0);
 for(var j=0;j<side*side;j++){
 let q=vec2i(j%side,j/side)-side/2;
 let s=sampleAt(p+select(q*vec2i(1,-1),q,arg(1)>0.0)).rgb;
 v+=select(working(s),s,arg(1)>0.0)*arg(u32(j)+3u);
 }
 c=select(shown(clamp(v,vec3f(0),vec3f(1))),mix(v+128.0/255.0,c,arg(2)),arg(1)>0.0);`,
        emboss ? 3 : kernel.width,
        +emboss,
        Number(o.blend ?? 0),
        ...weights.map((v) => (v ?? 0) * Number(o.strength)),
      );
    }
    case "Median Filter": {
      const r = Number(o.radius);
      if (!Number.isInteger(r) || r < 1 || r > 8) return null;
      const offsets: number[] = [];
      for (let y = -r; y <= r; y++)
        for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r) offsets.push(x, y);
      return pass(
        `
 var m=vec3f(0);
 for(var bit=128;bit>0;bit=bit/2){
 let next=m+f32(bit);var below=vec3i(0);
 for(var j=0u;j<u32(arg(0));j++){
 let q=vec2i(i32(arg(2u+2u*j)),i32(arg(3u+2u*j)));
 below+=select(vec3i(0),vec3i(1),round(sampleAt(p+q).rgb*255.0)<next);
 }
 m=select(m,next,below<=vec3i(i32(arg(0))/2));
 }
 c=select(c,m/255.0,abs(c*255.0-m)>=vec3f(arg(1)+0.5));`,
        offsets.length / 2,
        Number(o.threshold),
        ...offsets,
      );
    }
    case "Rotate": {
      const t = (-(Number(o.angle) + Number(o.spinPerFrame) * frame) * Math.PI) / 180;
      return pass(
        `
 let d=pos-res*0.5;
 let q=(res-1.0)*0.5+d.x*vec2f(arg(0),arg(1))+d.y*vec2f(-arg(1),arg(0));
 let edge=min(q,res-1.0-q);
 // At a double tie, normalization in the GL sampler can move both
 // eight-bit weights one step. Keep both fractions within two float
 // epsilons of the tie (256 * 2 / 2^23 in weight units per pixel).
 let frac=fract(q)*256.0;
 let nearest=round(frac);
 let tie=abs(frac-nearest)>=vec2f(0.5)-res/16384.0;
 let weights=select(nearest,frac,all(tie))/256.0;
 let pixel=filtered(interpolate(vec2i(floor(q)),weights));
 c=mix(triple(2),pixel.rgb,clamp(min(edge.x,edge.y)+1.0,0.0,1.0));`,
        Math.cos(t),
        Math.sin(t),
        ...color("bgColor"),
      );
    }
    case "Chromatic aberration":
      return aberration(o, w, h, frame);
    case "Channel separation": {
      if (o.aOpacity !== 1 || o.aOffsetX || o.aOffsetY) return null;
      return pass(
        `
 for(var ch=0u;ch<3u;ch++){
 let v=triple(ch*3u);let q=vec2f(p)+v.xy;
 c[ch]=bilinear(q)[ch]*v.z;
 if(any(q>=res)){c[ch]=0.0;}
 }`,
        ...["r", "g", "b"].flatMap((ch) => [
          ...num(ch + "OffsetX", ch + "OffsetY"),
          Number(o[ch + "Opacity"] ?? 1),
        ]),
      );
    }
    default:
      return null;
  }
}
