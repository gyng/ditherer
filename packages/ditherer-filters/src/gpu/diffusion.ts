import {
  atkinsonKernel,
  burkesKernel,
  falseFsKernel,
  fsKernel,
  jarvisKernel,
  sierra2kernel,
  sierra3kernel,
  sierraLiteKernel,
  stuckiKernel,
} from "../filters/errorDiffusing";
import type { FilterOptionValues } from "../filters/types";
import { srgbToLinearF, wasmIsLoaded } from "../utils/index";
import type { Pass } from "./device";

type Kernel = typeof fsKernel;
export const diffusionKernels = new Map<string, Kernel>([
  ["Floyd-Steinberg", fsKernel],
  ["False Floyd-Steinberg", falseFsKernel],
  ["Sierra", sierra3kernel],
  ["Sierra 2-row", sierra2kernel],
  ["Sierra lite", sierraLiteKernel],
  ["Atkinson", atkinsonKernel],
  ["Jarvis", jarvisKernel],
  ["Stucki", stuckiKernel],
  ["Burkes", burkesKernel],
]);

// Walk lines of equal x + stride*y. Every tap points strictly forward
// in this order. Read the contributing pixels in the order the row scan
// would have added their errors, starting at the top left.
function scan({ kernel, offset }: Kernel) {
  const taps = [];
  for (let y = kernel.length - 1; y >= 0; y--) {
    for (let x = kernel[y].length - 1; x >= 0; x--) {
      const weight = kernel[y][x];
      if (weight) taps.push({ dx: x + offset[0], dy: y + offset[1], weight: Math.fround(weight) });
    }
  }
  const stride = 1 - Math.min(...taps.map((t) => t.dx));
  const lag = Math.max(...taps.map((t) => t.dx + stride * t.dy));
  // Keep one more line than a tap can reach, so a lane writing this
  // line cannot overwrite an error another lane is still reading.
  const lines = 2 ** Math.ceil(Math.log2(lag + 1));
  const shares = taps
    .map(({ dx, dy, weight }) => {
      const bounds = [dy && `y>=${dy}`, dx > 0 && `x>=${dx}`, dx < 0 && `x<w-${-dx}`]
        .filter(Boolean)
        .join(" && ");
      const at = `((t-${dx + dy * stride})&${lines - 1})*h+y-${dy}`;
      // A share never exceeds a channel. Materializing that bound keeps
      // devices from fusing the multiply and add into a single rounding.
      return `if(${bounds}){v+=clamp(previous(${at})*${weight},vec3f(-255),vec3f(255));}`;
    })
    .join("\n");
  return { stride, lines, shares };
}

const bytes = Array.from({ length: 256 }, (_, i) => i);
const light = bytes.map(srgbToLinearF);

// With no error feedback the Hilbert walk has independent steps. Mirror
// the WASM f32 level quantizer, including its rounding on half steps.
export function independentLevels(o: FilterOptionValues): Pass[] | null {
  const palette = o.palette as { name?: string; options?: { levels?: number; colors?: unknown } };
  const levels = palette?.options?.levels ?? 2;
  if (
    o.errorStrength !== 0 ||
    palette?.name !== "nearest" ||
    palette.options?.colors ||
    !Number.isInteger(levels) ||
    levels < 2 ||
    levels > 256
  )
    return null;
  const step = Math.fround(255 / (levels - 1));
  const nearest = (n: number) => Math.floor(Math.fround(Math.fround(n) + 0.5));
  return [
    {
      args: bytes.map((v) => nearest(nearest(v / step) * step)),
      body: "for(var j=0;j<3;j++){c[j]=arg(u32(round(c[j]*255.0)))/255.0;}",
    },
  ];
}

export function diffusion(
  name: string,
  o: FilterOptionValues,
  width: number,
  height: number,
  linear: boolean,
  wasmAcceleration: boolean,
): Pass[] | null {
  const kernel = diffusionKernels.get(name);
  const vertical = o.scanOrder === "VERTICAL";
  const palette = o.palette as { name?: string; options?: { levels?: number; colors?: unknown } };
  if (
    !kernel ||
    o.serpentine !== false ||
    o.perceptual ||
    (!vertical && o.scanOrder !== "HORIZONTAL") ||
    !(o.temporalMode === "OFF" || (o.temporalMode === "BLEED" && o.temporalBleed === 0)) ||
    palette?.name !== "nearest" ||
    palette.options?.levels !== 2 ||
    palette.options.colors ||
    width * height > 2097152 ||
    Math.max(width, height) > 2048
  )
    return null;
  const { stride, lines, shares } = scan(kernel);
  // The WASM quantizer rounds each division and addition in f32.
  // Immediately below 127.5, (value/255)+0.5 already rounds to 1.
  const threshold = linear
    ? srgbToLinearF(127.5)
    : wasmAcceleration && wasmIsLoaded()
      ? 127.5 - 2 ** -17
      : 127.5;
  return [
    {
      group: true,
      scratch: 12 * (vertical ? width : height) * lines,
      args: [threshold, ...(linear ? light : bytes)],
      extra: `
 fn previous(at:i32)->vec3f {
   return bitcast<vec3f>(vec3u(tmp[at*3],tmp[at*3+1],tmp[at*3+2]));
 }`,
      body: `
 let w=size.${vertical ? "y" : "x"};
 let h=size.${vertical ? "x" : "y"};
 for(var t=0;t<w+${stride}*(h-1);t++){
   let top=max(0,(t+${stride}-w)/${stride});
   let bottom=min(t/${stride},h-1);
   for(var y=top+i32(i);y<=bottom;y+=256){
     let x=t-y*${stride};
     let pos=${vertical ? "x*size.x+y" : "y*size.x+x"};
     let s=src[pos];
     var v=vec3f(arg(1u+(s&255u)),arg(1u+((s>>8u)&255u)),arg(1u+((s>>16u)&255u)));
     ${shares}
     let bright=v>=vec3f(arg(0));
     var level=select(vec3f(0),vec3f(${linear ? 1 : 255}),bright);
     ${
       linear
         ? ""
         : `
     // sRGB rounds before clipping the byte. An out-of-range level
     // still contributes its unbounded residual to later pixels.
     level=select(level,vec3f(-255),v<vec3f(-127.5));
     level=select(level,vec3f(510),v>=vec3f(382.5));`
     }
     let error=bitcast<vec3u>(v-level);
     let at=((t&${lines - 1})*h+y)*3;
     tmp[at]=error.x;tmp[at+1]=error.y;tmp[at+2]=error.z;
     dst[pos]=(s&0xff000000u)|select(0u,255u,bright.r)|select(0u,65280u,bright.g)|select(0u,16711680u,bright.b);
   }
   storageBarrier();
 }`,
    },
  ];
}
