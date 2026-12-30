import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";

// XDoG uses three scalar planes for luma, horizontal blur and fine blur.
// Coarse blur replaces luma, then the raw and joined ink masks reuse
// the first two planes. Match the RGBA8 rounding of both GL masks.
const helpers = `
fn value(j:u32) -> f32 { return bitcast<f32>(tmp[j]); }
`;
const mask = `
fn inkAt(j:u32) -> f32 { return unpack4x8unorm(tmp[j]).r; }
`;
const legacy = `
fn brightness(q:vec2i)->f32 { return lum(sampleAt(q).rgb)*255.0; }
fn legacyInk(q:vec2i)->f32 {
  let tc=brightness(q+vec2i(0,1));
  let bc=brightness(q-vec2i(0,1));
  let ml=brightness(q-vec2i(1,0));
  let mr=brightness(q+vec2i(1,0));
  if (arg(0)==2.0) {
    return smoothstep(arg(1),arg(1)+8.0,abs(ml+mr+tc+bc-4.0*brightness(q)));
  }
  let tl=brightness(q+vec2i(-1, 1)); let tr=brightness(q+vec2i(1, 1));
  let bl=brightness(q+vec2i(-1,-1)); let br=brightness(q+vec2i(1,-1));
  let gx=(tr+2.0*mr+br)-(tl+2.0*ml+bl);
  let gy=(bl+2.0*bc+br)-(tl+2.0*tc+tr);
  return smoothstep(arg(1),arg(1)+12.0,length(vec2f(gx,gy)));
}
`;

// Match the GL contour walk in bottom-up coordinates. Look up each
// gradient tap separately so a contour can follow a clamped image edge.
function joinInk(suppression: number, scratch: number): Pass {
  return {
    args: [suppression],
    scratch,
    prepare: true,
    extra:
      helpers +
      mask +
      `
fn along(q:vec2i)->vec2f {
  let n=2u*u32(params[3]);
  let x=value(n+indexAt(q+vec2i(1,0)))-value(n+indexAt(q-vec2i(1,0)));
  let y=value(n+indexAt(q-vec2i(0,1)))-value(n+indexAt(q+vec2i(0,1)));
  let magnitude=length(vec2f(x,y));
  if(magnitude>0.004){return vec2f(-y,x)/magnitude;}
  return vec2f(0);
}
`,
    body: `
  let here=inkAt(i);
  var total=here;
  let tangent=along(p);
  for(var side=-1;side<=1;side+=2){
    var offset=vec2f(0.5);
    var last=tangent*f32(side);
    for(var k=0;k<5;k++){
      offset+=last;
      let cell=p+vec2i(floor(offset))*vec2i(1,-1);
      total+=inkAt(indexAt(cell));
      if(k==4){break;}
      let following=along(cell);
      if(any(following!=vec2f(0))){
        last=select(following,-following,dot(following,last)<0.0);
      }
    }
  }
  let joined=smoothstep(0.22,0.62,total/11.0);
  let clean=mix(here,joined,arg(0));
  tmp[u32(params[3])+i]=pack4x8unorm(vec4f(clean));`,
  };
}

function kernel(sigma: number) {
  const r = Math.max(1, Math.min(16, Math.ceil(sigma * 3)));
  const weights = Array.from({ length: 2 * r + 1 }, (_, j) =>
    Math.exp(-((j - r) * (j - r)) / (2 * sigma * sigma)),
  );
  const sum = weights.reduce((x, y) => x + y, 0);
  return [r, ...weights.map((v) => Math.fround(v) / sum)];
}

export function anime(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const mode = ["XDOG", "SOBEL", "LAPLACIAN"].indexOf(String(o.source));
  const sigma = Number(o.sigma),
    scale = Number(o.scaleRatio);
  const width = Number(o.lineWidth);
  const suppression = Number(o.textureSuppression);
  if (
    !(suppression >= 0 && suppression <= 1) ||
    mode < 0 ||
    sigma < 0.5 ||
    sigma > 4 ||
    scale < 1.2 ||
    scale > 4 ||
    width < 0.1 ||
    width > 4 ||
    !Array.isArray(o.lineColor) ||
    o.lineColor.length < 3 ||
    !Array.isArray(o.bgColor) ||
    o.bgColor.length < 3
  )
    return null;
  // Legacy operators still use the fine blur to guide the cleanup.
  const needsFine = mode === 0 || suppression > 0;
  const n = w * h,
    scratch = n * (needsFine ? 12 : 4);
  const passes: Pass[] = [];
  if (needsFine) {
    passes.push({
      args: [],
      scratch,
      prepare: true,
      half: true,
      body: "tmp[i] = bitcast<u32>(asHalf(vec4f(lum(c))).x);",
    });
    const scales = mode === 0 ? [sigma, sigma * scale] : [sigma];
    for (const [k, blur] of scales.entries()) {
      const weights = kernel(blur);
      for (const across of [true, false]) {
        passes.push({
          args: [across ? 0 : n, across ? n : k === 0 ? 2 * n : 0, +across, ...weights],
          scratch,
          prepare: true,
          half: true,
          extra: helpers,
          body: `
  let axis = select(vec2i(0,-1),vec2i(1,0),arg(2)>0.0);
  let r = i32(arg(3));
  var sum = 0.0;
  for (var j=-r; j<=r; j++) {
    sum += value(u32(arg(0))+indexAt(p+j*axis))*arg(4u+u32(j+r));
  }
  tmp[u32(arg(1))+i] = bitcast<u32>(asHalf(vec4f(sum)).x);`,
        });
      }
    }
  }
  if (mode === 0) {
    passes.push({
      args: [(70 - Number(o.threshold)) / 1024, Number(o.lineSoftness), suppression],
      scratch,
      prepare: true,
      extra: helpers,
      body: `
  let n = u32(params[3]);
  let diff = value(2u*n+i)-value(i);
  let ink = clamp(-tanh(arg(1)*(diff-arg(0))),0.0,1.0);
  let structural=smoothstep(0.006,0.055,abs(diff));
  let raw=ink*mix(1.0,structural,arg(2));
  tmp[i] = pack4x8unorm(vec4f(raw));`,
    });
  } else {
    passes.push({
      args: [mode, Number(o.threshold)],
      scratch,
      prepare: true,
      extra: legacy,
      body: "tmp[i] = pack4x8unorm(vec4f(legacyInk(p)));",
    });
  }
  if (suppression > 0) passes.push(joinInk(suppression, scratch));
  passes.push({
    args: [
      Math.ceil(width - 1),
      Math.max(0.35, width - 0.65),
      ...o.lineColor.slice(0, 3).map((v) => v / 255),
      ...o.bgColor.slice(0, 3).map((v) => v / 255),
      Number(o.colorTrace),
      +(o.renderMode === "OVERLAY"),
      Number(o.overlayMix),
      suppression > 0 ? n : 0,
    ],
    scratch,
    native: true,
    extra: mask,
    body: `
  let r = i32(arg(0));
  var ink = 0.0;
  for (var y=-r; y<=r; y++) {
    for (var x=-r; x<=r; x++) {
      let offset = vec2i(x,y);
      if (length(vec2f(offset)) <= arg(1)) {
        ink = max(ink,inkAt(u32(arg(11))+indexAt(p+offset)));
      }
    }
  }
  let traced = clamp(mix(vec3f(lum(c)),c,1.6),vec3f(0),vec3f(1))*0.34;
  let line = mix(triple(2),traced,arg(8));
  let overlay = arg(9)>0.0;
  c = mix(select(triple(5),c,overlay),line,ink*select(1.0,arg(10),overlay));`,
  });
  return passes;
}
