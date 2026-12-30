// A normalized texture coordinate may land on either side of an 8-bit
// weight tie after the framebuffer Y flip. On a sharp edge, rounding both
// axes the wrong way can shift a channel by two levels. Keep full precision
// within 1/20 of a weight step from that tie. Direct texture reads and
// the lens inversion can also expose a tie on just one axis.
export const warpSampler = `
fn warpAt(point:vec2f, singleAxis:bool)->vec4f{
  let scaled=fract(point)*256.0;
  let nearest=round(scaled);
  let tied=abs(scaled-nearest)>vec2f(0.45);
  var weights=nearest;
  if(singleAxis||all(tied)){weights=select(nearest,scaled,tied);}
  return filtered(interpolate(vec2i(floor(point)),weights/256.0));
}`;
