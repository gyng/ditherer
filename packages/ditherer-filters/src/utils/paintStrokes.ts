/**
 * GLSL for filters that paint with strokes. Needs `flow` of shaderFilter. The strokes lie at
 * fixed places and only their color and direction follow the picture, so video does not boil.
 */
export const STROKES = `
struct Brush {
  float width;    // in pixels
  float ratio;    // length by width, up to 3.6
  float seed;
  float hairs;    // bristles across a stroke
  float ragged;   // 0 for a clean stroke, 1 for a dry brush
  float swing;    // how far strokes turn away from the shapes, in radians
  float vary;     // difference in color between strokes
  float need;     // paints only where the picture has this much detail
};
/** The direction of a wide surrounding, so that noise does not turn a stroke. */
float calmHeading(vec2 p, float r) {
  vec2 t = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec4 f = flowAt(p + vec2(x, y) * r);
    t += (f.rg * 2.0 - 1.0) * (f.b * f.b + 0.02);
  }
  t += vec2(0.0, -0.1);
  // In steps, or every stroke would turn a little with each frame of a video, and its bristles too.
  return (floor(0.5 * atan(t.x, -t.y + 1e-5) / PI * 12.0 + 0.5) / 12.0 - 0.25) * PI;
}
vec3 dab(vec2 p, float r) {
  return (src(p) * 2.0 + src(p + vec2(r, 0.0)) + src(p - vec2(r, 0.0)) + src(p + vec2(0.0, r)) + src(p - vec2(0.0, r))) / 6.0;
}
/** A layer of strokes over what lies there. Alpha is the thickness of the paint. */
vec4 strokesOver(vec2 p, vec4 under, Brush b) {
  float cell = b.width * 1.1, reach = b.width * b.ratio * 0.5;
  vec2 base = floor(p / cell);
  vec4 sum = vec4(0.0);
  float total = 0.0, cover = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 id = base + vec2(x, y);
    vec2 j = hash2(id + b.seed * 17.0);
    vec2 at = (id + 0.15 + 0.7 * j) * cell, d = p - at;
    if (dot(d, d) > (reach + b.width) * (reach + b.width)) continue;
    float own = hash(id * 1.7 + b.seed * 5.3 + 11.0);
    vec2 q = turn(-calmHeading(at, b.width * 0.5) - (own - 0.5) * b.swing) * d;
    q.y += q.x * q.x / (reach * reach) * (j.x - 0.5) * b.width * 0.5;
    vec2 u = vec2(q.x / reach, q.y / (b.width * 0.5));
    if (abs(u.x) > 1.1 || abs(u.y) > 1.2) continue;
    float hair = noise(vec2(q.x / b.width * 0.7 + own * 40.0, (u.y + own * 9.0) * b.hairs));
    float c = clamp(min((1.0 - abs(u.x) - b.ragged * 0.5 * hair) * reach,
                        (1.0 - abs(u.y) - b.ragged * 0.3 * hair) * b.width * 0.5) + 0.5, 0.0, 1.0);
    c *= 1.0 - b.ragged * smoothstep(-0.1, 1.0, u.x) * smoothstep(0.45, 0.62, hair);
    if (c <= 0.004) continue;
    vec3 tone = dab(at, b.width * 0.3);
    if (b.need > 0.0) c *= smoothstep(b.need * 0.6, b.need * 1.4, distance(tone, dab(at, b.width * 1.6)));
    if (c <= 0.004) continue;
    tone *= 1.0 + (own - 0.5) * b.vary;
    tone += (vec3(j, hash(id + 3.1)) - 0.5) * b.vary * 0.3;
    tone *= 0.92 + 0.16 * hair;
    float ridge = 0.35 + 0.4 * hair + 0.25 * smoothstep(0.55, 0.95, abs(u.y));
    // The stroke that lies on top counts for nearly all, which needs no sorting.
    float w = c * exp(10.0 * hash(id + b.seed * 3.7 + 29.0));
    sum += vec4(tone, ridge) * w;
    total += w;
    cover = max(cover, c);
  }
  return total > 0.0 ? mix(under, sum / total, cover) : under;
}
`;

/** GLSL that lights paint by its thickness, for `finish`. */
export const LIT_PAINT = `
vec3 litPaint(vec2 p, float depth, float shine) {
  vec4 c = painted(p);
  float e = 1.2;
  vec2 slope = vec2(painted(p + vec2(e, 0.0)).a - painted(p - vec2(e, 0.0)).a,
                    painted(p + vec2(0.0, e)).a - painted(p - vec2(0.0, e)).a);
  vec3 n = normalize(vec3(-slope * depth * 5.0, 1.0));
  float light = dot(n, normalize(vec3(-0.5, -0.6, 0.85)));
  float glint = pow(max(dot(n, normalize(vec3(-0.35, -0.42, 1.0))), 0.0), 40.0);
  float level = 0.85 / length(vec3(0.5, 0.6, 0.85)), still = pow(1.0 / length(vec3(0.35, 0.42, 1.0)), 40.0);
  return c.rgb * clamp(1.0 + (light - level) * 1.3, 0.55, 1.35) + shine * max(glint - still, 0.0) * 0.6;
}
`;

/** GLSL that turns the picture into calm areas of color, as a painter sees it. */
export const CALM = `
/** Smooths within shapes and keeps their edges: the calmest of four corners. */
vec3 calm(vec2 p, float r) {
  vec3 best = vec3(0.0);
  float all_ = 0.0;
  // Turned a little differently everywhere, or the corners would show as squares.
  mat2 way = turn(fbm(p / (r * 5.0) + 70.0) * 6.0);
  for (int k = 0; k < 4; k++) {
    vec2 side = vec2(k < 2 ? -1.0 : 1.0, (k & 1) == 0 ? -1.0 : 1.0) * r * 0.5;
    vec3 m = vec3(0.0), s = vec3(0.0);
    for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++) {
      vec3 c = src(p + way * (side + (vec2(x, y) - 1.0) * r * 0.5));
      m += c; s += c * c;
    }
    m /= 9.0;
    float spread = dot(max(s / 9.0 - m * m, 0.0), vec3(1.0));
    float w = 1.0 / pow(spread + 0.0008, 3.0);
    best += m * w; all_ += w;
  }
  return best / all_;
}
`;

/** GLSL for lines of ink along the shapes. Needs `flow` of shaderFilter. */
export const INK_LINES = `
/** How much darker a line of width w here is than both its sides. */
float across(vec2 p, vec2 n, float w) {
  float near = lum(src(p)) * 2.0 + lum(src(p + n * w * 0.45)) + lum(src(p - n * w * 0.45));
  float left = lum(src(p + n * w * 1.5)) + lum(src(p + n * w * 2.3)), right = lum(src(p - n * w * 1.5)) + lum(src(p - n * w * 2.3));
  // One bright side is enough, so that outlines are drawn and not only lines.
  return max(max(left, right) * 0.5, (left + right) * 0.25) - near * 0.25;
}
/** Follows the shape both ways and takes the average, so that specks vanish and lines hold together. */
float inkLine(vec2 p, float w, float stride) {
  float sum = 0.0, total = 0.0;
  for (int side = -1; side <= 1; side += 2) {
    vec2 q = p;
    float a = heading(p);
    vec2 way = vec2(cos(a), sin(a)) * float(side);
    for (int i = side < 0 ? 0 : 1; i < 7; i++) {
      float weight = 1.0 - float(i) / 8.0;
      sum += clamp(across(q, vec2(-way.y, way.x), w), -0.12, 0.3) * weight;
      total += weight;
      q += way * stride;
      float b = heading(q);
      vec2 next = vec2(cos(b), sin(b));
      way = dot(next, way) < 0.0 ? -next : next;
    }
  }
  return sum / total;
}
`;
