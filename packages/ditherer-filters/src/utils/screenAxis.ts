// Rotate eighth-pixel positions on a common integer grid. Keeping the
// products exact prevents a fused multiply-add from moving a whole ink
// cell across a half-texel boundary. Leave room for the outermost cell.
export function screenAxis(degrees: number, width: number, height: number) {
  const angle = (degrees * Math.PI) / 180;
  const scale = 2 ** Math.floor(Math.log2(0x7fffffff / (8 * (Math.max(width, height) + 64))));
  return [Math.round(Math.cos(angle) * scale), Math.round(Math.sin(angle) * scale), scale] as const;
}

export const turnPlateGL = `vec2 rotatePoint(vec2 point, vec3 axis, float units) {
  ivec2 q = ivec2(round(point * units));
  ivec2 a = ivec2(axis.xy);
  return vec2(q.x * a.x + q.y * a.y, q.y * a.x - q.x * a.y) / (units * axis.z);
}`;
