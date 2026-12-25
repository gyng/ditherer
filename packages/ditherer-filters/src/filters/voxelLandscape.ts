import { COLOR, PALETTE, RANGE } from "../constants/controlTypes";
import { SURFACE, SURFACE_OPTION } from "../utils/shape";
import { defineFilter } from "./types";
import { nearest } from "../palettes/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { logFilterBackend } from "../utils/index";
import { renderGLSinglePass } from "../utils/glSinglePass";

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform sampler2D u_shape;
uniform float u_hasShape;
uniform float u_cellSize;
uniform float u_heightScale;
uniform float u_pitch;
uniform float u_yaw;
uniform float u_fog;
uniform float u_sunAngle;
uniform float u_waterLevel;
uniform vec3 u_skyColor;

vec2 cells;    // columns along each side
vec2 ground;   // size of the landscape, in the shape of the picture

float heightAt(vec2 cell) {
  vec3 c = texture(u_source, vec2(cell.x + 0.5, cells.y - cell.y - 0.5) / cells).rgb;
  float high = u_hasShape > 0.5
    ? texture(u_shape, vec2(cell.x + 0.5, cells.y - cell.y - 0.5) / cells).r
    : dot(c, vec3(0.2126, 0.7152, 0.0722));
  return max(u_waterLevel, high * u_heightScale);
}

void main() {
  vec2 screen = v_uv * 2.0 - 1.0;
  screen.x *= u_res.x / max(u_res.y, 1.0);
  cells = max(vec2(2.0), floor(u_res / u_cellSize));
  ground = u_res / max(u_res.x, u_res.y);
  float yaw = radians(u_yaw);
  float pitch = radians(u_pitch);
  vec3 target = vec3(ground.x * 0.5, u_heightScale * 0.35, ground.y * 0.5);
  vec3 ro = target + vec3(sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch)) * 1.1;
  vec3 forward = normalize(target - ro);
  vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, forward);
  vec3 rd = normalize(forward + right * screen.x * 0.6 + up * screen.y * 0.6);
  rd += vec3(lessThan(abs(rd), vec3(1e-5))) * 1e-5;

  // Into the box around the landscape, then from column to column. The faces hit
  // are exact, whatever the size of the columns.
  vec3 box = vec3(ground.x, max(u_heightScale, u_waterLevel), ground.y);
  vec3 toLow = -ro / rd, toHigh = (box - ro) / rd;
  vec3 enter = min(toLow, toHigh), leave = max(toLow, toHigh);
  float t = max(max(enter.x, enter.y), max(enter.z, 0.0));
  float tEnd = min(leave.x, min(leave.y, leave.z));
  vec3 normal = t == enter.x ? vec3(-sign(rd.x), 0.0, 0.0)
    : t == enter.z ? vec3(0.0, 0.0, -sign(rd.z)) : vec3(0.0, 1.0, 0.0);
  vec2 size = ground / cells;
  vec2 cell = clamp(floor((ro.xz + rd.xz * t) / size), vec2(0.0), cells - 1.0);
  bool found = false;
  float height = 0.0;
  if (t < tEnd) {
    for (int i = 0; i < 1024; i++) {
      height = heightAt(cell);
      if (ro.y + rd.y * t <= height) { found = true; break; }
      vec2 next = ((cell + step(0.0, rd.xz)) * size - ro.xz) / rd.xz;
      float tNext = min(next.x, next.y);
      if (rd.y < 0.0) {
        float tTop = (height - ro.y) / rd.y;
        if (tTop <= tNext) { t = tTop; normal = vec3(0.0, 1.0, 0.0); found = true; break; }
      }
      if (tNext >= tEnd) break;
      t = tNext;
      if (next.x < next.y) { cell.x += sign(rd.x); normal = vec3(-sign(rd.x), 0.0, 0.0); }
      else { cell.y += sign(rd.z); normal = vec3(0.0, 0.0, -sign(rd.z)); }
      if (any(lessThan(cell, vec2(0.0))) || any(greaterThanEqual(cell, cells))) break;
    }
  }
  if (!found) {
    float horizon = smoothstep(-0.5, 0.8, screen.y);
    fragColor = vec4((u_skyColor / 255.0) * mix(0.45, 1.25, horizon), 1.0);
    return;
  }

  vec3 hit = ro + rd * t;
  vec3 base = texture(u_source, vec2(cell.x + 0.5, cells.y - cell.y - 0.5) / cells).rgb;
  if (u_waterLevel > 0.0 && height <= u_waterLevel + 0.001) base = mix(base, vec3(0.08, 0.32, 0.48), 0.65);
  float sa = radians(u_sunAngle);
  vec3 light = normalize(vec3(cos(sa), 1.3, -sin(sa)));
  float diffuse = 0.42 + 0.75 * max(dot(normal, light), 0.0);
  // Outlines of the faces, fading where columns get as small as pixels.
  vec2 within = hit.xz / size - cell;
  vec2 across = min(within, 1.0 - within);
  float edge = normal.y > 0.5 ? min(across.x, across.y)
    : min(normal.x != 0.0 ? across.y : across.x, (height - hit.y) / size.x);
  float footprint = t * 1.2 / u_res.y / size.x;
  float line = 1.0 - smoothstep(0.02, 0.05 + footprint * 1.5, edge);
  vec3 rgb = base * diffuse * (1.0 - line * 0.4 * clamp(1.0 - footprint * 4.0, 0.0, 1.0));
  float fogMix = 1.0 - exp(-t * t * u_fog * 0.4);
  rgb = mix(rgb, u_skyColor / 255.0, clamp(fogMix, 0.0, 0.9));
  fragColor = vec4(clamp(rgb, 0.0, 1.0), 1.0);
}`;

export const optionTypes = {
  surface: SURFACE_OPTION,
  cellSize: {
    type: RANGE,
    range: [2, 64],
    step: 1,
    default: 12,
    desc: "Source-pixel block size used to build terrain columns",
  },
  heightScale: {
    type: RANGE,
    range: [0.05, 1],
    step: 0.05,
    default: 0.55,
    desc: "Maximum luminance-derived column height",
  },
  pitch: { type: RANGE, range: [10, 80], step: 1, default: 35, desc: "Virtual camera elevation" },
  yaw: {
    type: RANGE,
    range: [-180, 180],
    step: 1,
    default: 28,
    desc: "Virtual camera orbit around the landscape",
  },
  fog: { type: RANGE, range: [0, 2], step: 0.05, default: 0.35, desc: "Distance fog density" },
  sunAngle: {
    type: RANGE,
    range: [0, 360],
    step: 1,
    default: 135,
    desc: "Directional terrain light",
  },
  waterLevel: {
    type: RANGE,
    range: [0, 0.8],
    step: 0.02,
    default: 0,
    desc: "Optional blue floor that fills low terrain",
  },
  skyColor: { type: COLOR, default: [104, 146, 194], desc: "Sky and distance-fog color" },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};

export const defaults = {
  surface: SURFACE_OPTION.default,
  cellSize: optionTypes.cellSize.default,
  heightScale: optionTypes.heightScale.default,
  pitch: optionTypes.pitch.default,
  yaw: optionTypes.yaw.default,
  fog: optionTypes.fog.default,
  sunAngle: optionTypes.sunAngle.default,
  waterLevel: optionTypes.waterLevel.default,
  skyColor: optionTypes.skyColor.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const voxelLandscape = (input: HTMLCanvasElement | OffscreenCanvas, options = defaults) => {
  const W = input.width,
    H = input.height;
  const rendered = renderGLSinglePass({
    source: input,
    width: W,
    height: H,
    key: "voxelLandscape",
    fragmentShader: FS,
    shape: options.surface === SURFACE.SHAPE,
    uniformNames: [
      "u_cellSize",
      "u_heightScale",
      "u_pitch",
      "u_yaw",
      "u_fog",
      "u_sunAngle",
      "u_waterLevel",
      "u_skyColor",
    ],
    setUniforms: (gl, u) => {
      gl.uniform1f(u.u_cellSize, options.cellSize);
      gl.uniform1f(u.u_heightScale, options.heightScale);
      gl.uniform1f(u.u_pitch, options.pitch);
      gl.uniform1f(u.u_yaw, options.yaw);
      gl.uniform1f(u.u_fog, options.fog);
      gl.uniform1f(u.u_sunAngle, options.sunAngle);
      gl.uniform1f(u.u_waterLevel, options.waterLevel);
      gl.uniform3f(u.u_skyColor, options.skyColor[0], options.skyColor[1], options.skyColor[2]);
    },
  });
  if (!rendered) return input;
  const identity = paletteIsIdentity(options.palette);
  logFilterBackend(
    "Voxel Landscape",
    "WebGL2",
    `cell=${options.cellSize}${identity ? "" : "+palettePass"}`,
  );
  return identity
    ? rendered
    : (applyPalettePassToCanvas(rendered, W, H, options.palette) ?? rendered);
};

export default defineFilter({
  name: "Voxel Landscape",
  func: voxelLandscape,
  optionTypes,
  options: defaults,
  defaults,
  description: "Raycast source-colored voxel columns into a tiny image-derived landscape",
  requiresGL: true,
});
