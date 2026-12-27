// Each realm owns the shared pipeline and, when used, a separate CRT context.
// A context may already be lost before the browser dispatches its event.
let revision = 0;
const contexts = new Set<WebGL2RenderingContext>();
const lost = new Set<WebGL2RenderingContext>();
const restored = new Set<() => void>();
const resets = new Set<() => void>();
export const graphicsFrame = () => revision;
export function checkGraphics(ticket: number) {
  if (ticket !== revision || lost.size) throw new Error("Graphics context interrupted");
  for (const gl of contexts)
    if (gl.isContextLost?.()) throw new Error("Graphics context interrupted");
}
export function onGraphicsRestored(listener: () => void) {
  restored.add(listener);
  return () => {
    restored.delete(listener);
  };
}
// One callback per module owning non-pooled resources, for the life of the realm.
export function resetWithGL(clear: () => void) {
  resets.add(clear);
}
export function watchGL(
  canvas: EventTarget,
  gl: WebGL2RenderingContext,
  clear: () => void,
  shared = true,
) {
  if (!canvas.addEventListener) return;
  contexts.add(gl);
  // The listeners live exactly as long as their singleton canvas.
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    lost.add(gl);
    revision++;
  });
  canvas.addEventListener("webglcontextrestored", () => {
    if (!lost.delete(gl)) return;
    revision++;
    clear();
    if (shared) for (const reset of resets) reset();
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    if (!lost.size) for (const draw of restored) draw();
  });
}
export const unavailable = (gl: WebGL2RenderingContext) => lost.has(gl) || gl.isContextLost?.();
