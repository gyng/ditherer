import { defaults, ntscSettings } from "../filters/vhsNtsc";
import {
  NTSC_LINE,
  makeDropouts,
  makeNoiseStreams,
  makeRowNoisePlane,
  ntscKernels,
} from "../filters/vhsNtscConformance";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";
import { yiq } from "./tape";

// Keep both fields interleaved in memory. Vertical reads step within their
// own field, while every horizontal filter handles both fields in one pass.
// Two RGBA16F signal planes alternate, followed by one noise plane and
// a single RGBA16F noise texel per scan line.
const shared = (grid: string) => `
fn grid()->vec2i{return ${grid};}
fn area()->u32{return u32(grid().x*grid().y);}
fn cellAt(q:vec2i)->u32{let p=clamp(q,vec2i(0),grid()-1);return u32(p.y*grid().x+p.x);}
fn sampleSignal(p:vec2i)->vec3f{return getFloat(u32(arg(0))*area()+cellAt(p)).rgb;}
fn rowAt(y:i32)->vec4f{return getFloat(3u*area()+u32(y));}
fn noiseAt(i:u32)->vec4f{return getFloat(2u*area()+i);}
fn halfRgb(v:vec3f)->vec3f{return asHalf(vec4f(v,1.0)).rgb;}
fn writeSignal(i:u32,v:vec3f){storeFloat((1u-u32(arg(0)))*area()+i,asHalf(vec4f(v,1.0)));}
fn nextLine(y:i32,by:i32)->i32{
 let stride=i32(arg(1));
 let first=y%stride;
 let last=first+((grid().y-1-first)/stride)*stride;
 return clamp(y+by*stride,first,last);
}
fn tap(x:f32)->i32{
 let w=f32(grid().x);
 let u=(clamp(x,0.0,w-1.0)+0.5)/w;
 return nearestTexel(vec2f(u,0.0),grid()).x;
}
fn linePhase(y:i32)->f32{
 let stride=i32(arg(1));
 let frame=i32(arg(2))*stride+y%stride;
 let index=((frame+2*(y/stride))%4)/2*2;
 return f32(index)*3.141592653589793*0.5;
}
`;

const noise = `
fn gradient(cell:vec4i,seed:vec4u)->vec4f{
 var v=(bitcast<vec4u>(cell)^seed)^vec4u(2747636419u);
 v*=2654435769u;
 v=(v^(v>>vec4u(16u)))*2654435769u;
 let h=((v^(v>>vec4u(16u)))*2654435769u)>>vec4u(28u);
 let amplitude=vec4f(h&vec4u(7u))+1.0;
 return select(amplitude,-amplitude,(h&vec4u(8u))!=vec4u(0));
}
fn simplex(x:vec4f,seed:vec4u)->vec4f{
 let cell=floor(x);
 let near=x-cell;
 let far=near-1.0;
 let a=1.0-near*near;
 let b=1.0-far*far;
 return a*a*a*a*gradient(vec4i(cell),seed)*near+
       b*b*b*b*gradient(vec4i(cell)+1,seed)*far;
}
fn four(j:u32)->vec4f{return vec4f(triple(j),arg(j+3u));}
`;
const encode = `
 let base=3u+16u*u32(p.y);
 let seed=vec4u(four(base))|(vec4u(four(base+4u))<<vec4u(16u));
 let x=(f32(p.x)+four(base+8u))*vec4f(0.5,0.5,0.05,0.05);
 let first=simplex(x,seed);
 let value=vec4f(first.xy,first.zw+simplex(x*2.0,seed).zw);
 storeFloat(2u*area()+i,asHalf(value*0.25));
 if(p.x==0){storeFloat(3u*area()+u32(p.y),four(base+12u));}
 writeSignal(i,toYiq(SOURCE));`;

// The same sampling between the picture and the lines of the signal as in WebGL.
const resample = (sample: string, from: string, to: string) => `
fn resample(p:vec2i)->vec3f{
 let extent=vec2f(${from});
 let ratio=extent/vec2f(${to});
 let reach=max(ratio,vec2f(1.0));
 let center=(vec2f(p)+0.5)*ratio-0.5;
 let first=vec2i(ceil(center-reach));
 let last=vec2i(floor(center+reach));
 var sum=vec3f(0.0);
 var total=0.0;
 for(var y=first.y;y<=last.y;y++){
   let wy=max(0.0,1.0-abs(f32(y)-center.y)/reach.y);
   for(var x=first.x;x<=last.x;x++){
     let w=wy*max(0.0,1.0-abs(f32(x)-center.x)/reach.x);
     sum+=${sample}(vec2i(x,y)).rgb*w;
     total+=w;
   }
 }
 return sum/total;
}`;

// Cache the 64-pixel causal margin and the 256 sites owned by the group.
// Align I and Q before convolution. Match the reference's four 17-tap
// draws by rounding the accumulator to half between chunks.
const line = `
var<workgroup> samples:array<vec3f,320>;
fn fetch(x:i32,y:i32)->vec3f{
 let luma=sampleSignal(vec2i(x,y)).x;
 let cy=nextLine(y,i32(arg(4)));
 let ix=x+i32(arg(5));
 let qx=x+i32(arg(6));
 let a=sampleSignal(vec2i(ix,cy)).y;
 let b=sampleSignal(vec2i(qx,cy)).z;
 return vec3f(select(luma,0.0,arg(7)>0.0&&x<0),select(a,0.0,ix<0),select(b,0.0,qx<0));
}
`;
const convolve = `
 let cols=i32(arg(3));
 let block=i32(i/256u);
 let start=(block%cols)*256;
 let y=block/cols;
 let lane=i%256u;
 let x=start+i32(lane);
 samples[64u+lane]=fetch(x,y);
 if(lane<64u){samples[lane]=fetch(x-64,y);}
 workgroupBarrier();
 if(x>=size.x){return;}
 var v=vec3f(0.0);
 for(var k=0u;k<65u;k++){
   v+=samples[64u+lane-k]*triple(9u+3u*k);
   if(k==16u||k==33u||k==50u){v=halfRgb(v);}
 }
 let j=u32(y*size.x+x);
 if(arg(8)==1.0){
   let signal=halfRgb(v);
   let base=arrayLength(&params)-u32(size.x);
   let phase=params[base+u32(x)]+linePhase(y);
   v=vec3f(signal.r+signal.g*cos(phase)+signal.b*sin(phase),1.0,0.0);
 }
 if(arg(8)==2.0){v.y=samples[64u+lane].x;}
 writeSignal(j,v);`;

const lumaFilter = `
 var line=p.y;
 var flash=false;
 if(arg(5)>0.0){
    let gaps=vec4f(triple(25u+4u*u32(p.y)),arg(28u+4u*u32(p.y)));
    let x=f32(p.x);
    var start= -1.0;
    if(x>=gaps.x&&x<gaps.y){start=gaps.x;}else if(x>=gaps.z&&x<gaps.w){start=gaps.z;}
    if(start>=0.0){
      flash=arg(24)==0.0||x<start+3.0;
      line=nextLine(p.y,-1);
    }
 }
 var y=0.0;
 for(var k=0;k<17;k++){
    let x=p.x+i32(arg(3))-k;
    if(x>=0||arg(4)==0.0){y+=sampleSignal(vec2i(x,line)).x*arg(7u+u32(k));}
 }
 var iq=sampleSignal(vec2i(p.x,line)).yz;
 if(flash){y=0.95;iq=vec2f(0.0);}
 if(arg(5)>0.0&&rowAt(p.y).y>=0.5){iq=vec2f(0.0);}
 if(arg(6)>0.0){
    let prev=sampleSignal(vec2i(p.x,nextLine(p.y,-1))).yz;
    iq=(iq+prev)*0.5;
 }
 writeSignal(i,vec3f(y,iq));`;

const applyNoise = `
 let row=rowAt(p.y);
 let head=max(arg(3),1.0);
 let tracking=max(arg(4),1.0);
 let h=clamp((f32(p.y)-(res.y-head))/head,0.0,1.0);
 let t=clamp((f32(p.y)-(res.y-tracking))/tracking,0.0,1.0);
 let shift=pow(h,1.5)*arg(5)*(1.0+row.a)+row.b*arg(6)*t*t;
 var signal=sampleSignal(vec2i(tap(f32(p.x)+shift),p.y));
 let n=noiseAt(i);
 signal.r+=n.r*arg(7);
 let gate=mix(abs(n.g),abs(n.r),arg(8));
 if(gate<arg(9)*0.5){signal.r+=sign(n.b)*0.75;}
 writeSignal(i,signal);`;

const demodulation = `
fn luma(p:vec2i)->f32{
 if(arg(3)==0.0){return sampleSignal(p).x;}
 let center=sampleSignal(p).y;
 let prev=sampleSignal(vec2i(p.x,nextLine(p.y,-1))).y;
 if(arg(3)==1.0){return (center+prev)*0.5;}
 let next=sampleSignal(vec2i(p.x,nextLine(p.y,1))).y;
 return center*0.5+(prev+next)*0.25;
}`;
const demodulate = `
 var chroma=vec2f(0.0);
 for(var k= -1;k<=1;k++){
   let q=p+vec2i(k,0);
   let residual=sampleSignal(q).y-luma(q);
   let phase=f32(q.x)*3.141592653589793*0.5+linePhase(q.y);
   chroma+=vec2f(cos(phase),sin(phase))*residual*select(0.5,1.0,k==0);
 }
 writeSignal(i,vec3f(luma(p),chroma));`;

const tape = `
 let row=rowAt(p.y);
 let dx=(row.b/0.022)*arg(3)*0.5;
 let signal=sampleSignal(vec2i(tap(f32(p.x)+dx),p.y));
 let n=noiseAt(i);
 let y=signal.r+n.g*arg(4);
 let iq=signal.gb*arg(8)+n.ba*arg(5);
 let phase=(arg(6)+row.r*arg(7))*3.141592653589793*2.0;
 let cs=cos(phase);
 let sn=sin(phase);
 writeSignal(i,vec3f(y,mat2x2f(cs,sn,-sn,cs)*iq));`;
const weave = `
 var y=p.y;
 if(arg(3)==2.0){y=(y/2)*2;}
 if(arg(3)==3.0){y=min((y/2)*2+1,(size.y/2)*2-1);}
 let shade=halfRgb(clamp(toRgb(sampleSignal(vec2i(p.x,y))),vec3f(0),vec3f(1)));
 WRITE`;

function streams(w: number, h: number, stride: number, seed: number, frame: number, loss: number) {
  const packed = new Float32Array(h * 16);
  for (let parity = 0; parity < stride; parity++) {
    const height = Math.ceil((h - parity) / stride);
    const fieldFrame = frame * stride + parity;
    const { seeds, offsets } = makeNoiseStreams(w, height, seed, fieldFrame);
    const rows = makeRowNoisePlane(height, seed, fieldFrame, loss);
    for (let row = 0; row < height; row++) {
      const at = 16 * (row * stride + parity);
      for (let c = 0; c < 4; c++) {
        const j = row * 4 + c;
        packed[at + c] = seeds[j] & 65535;
        packed[at + c + 4] = seeds[j] >>> 16;
        packed[at + c + 8] = offsets[j];
        packed[at + c + 12] = rows.data[j];
      }
    }
  }
  return packed;
}

export function ntsc(
  o: FilterOptionValues,
  pictureWidth: number,
  pictureHeight: number,
  frame: number,
): Pass[] | null {
  const p = ntscSettings({ ...defaults, ...o, _frameIndex: frame });
  const { width: w, height: h } = p.raster
    ? NTSC_LINE
    : { width: pictureWidth, height: pictureHeight };
  const stride = p.fieldMode === 1 ? 1 : 2;
  const cols = Math.ceil(w / 256);
  if (
    h < stride ||
    cols * h > 65535 ||
    !Number.isInteger(p.chromaDelayH) ||
    !Number.isInteger(p.chromaDelayV)
  )
    return null;
  // Round x * π / 2 before adding the field phase, as the fragment
  // shader does. Combining them changes the transmitted signal on Metal.
  // The demodulator instead evaluates its offset taps as one expression.
  const carrier = Float32Array.from({ length: w }, (_, i) => i * Math.fround(Math.PI / 2));
  const k = ntscKernels(p);
  const separate = p.demodulation === 3;
  const grid = p.raster ? `vec2i(${w},${h})` : "dims()";
  // Lay the lines of the signal over the pixels that the shader was started for.
  const place = p.raster
    ? ` let size=grid();let res=vec2f(size);let p=vec2i(i32(i)%size.x,i32(i)/size.x);`
    : "";
  const common = { prepare: true, half: true };
  // Each pass reads the plane that the last one wrote.
  let plane = 1;
  function pass(args: number[], body: string, extra = ""): Pass {
    const input = plane;
    plane = 1 - plane;
    return {
      ...common,
      ...(p.raster ? { count: w * h } : {}),
      args: [input, stride, frame, ...args],
      extra: shared(grid) + extra,
      body: place ? `{${place}${body}}` : body,
    };
  }
  function fir(
    y: Float32Array,
    a: Float32Array,
    b: Float32Array,
    left: boolean,
    i: number,
    q: number,
    dy: number,
    mode = 0,
  ): Pass {
    const data = [cols, dy, i, q, +left, mode];
    for (let j = 0; j < 65; j++) data.push(y[j], a[j], b[j]);
    if (mode === 1) data.push(...carrier);
    const made = pass(data, "", line);
    const body = p.raster ? `{let size=grid();${convolve}}` : convolve;
    return { ...made, body, group: true, count: cols * h * 256 };
  }
  function mono(coeff: Float32Array, advance = 0, zero = true, loss = false, blend = false) {
    const gaps = loss ? [+p.dropoutCompensation, ...dropouts(p, w, h, stride)] : [];
    return pass([advance, +zero, +loss, +blend, ...coeff, ...gaps], lumaFilter);
  }
  const delay = k.profile.chromaDelay + p.chromaDelayH;
  const encoded = p.raster
    ? {
        body: encode.replace("SOURCE", "halfRgb(resample(p))"),
        extra: resample("sampleAt", "dims()", "grid()"),
      }
    : { body: encode.replace("SOURCE", "c"), extra: "" };
  const passes: Pass[] = [
    {
      ...pass(
        [...streams(w, h, stride, p.seed, frame, p.chromaLoss)],
        encoded.body,
        yiq + noise + encoded.extra,
      ),
      scratch: 8 * (3 * w * h + h),
    },
    fir(k.inputLuma, k.outputIKernel, k.outputQKernel, false, 2, 4, 0, separate ? 0 : 1),
  ];
  if (!separate) passes.push(mono(k.compositePreemphasis));
  passes.push(
    pass(
      [
        p.headSwitchingHeight,
        p.trackingHeight,
        p.headSwitching,
        p.trackingNoise,
        p.compositeNoise,
        p.snowAnisotropy,
        p.snow,
      ],
      applyNoise,
    ),
  );
  if (!separate)
    passes.push(
      fir(k.demodulationNotch, k.identityKernel, k.identityKernel, true, 0, 0, 0, 2),
      pass([p.demodulation], demodulate, demodulation),
    );
  passes.push(
    mono(k.smearKernel),
    mono(k.ringingKernel, 1, false),
    pass(
      [
        p.edgeWave,
        p.lumaNoise,
        p.chromaNoise,
        p.chromaPhaseError + k.burst.turn,
        p.chromaPhaseNoise,
        k.burst.gain,
      ],
      tape,
    ),
    fir(k.lumaKernel, k.chromaKernel, k.chromaKernel, true, delay, delay, p.chromaDelayV),
    mono(k.restoration, 0, true, true),
    mono(k.sharpen, 0, true, false, p.chromaVertBlend),
    fir(k.identityKernel, k.outputIKernel, k.outputQKernel, true, 2, 4, 0),
  );
  if (!p.raster) {
    const last = pass([p.fieldMode], weave.replace("WRITE", "c=shade;"), yiq);
    return [...passes, { ...last, prepare: false, native: true }];
  }
  passes.push(pass([p.fieldMode], weave.replace("WRITE", "writeSignal(i,shade);"), yiq));
  passes.push({
    half: true,
    native: true,
    args: [plane, stride, frame],
    extra: shared(grid) + resample("sampleSignal", "grid()", "dims()"),
    body: "c=resample(p);",
  });
  return passes;
}

function dropouts(p: ReturnType<typeof ntscSettings>, w: number, h: number, stride: number) {
  const packed = new Float32Array(h * 4);
  for (let parity = 0; parity < stride; parity++) {
    const height = Math.ceil((h - parity) / stride);
    const field = makeDropouts(w, height, p.seed, p.frame * stride + parity, p.dropout, p.disc);
    for (let row = 0; row < height; row++)
      packed.set(field.subarray(row * 4, row * 4 + 4), 4 * (row * stride + parity));
  }
  return packed;
}
