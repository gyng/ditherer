import { COLORMAPS } from "../filters/spectrogram";
import { spectrogramNyquistBinCount } from "../filters/displaySpectrumContracts";
import { SPECTROGRAM_GL_MAX_SIGNAL_LENGTH } from "../filters/spectrogramGL";
import type { DisplayEffect } from "./displayEffectsPrint";

// Form only the requested Fourier bins. A table with one turn and one
// Hann window keeps trigonometry out of the per-column inner loop.
export const spectrogram: DisplayEffect = (o, w, h) => {
  const bins = spectrogramNyquistBinCount(h, Number(o.freqBins));
  const stops = COLORMAPS[String(o.colormap)];
  const range = Number(o.dynamicRange);
  if (
    !Array.isArray(stops) ||
    typeof o.logScale !== "boolean" ||
    h > SPECTROGRAM_GL_MAX_SIGNAL_LENGTH ||
    bins > 128 ||
    w * h * bins > 270000000 ||
    !(range >= 20 && range <= 100)
  )
    return null;
  return [
    {
      prepare: true,
      count: h,
      scratch: (h * 3 + w * bins) * 4,
      args: [],
      body: `
   let angle=6.28318530718*f32(i);
   tmp[3u*i]=bitcast<u32>(cos(angle/res.y));
   tmp[3u*i+1u]=bitcast<u32>(sin(angle/res.y));
   let coeff=select(0.5-0.5*cos(angle/max(1.0,res.y-1.0)),1.0,size.y<=2);
   tmp[3u*i+2u]=bitcast<u32>(coeff);`,
    },
    {
      prepare: true,
      count: w * bins,
      args: [range],
      body: `
   let k=u32(p.y);
   let rows=u32(size.y);
   var re=0.0;var im=0.0;var weight=0.0;
   var index=0u;
   for(var n=0u;n<rows;n++){
      let pixel=sampleAt(vec2i(p.x,i32(n)));
      let value=(0.2126*pixel.r+0.7152*pixel.g+0.0722*pixel.b)*pixel.a;
      let coeff=bitcast<f32>(tmp[3u*n+2u]);
      re+=value*coeff*bitcast<f32>(tmp[index*3u]);
      im-=value*coeff*bitcast<f32>(tmp[index*3u+1u]);
      index+=k;
      if(index>=rows){index-=rows;}
      weight+=coeff;
   }
   let magnitude=sqrt(re*re+im*im)/max(1e-6,weight)*select(2.0,1.0,k==0u||2u*k==rows);
   let db=20.0*log(max(pow(10.0,-arg(0)/20.0),magnitude))/log(10.0);
   let level=clamp((db+arg(0))/arg(0),0.0,1.0);
   tmp[3u*rows+i]=u32(round(level*255.0));`,
    },
    {
      args: [bins, +o.logScale, stops.length - 1, ...stops.flat()],
      native: true,
      body: `
  let axis=1.0-f32(p.y)/max(res.y-1.0,1.0);
  let mapped=select(axis*(arg(0)-1.0),exp(log(arg(0))*axis)-1.0,arg(1)>0.0);
  let bin=clamp(i32(floor(mapped+0.5)),0,i32(arg(0))-1);
  let level=f32(tmp[u32(3*size.y+bin*size.x+p.x)])/255.0;
  let q=level*arg(2);
  let left=min(u32(q),u32(arg(2))-1u);
  let base=3u+3u*left;
  let a=triple(base);let b=triple(base+3u);
  c=(a+(b-a)*(q-f32(left)))/255.0;`,
    },
  ];
};
