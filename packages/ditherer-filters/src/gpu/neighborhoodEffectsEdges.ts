import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

function color(v: unknown) {
  return Array.isArray(v) && v.length >= 3 ? v.slice(0, 3).map((n) => Number(n) / 255) : [NaN];
}

// The source shaders compare gradients at different scales. Preserve their
// arithmetic and offsets, including Edge Trace's half-alpha signal on opaque input.
const sobel = (trace = false) => `
fn signal(q:vec2i) -> f32 {
  let tap = sampleAt(q);
  return ${trace ? "lum(tap.rgb*tap.a) + 0.5*tap.a" : "tap.r*0.2126 + tap.g*0.7152 + tap.b*0.0722"};
}
fn gradient(q:vec2i) -> vec2f {
  let tl=signal(q+vec2i(-1,-1)); let tc=signal(q+vec2i(0,-1)); let tr=signal(q+vec2i(1,-1));
  let ml=signal(q+vec2i(-1, 0));                             let mr=signal(q+vec2i(1, 0));
  let bl=signal(q+vec2i(-1, 1)); let bc=signal(q+vec2i(0, 1)); let br=signal(q+vec2i(1, 1));
  return vec2f((tr+2.0*mr+br)-(tl+2.0*ml+bl), (bl+2.0*bc+br)-(tl+2.0*tc+tr));
}
`;

const traceMask =
  sobel(true) +
  `
fn isEdge(q:vec2i) -> bool {
  if (any(q < vec2i(1)) || any(q >= dims()-1)) { return false; }
  let g = gradient(q);
  let mag = length(g)*255.0;
  let tolerance = 0.0005;
  if (abs(mag-arg(0)) < tolerance) { uncertain(); }
  if (mag < arg(0)) { return false; }
  var angle = atan2(g.y,g.x);
  if (angle < 0.0) { angle += 3.14159265; }
  let degrees = angle*57.2957795;
  var axis = vec2i(1,0);
  if (degrees >= 22.5 && degrees < 157.5) {
    axis = select(vec2i(1,1),vec2i(0,1),degrees >= 67.5);
    if (degrees >= 112.5) { axis = vec2i(-1,1); }
  }
  let before = length(gradient(q-axis))*255.0;
  let after = length(gradient(q+axis))*255.0;
  // GL breaks ties in one direction. Rounding a nearly equal pair the
  // other way can shift a whole line. Only a possible maximum matters.
  if (abs(mag-max(before,after)) < tolerance) { uncertain(); }
  return mag >= before && mag > after;
}
`;

const outlineMask = `
fn exceeds(tap:vec3f, q:vec2i) -> bool {
  let d = abs(tap-round(sampleAt(q).rgb*255.0));
  return d.r+d.g+d.b > 3.0*arg(0);
}
fn isEdge(q:vec2i) -> bool {
  let tap = round(sampleAt(q).rgb*255.0);
  return exceeds(tap,q+vec2i(-1,0)) || exceeds(tap,q+vec2i(1,0)) ||
         exceeds(tap,q+vec2i(0,-1)) || exceeds(tap,q+vec2i(0,1));
}
`;

// A wide line needs the distance to the closest detected edge. Cache the
// edge mask per source pixel so each Sobel test runs just once.
function outlines(o: FilterOptionValues, w: number, h: number, trace: boolean): Pass[] | null {
  const width = Number(trace ? o.lineWidth : o.outlineWidth);
  if (width < 0.1 || width > (trace ? 3 : 4)) return null;
  const source = !trace || o.renderMode === "OVERLAY";
  const threshold = Number(trace ? o.threshold : o.mergeThreshold);
  if (threshold < (trace ? 10 : 0) || threshold > (trace ? 100 : 128)) return null;
  const args = [
    threshold,
    width,
    +source,
    trace && source ? Number(o.overlayMix) : 1,
    ...color(trace ? o.lineColor : o.outlineColor),
    ...(source ? [0, 0, 0] : color(o.bgColor)),
  ];
  const extra = trace ? traceMask : outlineMask;
  const render = `
  let base = select(triple(7), c, arg(2)>0.0);
  c = base + (triple(4)-base)*(coverage*arg(3));`;
  if (width <= 1)
    return [
      {
        args,
        extra,
        guard: trace,
        body: `let coverage = select(0.0,arg(1),isEdge(p));${render}`,
      },
    ];
  const scratch = w * h * 4;
  return [
    { args, scratch, extra, guard: trace, prepare: true, body: "tmp[i] = u32(isEdge(p));" },
    {
      args,
      scratch,
      body: `
  let r = i32(ceil(arg(1)))-1;
  var nearest = 99;
  for (var y=-r; y<=r; y++) {
    for (var x=-r; x<=r; x++) {
      let q = p + vec2i(x,y);
      if (any(q<vec2i(0)) || any(q>=size)) { continue; }
      if (tmp[indexAt(q)] != 0u) { nearest = min(nearest,x*x+y*y); }
    }
  }
  let coverage = clamp(arg(1)-sqrt(f32(nearest)),0.0,1.0);${render}`,
    },
  ];
}

function ink(o: FilterOptionValues, w: number, h: number, toon: boolean): Pass[] | null {
  const width = Number(toon ? o.lineWidth : o.edgeWidth);
  const levels = Number(o.levels);
  if (width < 0.1 || width > 4 || levels < 2 || levels > 16) return null;
  const r = Math.max(0, (toon ? Math.ceil(width) : Math.floor(width)) - 1);
  const args = [
    Number(o.edgeThreshold),
    levels,
    r,
    toon ? Math.max(1, Math.floor(width)) - 1 + 0.35 : 5,
    toon ? (width < 1 ? width : width % 1) : 1,
    ...color(toon ? o.lineColor : o.edgeColor),
  ];
  const extra =
    sobel() +
    `
fn isEdge(q:vec2i) -> bool {
  let mag = length(gradient(q))*255.0;
  // A single GL versus WGSL rounding bit could switch ink on or off.
  if (abs(mag-arg(0)) < 0.0005) { uncertain(); }
  return mag > arg(0);
}
`;
  const render =
    (toon
      ? `
  let step = 1.0/(arg(1)-1.0);
  c = floor(c/step+0.5)*step;`
      : `
  let step = 255.0/(arg(1)-1.0);
  c = floor(floor(c*255.0/step+0.5)*step+0.5)/255.0;`) +
    `
  if (mark) { c = mix(c,triple(5),${toon && width >= 1 ? "1.0" : "arg(4)"}); }
  ${toon && r ? "else if (ring) { c = mix(c,triple(5),arg(4)); }" : ""}`;
  if (!r) return [{ args, extra, guard: true, body: `let mark = isEdge(p);${render}` }];

  // Dilation near the edge evaluates Sobel *outside* the picture as well.
  // Its taps clamp individually, so the result can differ from the last row.
  const scratch = w * h * 4;
  return [
    { args, scratch, extra, guard: true, prepare: true, body: "tmp[i] = u32(isEdge(p));" },
    {
      args,
      scratch,
      extra,
      guard: true,
      body: `
  let r = i32(arg(2));
  var mark = false;
  ${toon ? "var ring = false;" : ""}
  for (var y=-r; y<=r && !mark; y++) {
    for (var x=-r; x<=r && !mark; x++) {
      let far = sqrt(f32(x*x+y*y));
      if (far > arg(3)${toon ? "+1.0" : ""}) { continue; }
      let q = p + vec2i(x,y);
      var hit = false;
      if (any(q<vec2i(0)) || any(q>=size)) { hit = isEdge(q); }
      else { hit = tmp[indexAt(q)] != 0u; }
      ${toon ? "ring = ring || hit; mark = hit && far <= arg(3);" : "mark = hit;"}
    }
  }${render}`,
    },
  ];
}

function glow(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const sigma = Number(o.glowRadius);
  if (sigma < 0 || sigma > 8) return null;
  const r = Math.ceil(sigma * 2);
  const args = [
    Number(o.threshold),
    r,
    ...color(o.backgroundColor),
    ...color(o.edgeColor),
    ...Array.from({ length: r + 1 }, (_, j) =>
      sigma ? Math.exp((-j * j) / (2 * sigma * sigma)) : 1,
    ),
  ];
  const scratch = 8 * w * h;
  const extra = `
fn signal(q:vec2i) -> f32 {
  let tap = sampleAt(q).rgb*255.0;
  return 0.2126*tap.r + 0.7152*tap.g + 0.0722*tap.b;
}
fn edgeAt(q:vec2i) -> f32 {
  if (any(q < vec2i(1)) || any(q >= dims()-1)) { return 0.0; }
  let tl=signal(q+vec2i(-1, 1)); let tc=signal(q+vec2i(0, 1)); let tr=signal(q+vec2i(1, 1));
  let ml=signal(q+vec2i(-1, 0));                             let mr=signal(q+vec2i(1, 0));
  let bl=signal(q+vec2i(-1,-1)); let bc=signal(q+vec2i(0,-1)); let br=signal(q+vec2i(1,-1));
  let gx = -tl - 2.0*ml - bl + tr + 2.0*mr + br;
  let gy = -tl - 2.0*tc - tr + bl + 2.0*bc + br;
  let mag = length(vec2f(gx,gy));
  return select(0.0,min(1.0,mag/255.0),mag>arg(0));
}
`;
  const composite = "c = triple(2) + (triple(5)-triple(2))*t;";
  if (r === 0) return [{ args, extra, body: `let t = round(edgeAt(p)*255.0)/255.0; ${composite}` }];
  const passes: Pass[] = [
    { args, scratch, extra, prepare: true, body: "tmp[i] = u32(round(edgeAt(p)*255.0));" },
  ];
  for (const horizontal of [true, false]) {
    passes.push({
      args,
      scratch,
      prepare: horizontal,
      body: `
  let n = u32(size.x*size.y);
  let r = i32(arg(1));
  var sum = 0.0;
  var weight = 0.0;
  for (var j=-r; j<=r; j++) {
    let k = arg(8u+u32(abs(j)));
    let q = p + vec2i(${horizontal ? "j,0" : "0,-j"});
    sum += f32(tmp[${horizontal ? "" : "n+"}indexAt(q)])*k;
    weight += k;
  }
  ${horizontal ? "tmp[n+i] = u32(round(sum/weight));" : `let t = max(f32(tmp[i]),sum/weight)/255.0; ${composite}`}`,
    });
  }
  return passes;
}

function contours(o: FilterOptionValues): Pass[] | null {
  const fill = ["LINES", "FILLED", "BOTH"].indexOf(String(o.fillMode));
  const levels = Math.round(Number(o.levels));
  const width = Number(o.lineWidth);
  if (fill < 0 || levels < 3 || levels > 30 || width < 0.1 || width > 4) return null;
  return [
    {
      args: [levels - 1, fill, width / 2, ...color(o.lineColor)],
      body: `
  let sourceLuma = lum(c);
  let scaled = clamp(sourceLuma,0.0,1.0)*arg(0);
  let band = floor(floor(scaled+0.5)*255.0/arg(0)+0.5)/255.0;
  let chroma = c - sourceLuma;
  var scale = 1.0;
  for (var j=0; j<3; j++) {
    if (chroma[j]>0.0) { scale = min(scale,(1.0-band)/chroma[j]); }
    if (chroma[j]<0.0) { scale = min(scale,band/(-chroma[j])); }
  }
  c = select(vec3f(1),vec3f(band)+chroma*scale,arg(1)>0.0);
  if (arg(1)!=1.0) {
    // Rebuild fwidth in GL quad order. The first row is at the bottom,
    // so an odd-height image has an unpaired top row.
    let sx = lum(sampleAt(vec2i(p.x^1,p.y)).rgb)*arg(0);
    let bottomY = size.y - 1 - p.y;
    let sy = lum(sampleAt(vec2i(p.x, size.y - 1 - (bottomY^1))).rgb)*arg(0);
    let gradientWidth = abs(sx-scaled) + abs(sy-scaled);
    if (gradientWidth>=1e-4) {
      let d = abs(fract(scaled)-0.5)/gradientWidth;
      c = mix(triple(3),c,smoothstep(max(0.0,arg(2)-0.5),arg(2)+0.5,d));
    }
  }`,
    },
  ];
}

export const edges = {
  "Edge Trace": (o: FilterOptionValues, w: number, h: number) => outlines(o, w, h, true),
  "Pixel Outline": (o: FilterOptionValues, w: number, h: number) => outlines(o, w, h, false),
  "Posterize Edges": (o: FilterOptionValues, w: number, h: number) => ink(o, w, h, false),
  Toon: (o: FilterOptionValues, w: number, h: number) => ink(o, w, h, true),
  "Edge Glow": glow,
  "Contour Lines": contours,
};
