import type { Pass } from "./device";
import type { FilterOptionValues } from "../filters/types";

// Store the two coordinates and one packed color once per Voronoi seed.
// The outer ring supplies the 3 × 3 stencil, including a quad helper pixel
// outside each odd dimension when reconstructing the WebGL seam width.
export function facet(o: FilterOptionValues, w: number, h: number): Pass[] | null {
  const pitch = Math.round(Number(o.facetSize)),
    seed = Math.round(Number(o.seed));
  const jitter = Number(o.jitter),
    seam = Math.round(Number(o.seamWidth));
  if (
    !Number.isFinite(pitch) ||
    pitch < 6 ||
    pitch > 64 ||
    seed < 0 ||
    seed > 9999 ||
    jitter < 0 ||
    jitter > 1 ||
    !Array.isArray(o.lineColor) ||
    o.lineColor.length < 3 ||
    !["AVERAGE", "CENTER"].includes(String(o.fillMode))
  )
    return null;
  const radius = o.fillMode === "CENTER" ? 0 : Math.round(pitch / 2);
  const cols = Math.floor(w / pitch) + 3,
    rows = Math.floor(h / pitch) + 4;
  const count = cols * rows,
    scratch = count * 12;
  if (count > w * h) return null;
  const args = [
    pitch,
    seed || 1, // The WebGL filter treats zero as the first seed.
    jitter,
    radius,
    cols,
    seam,
    ...o.lineColor.slice(0, 3).map((v) => Number(v) / 255),
  ];
  return [
    // Only opaque inputs reach this pass. Each row and then the column must
    // round to RGBA8 just as in the two WebGL box blurs. Odd tap counts
    // let us round both means exactly with integer arithmetic.
    {
      args,
      scratch,
      count,
      prepare: true,
      extra: `
fn variation(cell:vec2i,axis:u32)->f32{
  let q=vec2u(cell+1024);
  var hash=u32(arg(1))+q.x*374761393u+q.y*668265263u+axis*0xC2B2AE35u;
  hash=(hash^(hash>>13u))*1274126177u;
  return f32(hash^(hash>>16u))/4294967296.0;
}`,
      body: `
    let cols=i32(arg(4));
    let cell=vec2i(i32(i)%cols,i32(i)/cols)-vec2i(1,2);
    let shift=(vec2f(variation(cell,0u),variation(cell,1u))-0.5)*arg(0)*arg(2);
    let point=(vec2f(cell)+0.5)*arg(0)+shift;
    let uv=(clamp(point,vec2f(0),res-1.0)+0.5)/res;
    let sample=vec2i(vec2f(uv.x,1.0-uv.y)*res);
    let center=vec2i(sample.x,size.y-1-sample.y);
    let radius=i32(arg(3));
    var color=src[indexAt(center)];
    if(radius>0){
      var sum=vec3u(0);
      let width=u32(2*radius+1);
      for(var y=-radius;y<=radius;y++){
        var row=vec3u(0);
        for(var x=-radius;x<=radius;x++){
          let pixel=src[indexAt(center+vec2i(x,y))];
          row+=vec3u(pixel,pixel>>8u,pixel>>16u)&vec3u(255u);
        }
        sum+=(row+u32(radius))/width;
      }
      let mean=(sum+u32(radius))/width;
      color=mean.x|(mean.y<<8u)|(mean.z<<16u)|0xff000000u;
    }
    tmp[3u*i]=bitcast<u32>(point.x);
    tmp[3u*i+1u]=bitcast<u32>(point.y);
    tmp[3u*i+2u]=color;`,
    },
    {
      args,
      scratch,
      native: true,
      extra: `
fn tile(q:vec2i)->vec2u{
  let here=vec2i(floor(vec2f(q)/arg(0)))+vec2i(0,1);
  var first=1e30;var second=1e30;var slot=0u;
  for(var y=0;y<3;y++){for(var x=0;x<3;x++){
    let n=u32((here.y+y)*i32(arg(4))+here.x+x)*3u;
    let point=bitcast<vec2f>(vec2u(tmp[n],tmp[n+1u]));
    let d=vec2f(q)-point;
    let dist=d.x*d.x+d.y*d.y;
    if(dist<first){second=first;first=dist;slot=n;}
    else if(dist<second){second=dist;}
  }}
  return vec2u(slot,bitcast<u32>((sqrt(second)-sqrt(first))*0.5));
}`,
      body: `
    let best=tile(p);
    c=unpack4x8unorm(tmp[best.x+2u]).rgb;
    let d=bitcast<f32>(best.y);
    if(arg(5)>0.0){
      // fwidth pairs rows from the bottom of the GL framebuffer.
      let dx=bitcast<f32>(tile(p^vec2i(1,0)).y);
      let dy=bitcast<f32>(tile(vec2i(p.x,size.y-1-((size.y-1-p.y)^1))).y);
      let aa=max(abs(dx-d)+abs(dy-d),0.5);
      c=mix(c,triple(6),1.0-smoothstep(arg(5)-aa,arg(5)+aa,d));
    }`,
    },
  ];
}
