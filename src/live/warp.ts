import { toSurface, type Size, type Surface } from "./projection";
import { boundedSize, fitInto } from "./mixFrames";

const fragment = `#version 300 es
precision highp float;
in vec2 p;
out vec4 color;
uniform sampler2D programImage,deckA,deckB;
uniform mat3 inverseMap[6];
uniform vec4 crop[6],edges[6];
uniform vec2 polygon[72];
uniform int count,source[6],vertices[6];
void main(){
 vec3 c=vec3(0.);
 for(int i=0;i<6;i++){
  if(i>=count)break;
  vec3 q=inverseMap[i]*vec3(p,1.);
  vec2 uv=q.xy/q.z;
  if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))continue;
  vec2 t=crop[i].xy+uv*crop[i].zw;
  vec3 rgb=source[i]==1?texture(deckA,t).rgb:source[i]==2?texture(deckB,t).rgb:texture(programImage,t).rgb;
  bool masked=false;
  for(int j=0;j<12;j++){
   if(j>=vertices[i])break;
   vec2 a=polygon[i*12+j],b=polygon[i*12+(j+1)%max(vertices[i],1)];
   if((a.y>uv.y)!=(b.y>uv.y)&&uv.x<a.x+(uv.y-a.y)*(b.x-a.x)/(b.y-a.y))masked=!masked;
  }
  vec4 fade=clamp(vec4(uv,1.-uv)/max(edges[i],vec4(.000001)),0.,1.);
  c=masked?vec3(0.):rgb*fade.x*fade.y*fade.z*fade.w;
 }
 color=vec4(c,1.);
}`;
export type Sources = Record<Surface["source"], HTMLCanvasElement>;
export class Warp {
  readonly canvas = document.createElement("canvas");
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram | null = null;
  private configured: Surface[] | null = null;
  private images: WebGLTexture[] = [];
  private small = document.createElement("canvas");
  private lost = (event: Event) => {
    event.preventDefault();
    this.configured = null;
    this.program = null;
    this.images = [];
  };
  constructor() {
    const gl = this.canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false });
    if (!gl) throw new Error("Projection needs WebGL2. Turn off mapping for flat output.");
    this.gl = gl;
    this.canvas.addEventListener("webglcontextlost", this.lost);
  }
  get textures() {
    return this.images.length;
  }
  private init() {
    const gl = this.gl,
      p = gl.createProgram()!;
    try {
      for (const [kind, text] of [
        [
          gl.VERTEX_SHADER,
          `#version 300 es
 out vec2 p;
 void main(){vec2 a=vec2((gl_VertexID<<1)&2,gl_VertexID&2);p=vec2(a.x,1.-a.y);gl_Position=vec4(2.*a-1.,0.,1.);}`,
        ],
        [gl.FRAGMENT_SHADER, fragment],
      ] as const) {
        const shader = gl.createShader(kind)!;
        gl.shaderSource(shader, text);
        gl.compileShader(shader);
        gl.attachShader(p, shader);
        gl.deleteShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
          throw new Error(gl.getShaderInfoLog(shader) ?? "Projection shader unavailable");
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS))
        throw new Error(gl.getProgramInfoLog(p) ?? "Projection unavailable");
    } catch (e) {
      gl.deleteProgram(p);
      throw e;
    }
    gl.useProgram(p);
    for (const name of ["programImage", "deckA", "deckB"]) {
      const i = this.images.length;
      gl.uniform1i(gl.getUniformLocation(p, name), i);
      const image = gl.createTexture()!;
      this.images.push(image);
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, image);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    this.program = p;
  }
  draw(size: Size, list: Surface[], sources: Sources) {
    const gl = this.gl;
    if (gl.isContextLost()) throw new Error("Waiting for projection graphics to recover.");
    const { width, height } = boundedSize(size.width, size.height);
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    if (!this.program) this.init();
    const loc = (name: string) => gl.getUniformLocation(this.program!, name);
    const layers = list.filter((s) => s.on);
    const keys = ["program", "A", "B"] as const;
    keys.forEach((key, i) => {
      if (!layers.some((s) => s.source === key)) return;
      let img = sources[key];
      if (!img?.width) throw new Error("Cue deck " + key + " before projecting it.");
      if (Math.max(img.width, img.height) > 1920 || img.width * img.height > 2073600) {
        fitInto(this.small, img, boundedSize(img.width, img.height));
        img = this.small;
      }
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    });
    gl.viewport(0, 0, width, height);
    // The corner inverses and mask uniforms remain fixed between operator edits.
    if (list !== this.configured) {
      gl.uniform1i(loc("count"), layers.length);
      if (layers.length) {
        gl.uniform1iv(
          loc("source[0]"),
          layers.map((s) => keys.indexOf(s.source)),
        );
        gl.uniform4fv(
          loc("crop[0]"),
          layers.flatMap((s) => s.crop),
        );
        gl.uniform4fv(
          loc("edges[0]"),
          layers.flatMap((s) => s.edges),
        );
        gl.uniform1iv(
          loc("vertices[0]"),
          layers.map((s) => s.mask.length),
        );
        const polygon = new Float32Array(144);
        layers.forEach((s, i) => polygon.set(s.mask.flat(), i * 24));
        gl.uniform2fv(loc("polygon[0]"), polygon);
        gl.uniformMatrix3fv(
          loc("inverseMap[0]"),
          false,
          layers.flatMap((s) => {
            const m = toSurface(s.corners);
            return [0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => m[i]);
          }),
        );
      }
      this.configured = list;
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (
      gl.getError() !== gl.NO_ERROR ||
      gl.isContextLost() ||
      gl.drawingBufferWidth !== width ||
      gl.drawingBufferHeight !== height
    )
      throw new Error("Projection failed. Check WebGL or reduce output size.");
    return this.canvas;
  }
  dispose() {
    const gl = this.gl;
    this.canvas.removeEventListener("webglcontextlost", this.lost);
    for (const image of this.images) gl.deleteTexture(image);
    gl.deleteProgram(this.program);
    this.program = null;
    this.images = [];
    this.canvas.width = this.small.width = 0;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
