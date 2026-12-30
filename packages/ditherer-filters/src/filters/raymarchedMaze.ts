import { COLOR, PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter } from "./types";
import { nearest } from "../palettes/index";
import { fragmentFilter } from "../utils/fragmentFilter";

export type MazeCell = { x: number; y: number };

const mazeHash = (cell: MazeCell, seed: number) => {
  const phase = (cell.x + seed) * 127.1 + (cell.y + seed) * 311.7;
  const value = Math.sin(phase) * 43758.5453;
  return value - Math.floor(value);
};

export const traceMazeSolution = (grid: number, seed: number): MazeCell[] => {
  const size = Math.max(1, Math.floor(grid));
  const route: MazeCell[] = [{ x: 0, y: 0 }];
  let cell = route[0];

  while (cell.x < size - 1 || cell.y < size - 1) {
    const opensEast = cell.y >= size - 1 || (cell.x < size - 1 && mazeHash(cell, seed) < 0.5);
    cell = opensEast ? { x: cell.x + 1, y: cell.y } : { x: cell.x, y: cell.y + 1 };
    route.push(cell);
  }

  return route;
};

/** How far along the route, starting over after the exit. A whole journey is at the exit. */
const mazeProgress = (journey: number, speed: number, frame: number) => {
  const gone = journey + frame * speed * 0.003;
  return gone > 0 && Number.isInteger(gone) ? 1 : gone - Math.floor(gone);
};

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;out vec4 fragColor;uniform sampler2D u_source;uniform vec2 u_res;uniform float u_grid;uniform float u_seed;uniform float u_journey;
uniform float u_wallHeight;uniform float u_fog;uniform float u_steps;uniform float u_yaw;uniform float u_pitch;uniform vec3 u_torchColor;
float hash(vec2 p){return fract(sin(dot(p+u_seed,vec2(127.1,311.7)))*43758.5453);}bool openEast(vec2 c){if(c.y>=u_grid-1.0)return true;if(c.x>=u_grid-1.0)return false;return hash(c)<0.5;}
bool openNorth(vec2 c){return !openEast(c);}// The position on the route. The heading turns over the last and first part of a
// step between two cells instead of at once.
vec2 stepFrom(vec2 c){return openEast(c)?vec2(1,0):vec2(0,1);}
vec2 routePosition(float progress,out vec2 heading){float total=max(1.0,2.0*u_grid-2.0);float target=clamp(progress,0.0,0.9999)*total;float leg=floor(target);float f=target-leg;
  vec2 c=vec2(0.0);vec2 next=stepFrom(c);vec2 before=next;for(int i=0;i<48;i++){if(float(i)>=leg)break;c+=next;before=next;next=stepFrom(c);}
  vec2 after=leg+1.0>=total?next:stepFrom(c+next);heading=normalize(next+(before-next)*0.5*(1.0-smoothstep(0.0,0.35,f))+(after-next)*0.5*smoothstep(0.65,1.0,f));return c+vec2(0.5)+next*f;}
// Looks up by u_pitch, then right by u_yaw, both in degrees.
vec3 looking(vec3 d) {
  float p = radians(u_pitch), y = radians(u_yaw);
  float up = d.y * cos(p) + d.z * sin(p), ahead = d.z * cos(p) - d.y * sin(p);
  return vec3(d.x * cos(y) + ahead * sin(y), up, ahead * cos(y) - d.x * sin(y));
}
void main(){vec2 heading;vec2 pos=routePosition(u_journey,heading);vec3 ro=vec3(pos.x,0.42,pos.y);
  vec2 screen=v_uv*2.0-1.0;screen.x*=u_res.x/max(u_res.y,1.0);vec3 forward=vec3(heading.x,0,heading.y);vec3 right=vec3(-heading.y,0,heading.x);vec3 to=looking(vec3(screen.x*0.72,screen.y*0.72,1.0));vec3 rd=normalize(forward*to.z+right*to.x+vec3(0,to.y,0));
  rd+=vec3(lessThan(abs(rd),vec3(1e-5)))*1e-5;
  // From cell to cell, so that the walls are met exactly.
  float slab=(rd.y>0.0?u_wallHeight-ro.y:-ro.y)/rd.y;float travel=slab;vec3 n=vec3(0,-sign(rd.y),0);vec2 c=floor(ro.xz);vec2 ahead=step(0.0,rd.xz);float count=clamp(u_steps,24.0,96.0);
  for(int i=0;i<96;i++){if(float(i)>=count)break;vec2 border=(c+ahead-ro.xz)/rd.xz;float t=min(border.x,border.y);if(t>=slab)break;bool open;
    if(border.x<border.y){open=ahead.x>0.5?c.x<u_grid-1.0&&openEast(c):c.x>0.0&&openEast(c-vec2(1,0));if(!open){travel=t;n=vec3(-sign(rd.x),0,0);break;}c.x+=sign(rd.x);}
    else{open=ahead.y>0.5?c.y<u_grid-1.0&&openNorth(c):c.y>0.0&&openNorth(c-vec2(0,1));if(!open){travel=t;n=vec3(0,0,-sign(rd.z));break;}c.y+=sign(rd.z);}}
  vec3 p=ro+rd*travel;vec3 exitPos=vec3(u_grid-0.35,0.5,u_grid-0.35);vec3 toExit=(exitPos-ro)/max(length(exitPos-ro),0.01);float beacon=0.025/max(0.015,dot(toExit,rd)>0.0?length(cross(toExit,rd)):1.0);
  // The picture upright on each wall, as high as the wall; mirrored where it repeats.
  float wide=u_wallHeight*u_res.x/u_res.y;vec2 wallUv=n.y!=0.0?p.xz*0.5:vec2((n.x!=0.0?-n.x*p.z:n.z*p.x)/wide,p.y/u_wallHeight);vec3 material=texture(u_source,abs(mod(wallUv+1.0,2.0)-1.0)).rgb;
  vec3 lightDir=normalize(ro-p);float diffuse=0.16+0.9*max(dot(n,lightDir),0.0);float attenuation=1.0/(1.0+travel*travel*0.12);float fogMix=1.0-exp(-travel*u_fog);
  vec3 rgb=material*diffuse*attenuation+(u_torchColor/255.0)*(0.08+beacon);rgb=mix(rgb,vec3(0.015,0.02,0.035),fogMix);fragColor=vec4(clamp(rgb,0.0,1.0),1.0);}`;
export const optionTypes = {
  grid: {
    type: RANGE,
    range: [6, 24],
    step: 1,
    default: 12,
    desc: "Maze width and height in cells",
  },
  seed: {
    type: RANGE,
    range: [0, 999],
    step: 1,
    default: 37,
    desc: "Deterministic binary-tree maze layout seed",
  },
  journey: {
    type: RANGE,
    range: [0, 1],
    step: 0.005,
    default: 0,
    desc: "Manual position along the guaranteed route to the exit",
  },
  speed: {
    type: RANGE,
    rate: true,
    range: [0, 3],
    step: 0.05,
    default: 0.45,
    desc: "Automatic movement along the solution route",
  },
  wallHeight: {
    type: RANGE,
    range: [0.5, 2],
    step: 0.05,
    default: 1.05,
    desc: "Height of the source-textured maze walls",
  },
  fog: {
    type: RANGE,
    range: [0, 0.4],
    step: 0.01,
    default: 0.08,
    desc: "Distance fog inside the maze",
  },
  steps: {
    type: RANGE,
    range: [24, 96],
    step: 8,
    default: 72,
    desc: "How many cells a ray may cross before it is lost in the dark",
  },
  torchColor: {
    type: COLOR,
    default: [255, 178, 96],
    desc: "Explorer torch and exit-beacon color",
  },
  yaw: {
    type: RANGE,
    range: [-180, 180],
    step: 1,
    default: 0,
    desc: "Turns the camera left or right. Drag over the picture with the right mouse button",
  },
  pitch: {
    type: RANGE,
    range: [-60, 60],
    step: 1,
    default: 0,
    desc: "Tilts the camera up or down. Drag over the picture with the right mouse button",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};
export const defaults = {
  grid: optionTypes.grid.default,
  seed: optionTypes.seed.default,
  journey: optionTypes.journey.default,
  speed: optionTypes.speed.default,
  wallHeight: optionTypes.wallHeight.default,
  fog: optionTypes.fog.default,
  steps: optionTypes.steps.default,
  torchColor: optionTypes.torchColor.default,
  yaw: optionTypes.yaw.default,
  pitch: optionTypes.pitch.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};
const raymarchedMaze = fragmentFilter({
  name: "Raymarched Maze",
  key: "raymarchedMaze",
  source: FS,
  defaults,
  smooth: true,
  uniforms: (options, frame) => ({
    u_grid: options.grid,
    u_seed: options.seed,
    u_journey: mazeProgress(options.journey, options.speed, frame),
    u_wallHeight: options.wallHeight,
    u_fog: options.fog,
    u_steps: options.steps,
    u_yaw: options.yaw ?? 0,
    u_pitch: options.pitch ?? 0,
    u_torchColor: [options.torchColor[0], options.torchColor[1], options.torchColor[2]],
  }),
  details: (options) => `${options.grid}x${options.grid}`,
});

export default defineFilter({
  name: "Raymarched Maze",
  func: raymarchedMaze,
  optionTypes,
  options: defaults,
  defaults,
  camera: { across: ["yaw", -1], down: ["pitch", 1] },
  description: "Navigate a connected procedural maze with source-textured walls and an exit beacon",
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 30,
  requiresGL: true,
});
