import { bilateral, diffuse, lens } from "./neighborhoodEffectsSmooth";
import { edges } from "./neighborhoodEffectsEdges";
import { anime } from "./neighborhoodEffectsAnime";
import { art } from "./neighborhoodEffectsArt";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

function morphology(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const r = Number(o.radius);
  if (!Number.isInteger(r) || r < 1 || r > 10) return null;
  const grow = o.mode === "DILATE" || o.mode === "CLOSE";
  const twice = o.mode === "OPEN" || o.mode === "CLOSE";
  if (!twice && !grow && o.mode !== "ERODE") return null;
  // Match GL's disk traversal so ties pick the same color. Open and Close
  // read back their first result from a separate packed RGBA8 plane.
  const passes: Pass[] = [];
  for (let k = 0; k < (twice ? 2 : 1); k++) {
    const prepare = twice && k === 0;
    passes.push({
      args: [r, grow === (k === 0) ? 1 : -1],
      ...(twice ? { scratch: w * h * 4 } : {}),
      prepare,
      body: `
  let r = i32(arg(0));
  var best = -2.0;
  for (var y = -r; y <= r; y++) {
    for (var x = -r; x <= r; x++) {
      if (x*x + y*y > r*r) { continue; }
      let q = p + vec2i(x,-y);
      let tap = ${k === 0 ? "sampleAt(q)" : "unpack4x8unorm(tmp[indexAt(q)])"}.rgb;
      let score = (0.2126*tap.r + 0.7152*tap.g + 0.0722*tap.b) * arg(1);
      if (score > best) { best = score; c = tap; }
    }
  }
  ${prepare ? "tmp[i] = pack4x8unorm(vec4f(c,alpha));" : ""}`,
    });
  }
  return passes;
}

// Explicit per-channel sums match the GL comparison on tied regions.
function kuwahara(o: FilterOptionValues): Pass[] | null {
  const r = Math.round(Number(o.radius));
  if (r < 1 || r > 16) return null;
  return [
    {
      args: [r],
      body: `
  let r = i32(arg(0));
  var best = 1e30;
  for (var j = 0; j < 4; j++) {
    let offset = vec2i(select(-r,0,j % 2 == 1), select(-r,0,j >= 2));
    let start = max(p+offset,vec2i(0));
    let end = min(p+offset+r,size-1);
    var sum = vec3f(0);
    var squares = vec3f(0);
    for (var y = start.y; y <= end.y; y++) {
      for (var x = start.x; x <= end.x; x++) {
        let tap = sampleAt(vec2i(x,y)).rgb*255.0;
        sum += tap; squares += tap*tap;
      }
    }
    let count = f32((1+end.x-start.x)*(1+end.y-start.y));
    let mean = sum/count;
    let v = squares/count - mean*mean;
    let variance = v.x + v.y + v.z;
    if (variance < best) { best = variance; c = floor(mean+0.5)/255.0; }
  }`,
    },
  ];
}

function relief(o: FilterOptionValues): Pass[] | null {
  const angle = (Number(o.lightAngle) * Math.PI) / 180;
  const mode = ["ORIGINAL", "GRAYSCALE", "TINT"].indexOf(String(o.baseColorMode));
  if (mode === -1 || !Array.isArray(o.tintColor) || o.tintColor.length < 3) return null;
  return [
    {
      args: [
        Math.cos(angle),
        -Math.sin(angle),
        0.85,
        Number(o.height),
        Number(o.specular),
        mode,
        ...o.tintColor.slice(0, 3).map((v) => v / 255),
      ],
      body: `
  let dx = lum(sampleAt(p+vec2i(1,0)).rgb) - lum(sampleAt(p-vec2i(1,0)).rgb);
  let dy = lum(sampleAt(p+vec2i(0,1)).rgb) - lum(sampleAt(p-vec2i(0,1)).rgb);
  let n = normalize(vec3f(-vec2f(dx,dy)*arg(3),1.0));
  let diffuse = max(0.0,dot(n,triple(0)));
  let specular = pow(diffuse,18.0)*arg(4);
  if (arg(5) == 1.0) { c = vec3f(lum(c)); }
  if (arg(5) == 2.0) { c = min(vec3f(1),triple(6)*(0.45+lum(c)*0.8)); }
  c = c*(0.35+diffuse*0.9) + specular;`,
    },
  ];
}

// Motion Blur integrates bilinear samples in linear light independently of the editor setting.
function motion(o: FilterOptionValues): Pass[] | null {
  const angle = (Number(o.angle) * Math.PI) / 180;
  const half = Math.floor(Number(o.length) / 2);
  if (half < 0 || half > 50) return null;
  return [
    {
      args: [Math.cos(angle), Math.sin(angle), half],
      body: `
  let direction = vec2f(arg(0),arg(1));
  let r = i32(arg(2));
  var sum = vec3f(0);
  for (var j = -r; j <= r; j++) {
    let offset = f32(j)*direction;
    sum += light(bilinear(vec2f(p)+offset).rgb);
  }
  c = screen(sum/f32(2*r+1));`,
    },
  ];
}

export const neighborhoodEffects: Record<
  string,
  (o: FilterOptionValues, w: number, h: number, frame: number) => Pass[] | null
> = {
  ...edges,
  ...art,
  "Anime Ink Lines": anime,
  "Anisotropic diffusion": diffuse,
  "Bilateral Blur": bilateral,
  "Dilate / Erode": morphology,
  Kuwahara: kuwahara,
  "Relief Map": relief,
  "Motion Blur": motion,
  Orton: (o, w, h) => lens("Orton", o, w, h),
  "Tilt Shift": (o, w, h) => lens("Tilt Shift", o, w, h),
  Halation: (o, w, h) => lens("Halation", o, w, h),
};
