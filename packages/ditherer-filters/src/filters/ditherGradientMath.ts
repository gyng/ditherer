import type { FilterOptionValues } from "./types";

// The palette is chosen *after* byte conversion. A different fused multiply
// at 127.5 can turn black into white. Both GPU paths use the same fixed-point
// arithmetic here, with 22 fractional bits for tones and 30 for the axis.
const unit = 1 << 22;
const tone = (x: number) => Math.round(x * unit);
const axis = (x: number) => Math.fround(Math.round(x * (1 << 30)));

export function gradientProjection(angle: number, w: number, h: number) {
  const rad = (angle * Math.PI) / 180;
  const cosA = Math.cos(rad),
    sinA = Math.sin(rad);
  // Measured from the centers of the pixels, so opposite angles mirror each other.
  const minProj = Math.min(0, w * cosA) + Math.min(0, h * sinA) - (cosA + sinA) / 2;
  const range = Math.abs(w * cosA) + Math.abs(h * sinA) || 1;
  return { cosA, sinA, minProj, range };
}

export function gradientArgs(o: FilterOptionValues, w: number, h: number) {
  const { cosA, sinA, minProj, range } = gradientProjection(Number(o.angle), w, h);
  const dreamy = o.style === "DREAMY";
  const influence = Number(o.sourceInfluence);
  const detail = Number(o.detailInfluence);
  const tint = Number(o.sourceColorMix);
  const haze = 0.12 + influence * 0.1;
  const rgb = (color: unknown) =>
    [0, 1, 2].map((i) => tone(Number((color as number[])?.[i]) / 255));
  return [
    axis(cosA / range),
    axis(sinA / range),
    axis(-minProj / range),
    tone(influence * (dreamy ? 0.65 : 1)),
    tone(dreamy ? 0.12 : 0),
    tone(Number(o.amount)),
    tone(dreamy ? 0.55 : 1),
    tone(detail * (dreamy ? 1 : 2)),
    +dreamy,
    tone(detail * 1.4),
    tone(tint * 0.55),
    tone(tint * 0.45),
    ...rgb(o.color1),
    ...rgb(o.color2),
    ...[0.35, 0.22, 0.5].map((c) => tone(haze * c)),
  ];
}

// Split a product into 11-bit halves so intermediate values fit in i32.
// Luma and its four-neighbor difference stay exact in byte-weight units
// (2126 R + 7152 G + 722 B) until scaled to the same range as the axis.
export function gradientMath(language: "glsl" | "wgsl") {
  const gl = language === "glsl";
  const val = gl ? "int" : "let";
  const fn = (name: string, args: string[]) =>
    gl
      ? "int " + name + "(" + args.map((x) => "int " + x).join(",") + ")"
      : "fn " + name + "(" + args.map((x) => x + ":i32").join(",") + ")->i32";
  return `
${gl ? "uniform int u_args[21]; int param(int k){return u_args[k];}" : "fn param(k:i32)->i32{return i32(arg(u32(k)));}"}
${fn("mulQ", ["a", "b"])}{
  ${val} ah=a>>11; ${val} al=a&2047;
  ${val} bh=b>>11; ${val} bl=b&2047;
  return ah*bh+((ah*bl+bh*al+((al*bl)>>11)+1024)>>11);
}
${fn("toneAt", ["x", "y", "center", "edge"])}{
  ${val} t=(x*param(0)+y*param(1)+param(2)+128)>>8;
  ${val} bright=mulQ(center,${tone(unit / 2550000)});
  ${val} mixWeight=param(3);
  return clamp(t+mulQ(bright-t,mixWeight)+mulQ(edge,param(4)),0,${unit});
}
${fn("detailAt", ["center", "neighbors"])}{
  return min(${unit},mulQ(abs(4*center-neighbors),${tone(unit / 3400000)}));
}
${fn("biasAt", ["rank", "edge"])}{
  ${val} threshold=(rank*2-15)*${unit / 32};
  return mulQ(mulQ(threshold,param(5)),param(6)+mulQ(edge,param(7)));
}
${fn("gradientByte", ["channel", "original", "t", "edge", "bias"])}{
  ${val} a=param(12+channel);
  ${val} paint=a+mulQ(param(15+channel)-a,t);
  ${gl ? "int result;" : "var result:i32;"}
  if(param(8)>0){
    ${val} tint=param(10)+mulQ(edge,param(11));
    ${val} value=(original*${unit}+127)/255;
    result=paint+mulQ(value-paint,tint)+param(18+channel);
  }else{
    result=mulQ(paint-${unit / 2},${tone(1.15)}+mulQ(edge,param(9)))+${unit / 2};
  }
  return (clamp(result+bias,0,${unit})*255+${unit / 2})>>22;
}`;
}
