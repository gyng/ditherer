import { COLOR, PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter } from "./types";
import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";
import { nearest } from "../palettes/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { logFilterBackend } from "../utils/index";
import { chainSlot } from "../utils/simulation";

export const DIORAMA_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform sampler2D u_history;
uniform vec2 u_res;
uniform float u_seed;
uniform float u_count;      // samples in the history, with this one
uniform int u_hasHistory;
uniform float u_aperture;
uniform float u_focus;
uniform float u_lightSize;
uniform float u_bounces;
uniform float u_roughness;
uniform float u_exposure;
uniform float u_yaw;
uniform float u_pitch;
uniform float u_objects;     // balls and cubes on the floor, in turn
uniform vec3 u_roomColor;

struct Hit { float t; vec3 p; vec3 n; vec2 uv; int material; };

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
vec2 rand2(vec2 seed) { return vec2(hash(seed), hash(seed + 37.19)); }

Hit noHit() { return Hit(1e9, vec3(0.0), vec3(0.0), vec2(0.0), -1); }

// Where object i stands: across, its radius or half its side, toward the camera, and its turn.
vec4 objectAt(int i) {
  if (i == 0) return vec4(-0.82, 0.20, 0.42, 0.0);
  if (i == 1) return vec4(0.84, 0.17, 0.38, 0.5);
  if (i == 2) return vec4(0.46, 0.11, 0.72, 0.0);
  if (i == 3) return vec4(-0.42, 0.10, 0.74, 1.0);
  if (i == 4) return vec4(1.12, 0.13, 0.80, 0.0);
  if (i == 5) return vec4(-1.12, 0.12, 0.85, 0.25);
  if (i == 6) return vec4(0.02, 0.08, 0.82, 0.0);
  return vec4(0.20, 0.06, 0.50, 0.8);
}

Hit traceObjects(vec3 ro, vec3 rd, Hit best) {
  for (int i = 0; i < 8; i++) {
    if (float(i) >= u_objects) break;
    vec4 at = objectAt(i);
    vec3 from = ro - vec3(at.x, at.y - 0.75, at.z);
    if (i == 0 || i == 2 || i == 4 || i == 6) {
      float b = dot(from, rd);
      float inside = b * b - dot(from, from) + at.y * at.y;
      if (inside <= 0.0) continue;
      float t = -b - sqrt(inside);
      if (t > 0.001 && t < best.t) {
        best = Hit(t, ro + rd * t, (from + rd * t) / at.y, vec2(0.0), 2);
      }
    } else {
      float c = cos(at.w), s = sin(at.w);
      vec3 o = vec3(c * from.x - s * from.z, from.y, s * from.x + c * from.z);
      vec3 d = vec3(c * rd.x - s * rd.z, rd.y, s * rd.x + c * rd.z);
      d += vec3(lessThan(abs(d), vec3(1e-5))) * 1e-4;
      vec3 a = (-vec3(at.y) - o) / d, z = (vec3(at.y) - o) / d;
      vec3 near = min(a, z), far = max(a, z);
      float t = max(near.x, max(near.y, near.z));
      if (t > 0.001 && t < min(far.x, min(far.y, far.z)) && t < best.t) {
        vec3 q = (o + d * t) / at.y * 0.5 + 0.5;
        vec3 n = t == near.x ? vec3(-sign(d.x), 0.0, 0.0)
          : t == near.y ? vec3(0.0, -sign(d.y), 0.0) : vec3(0.0, 0.0, -sign(d.z));
        // The picture stands upright on each side, and lies on the top.
        vec2 uv = n.x != 0.0 ? vec2(0.5 - n.x * (q.z - 0.5), q.y)
          : n.y != 0.0 ? vec2(q.x, 1.0 - q.z) : vec2(0.5 + n.z * (q.x - 0.5), q.y);
        best = Hit(t, ro + rd * t, vec3(c * n.x + s * n.z, n.y, c * n.z - s * n.x), uv, 3);
      }
    }
  }
  return best;
}

Hit traceScene(vec3 ro, vec3 rd) {
  Hit best = noHit();
  // As large as fits on the wall in the shape of the source.
  vec2 frame = u_res * min(0.92 / u_res.x, 0.58 / u_res.y);
  float t;
  vec3 p;

  if (abs(rd.z) > 0.0001) {
    t = -ro.z / rd.z;
    p = ro + rd * t;
    if (t > 0.001 && abs(p.x) < frame.x && abs(p.y) < frame.y && t < best.t) {
      best = Hit(t, p, vec3(0,0,1), p.xy / frame * 0.5 + 0.5, 1);
    }
    t = (-0.18 - ro.z) / rd.z;
    p = ro + rd * t;
    if (t > 0.001 && abs(p.x) < 1.35 && p.y > -0.75 && p.y < 1.05 && t < best.t) {
      best = Hit(t, p, vec3(0,0,1), p.xy, 0);
    }
  }
  if (abs(rd.y) > 0.0001) {
    t = (-0.75 - ro.y) / rd.y;
    p = ro + rd * t;
    if (t > 0.001 && abs(p.x) < 1.35 && p.z > -0.2 && p.z < 2.2 && t < best.t) {
      best = Hit(t, p, vec3(0,1,0), p.xz, 0);
    }
    t = (1.05 - ro.y) / rd.y;
    p = ro + rd * t;
    if (t > 0.001 && abs(p.x) < 1.35 && p.z > -0.2 && p.z < 2.2 && t < best.t) {
      best = Hit(t, p, vec3(0,-1,0), p.xz, 0);
    }
  }
  if (abs(rd.x) > 0.0001) {
    t = (-1.35 - ro.x) / rd.x;
    p = ro + rd * t;
    if (t > 0.001 && p.y > -0.75 && p.y < 1.05 && p.z > -0.2 && p.z < 2.2 && t < best.t) {
      best = Hit(t, p, vec3(1,0,0), p.yz, 0);
    }
    t = (1.35 - ro.x) / rd.x;
    p = ro + rd * t;
    if (t > 0.001 && p.y > -0.75 && p.y < 1.05 && p.z > -0.2 && p.z < 2.2 && t < best.t) {
      best = Hit(t, p, vec3(-1,0,0), p.yz, 0);
    }
  }
  return traceObjects(ro, rd, best);
}

vec3 materialAt(Hit hit) {
  if (hit.material == 2) return vec3(0.75);
  if (hit.material == 1 || hit.material == 3) return texture(u_source, hit.uv).rgb;
  float checker = mod(floor(hit.p.x * 4.0) + floor(hit.p.z * 4.0), 2.0);
  return (u_roomColor / 255.0) * mix(0.78, 1.05, checker * step(abs(hit.n.y), 0.9));
}

void main() {
  vec2 seed = floor(v_uv * u_res) + vec2(u_seed * 17.0, u_seed * 43.0);
  vec2 jitter = rand2(seed) - 0.5;
  vec2 screen = ((v_uv * u_res + jitter) / u_res) * 2.0 - 1.0;
  screen.x *= u_res.x / max(u_res.y, 1.0);

  // Around the middle of the picture. The options keep it inside the room.
  float yaw = radians(u_yaw), pitch = radians(u_pitch);
  float back = 2.15 * cos(pitch) - 0.02 * sin(pitch);
  vec3 camera = vec3(sin(yaw) * back, 0.02 * cos(pitch) + 2.15 * sin(pitch), cos(yaw) * back);
  vec3 target = vec3(0.0, 0.0, 0.0);
  vec3 forward = normalize(target - camera);
  vec3 right = normalize(cross(forward, vec3(0,1,0)));
  vec3 up = cross(right, forward);
  vec3 pinholeRay = normalize(forward + right * screen.x * 0.64 + up * screen.y * 0.64);
  float focusT = u_focus / max(0.01, dot(pinholeRay, forward));
  vec3 focusPoint = camera + pinholeRay * focusT;
  vec2 lens = (rand2(seed + 91.7) - 0.5) * u_aperture;
  vec3 ro = camera + right * lens.x + up * lens.y;
  vec3 rd = normalize(focusPoint - ro);

  Hit hit = traceScene(ro, rd);
  // The balls are mirrors, so show what they reflect, and one ball in another.
  float shine = 1.0, glint = 0.0;
  for (int i = 0; i < 2; i++) {
    if (hit.material != 2) break;
    vec2 blur = (rand2(seed + 733.9 + float(i) * 51.7) - 0.5) * u_roughness * 0.15;
    rd = normalize(reflect(rd, hit.n) + vec3(blur, 0.0));
    glint += shine * pow(max(dot(rd, normalize(vec3(0.0, 0.92, 0.55) - hit.p)), 0.0), 220.0);
    shine *= 0.85;
    ro = hit.p + hit.n * 0.003;
    hit = traceScene(ro, rd);
  }
  vec3 sampleColor = vec3(0.015, 0.02, 0.035);
  if (hit.material >= 0) {
    vec3 base = materialAt(hit);
    vec2 lightJitter = (rand2(seed + 203.1) - 0.5) * u_lightSize;
    vec3 lightPos = vec3(lightJitter.x, 0.92, 0.55 + lightJitter.y);
    vec3 toLight = lightPos - hit.p;
    float lightDistance = length(toLight);
    vec3 lightDir = toLight / max(lightDistance, 0.001);
    Hit blocker = traceScene(hit.p + hit.n * 0.003, lightDir);
    float visible = blocker.t < lightDistance ? 0.08 : 1.0;
    float direct = max(dot(hit.n, lightDir), 0.0) * visible;
    sampleColor = base * (0.12 + direct * 1.45);

    if (u_bounces > 1.5) {
      vec2 bounceJitter = rand2(seed + 401.3) - 0.5;
      vec3 reflected = normalize(reflect(rd, hit.n) + vec3(bounceJitter * u_roughness, 0.0));
      Hit bounce = traceScene(hit.p + hit.n * 0.004, reflected);
      if (bounce.material >= 0) sampleColor += materialAt(bounce) * max(dot(bounce.n, -reflected), 0.0) * 0.32;
    }
  }
  sampleColor = sampleColor * shine + glint * 1.5;
  sampleColor = vec3(1.0) - exp(-sampleColor * u_exposure);

  vec3 history = texture(u_history, v_uv).rgb;
  float weight = u_hasHistory == 1 ? 1.0 / u_count : 1.0;
  // The history has 8 bits, so a small step would be rounded away and the average
  // would stop short of the true color. Rounding by chance keeps it right.
  float rounding = (hash(seed + 577.3) - 0.5) / 255.0;
  fragColor = vec4(mix(history, sampleColor, weight) + rounding, 1.0);
}`;

export const optionTypes = {
  aperture: {
    type: RANGE,
    range: [0, 0.12],
    step: 0.005,
    default: 0.018,
    desc: "Lens aperture for stochastic depth of field",
  },
  focus: {
    type: RANGE,
    range: [1.2, 3],
    step: 0.05,
    default: 2.15,
    desc: "Focus distance from the camera",
  },
  lightSize: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.45,
    desc: "Area-light size controlling soft-shadow spread",
  },
  bounces: {
    type: RANGE,
    range: [1, 2],
    step: 1,
    default: 2,
    desc: "Path depth: direct light only or one reflected bounce",
  },
  roughness: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.28,
    desc: "Spread of reflected secondary rays",
  },
  exposure: {
    type: RANGE,
    range: [0.25, 3],
    step: 0.05,
    default: 1.35,
    desc: "Tone-mapped scene exposure",
  },
  maxFrames: {
    type: RANGE,
    range: [4, 256],
    step: 4,
    default: 96,
    desc: "Progressive samples accumulated before switching to a rolling average",
  },
  roomColor: {
    type: COLOR,
    default: [126, 111, 105],
    desc: "Material color of the diorama walls and floor",
  },
  objects: {
    type: RANGE,
    label: "Balls and cubes",
    range: [0, 8],
    step: 1,
    default: 0,
    desc: "How many stand on the floor. The balls are mirrors, and the cubes wear the picture",
  },
  yaw: {
    type: RANGE,
    range: [-35, 35],
    step: 1,
    default: 0,
    desc: "Moves the camera around the scene. Drag over the picture with the right mouse button",
  },
  pitch: {
    type: RANGE,
    range: [-15, 25],
    step: 1,
    default: 0,
    desc: "Moves the camera up or down around the scene. Drag over the picture with the right mouse button",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};

export const defaults = {
  aperture: optionTypes.aperture.default,
  focus: optionTypes.focus.default,
  lightSize: optionTypes.lightSize.default,
  bounces: optionTypes.bounces.default,
  roughness: optionTypes.roughness.default,
  exposure: optionTypes.exposure.default,
  maxFrames: optionTypes.maxFrames.default,
  roomColor: optionTypes.roomColor.default,
  objects: optionTypes.objects.default,
  yaw: optionTypes.yaw.default,
  pitch: optionTypes.pitch.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type DioramaOptions = typeof defaults & {
  _frameIndex?: number;
  _hasVideoInput?: boolean;
  _prevOutput?: Uint8ClampedArray | null;
};

// How many samples the history of each place in the chain holds, and of which scene.
const accumulated = new Map<number, { scene: string; samples: number }>();
// A video changes with each frame, so only the last few belong together.
const VIDEO_SAMPLES = 6;

// Both renderers accumulate the same samples. A failed frame or an
// unpresented comparison must never change the next sample's weight.
export function dioramaSample(options: DioramaOptions, slot: number, haveHistory: boolean) {
  const {
    aperture,
    focus,
    lightSize,
    bounces,
    roughness,
    exposure,
    roomColor,
    yaw,
    pitch,
    objects,
  } = options;
  const scene = [
    aperture,
    focus,
    lightSize,
    bounces,
    roughness,
    exposure,
    yaw,
    pitch,
    objects,
    ...roomColor,
  ].join();
  const before = accumulated.get(slot);
  const samples = haveHistory && before?.scene === scene ? before.samples + 1 : 1;
  return {
    count: Math.min(samples, options._hasVideoInput ? VIDEO_SAMPLES : options.maxFrames),
    commit() {
      accumulated.set(slot, { scene, samples });
    },
  };
}

let program: Program | null = null;
const getProgram = (gl: WebGL2RenderingContext): Program => {
  if (program) return program;
  program = linkProgram(gl, DIORAMA_FS, [
    "u_source",
    "u_history",
    "u_res",
    "u_seed",
    "u_count",
    "u_hasHistory",
    "u_aperture",
    "u_focus",
    "u_lightSize",
    "u_bounces",
    "u_roughness",
    "u_exposure",
    "u_yaw",
    "u_pitch",
    "u_objects",
    "u_roomColor",
  ] as const);
  return program;
};

const pathTracedDiorama = (
  input: HTMLCanvasElement | OffscreenCanvas,
  options: DioramaOptions = defaults,
) => {
  const W = input.width,
    H = input.height;
  const context = getGLCtx();
  if (!context) return input;
  const { gl, canvas } = context;
  const prog = getProgram(gl);
  const source = ensureTexture(gl, "pathTracedDiorama:source", W, H);
  const history = ensureTexture(gl, "pathTracedDiorama:history", W, H);
  uploadSourceTexture(gl, source, input);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const haveHistory =
    !!options._prevOutput &&
    options._prevOutput.length === W * H * 4 &&
    (options._frameIndex ?? 0) > 0;
  const { count, commit } = dioramaSample(options, chainSlot(options), haveHistory);
  if (haveHistory) {
    gl.bindTexture(gl.TEXTURE_2D, history.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, options._prevOutput!);
  }
  resizeGLCanvas(canvas, W, H);
  drawPass(
    gl,
    null,
    W,
    H,
    prog,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.uniform1i(prog.uniforms.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, haveHistory ? history.tex : source.tex);
      gl.uniform1i(prog.uniforms.u_history, 1);
      gl.uniform2f(prog.uniforms.u_res, W, H);
      gl.uniform1f(prog.uniforms.u_seed, (options._frameIndex ?? 0) % 509);
      gl.uniform1f(prog.uniforms.u_count, count);
      gl.uniform1i(prog.uniforms.u_hasHistory, haveHistory ? 1 : 0);
      gl.uniform1f(prog.uniforms.u_aperture, options.aperture);
      gl.uniform1f(prog.uniforms.u_focus, options.focus);
      gl.uniform1f(prog.uniforms.u_lightSize, options.lightSize);
      gl.uniform1f(prog.uniforms.u_bounces, options.bounces);
      gl.uniform1f(prog.uniforms.u_roughness, options.roughness);
      gl.uniform1f(prog.uniforms.u_exposure, options.exposure);
      gl.uniform1f(prog.uniforms.u_yaw, options.yaw ?? 0);
      gl.uniform1f(prog.uniforms.u_pitch, options.pitch ?? 0);
      gl.uniform1f(prog.uniforms.u_objects, options.objects ?? 0);
      gl.uniform3f(
        prog.uniforms.u_roomColor,
        options.roomColor[0],
        options.roomColor[1],
        options.roomColor[2],
      );
    },
    getQuadVAO(gl),
  );
  const rendered = readoutToCanvas(canvas, W, H);
  if (!rendered) return input;
  commit();
  const identity = paletteIsIdentity(options.palette);
  logFilterBackend(
    "Path-Traced Diorama",
    "WebGL2",
    `sample=${count}${identity ? "" : "+palettePass"}`,
  );
  return identity
    ? rendered
    : (applyPalettePassToCanvas(rendered, W, H, options.palette) ?? rendered);
};

export default defineFilter({
  history: { prevOutput: true },
  name: "Path-Traced Diorama",
  func: pathTracedDiorama,
  optionTypes,
  options: defaults,
  defaults,
  camera: { across: ["yaw", -1], down: ["pitch", 1] },
  description:
    "Progressively path-trace the source as a framed image inside a softly lit miniature room",
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 30,
  requiresGL: true,
});
