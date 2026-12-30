import { BLOCK, SEARCH, shrinkBy, shutterOffsets } from "../filters/rollingShutter";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";
import type { Pass, Stage } from "./device";

const side = 2 * SEARCH + 1;
const center = (side * side - 1) / 2;

// tmp holds the last frame, then the two small pictures as whole luma, then the motion.
const layout = `
fn smallSize()->vec2i{return size0()/i32(arg(0));}
fn size0()->vec2i{return dims();}
fn small(which:i32,q:vec2i)->u32{
  let s=smallSize();
  return u32(dims().x*dims().y+which*s.x*s.y+q.y*s.x+q.x);
}
fn blocks()->vec2i{return (smallSize()+${BLOCK - 1})/${BLOCK};}
fn block(q:vec2i)->u32{return small(2,vec2i(0))+u32(q.y*blocks().x+q.x);}
`;

// The canvas version averages bytes into bytes, where a tie goes to the even one.
const shrink = {
  prepare: true,
  extra: `${layout}
fn mean(sum:u32,n:u32)->u32{
  let q=sum/n;
  let twice=2u*(sum%n);
  return q+select(0u,1u,twice>n||(twice==n&&(q&1u)==1u));
}
fn luma(sum:vec3u,n:u32)->u32{return 2126u*mean(sum.r,n)+7152u*mean(sum.g,n)+722u*mean(sum.b,n);}`,
  body: `
  let s=smallSize();
  let by=i32(arg(0));
  let q=vec2i(i32(i)%s.x,i32(i)/s.x);
  var now=vec3u(0);
  var last=vec3u(0);
  for(var y=0;y<by;y++){for(var x=0;x<by;x++){
    let j=indexAt(q*by+vec2i(x,y));
    let a=src[j];
    let b=tmp[j];
    now+=(vec3u(a)>>vec3u(0,8,16))&vec3u(255);
    last+=(vec3u(b)>>vec3u(0,8,16))&vec3u(255);
  }}
  let n=u32(by*by);
  tmp[small(0,q)]=luma(now,n);
  tmp[small(1,q)]=luma(last,n);`,
};

// Every lane tries some of the steps for its block. Standing still wins a tie, then the
// first in reading order.
const search = {
  group: true,
  extra: `${layout}
var<workgroup> least:atomic<u32>;
var<workgroup> first:atomic<u32>;`,
  body: `
  let lane=i%256u;
  let s=smallSize();
  let which=i32(i/256u);
  let cell=vec2i(which%blocks().x,which/blocks().x);
  let start=cell*${BLOCK};
  let end=min(start+${BLOCK},s);
  if(lane==0u){atomicStore(&least,0xffffffffu);atomicStore(&first,0xffffffffu);}
  workgroupBarrier();
  var cost=0xffffffffu;
  var mine=0xffffffffu;
  for(var k=lane;k<${side * side}u;k+=256u){
    let motion=vec2i(i32(k)%${side},i32(k)/${side})-${SEARCH};
    var sum=0u;
    for(var y=start.y;y<end.y;y++){for(var x=start.x;x<end.x;x++){
      let there=clamp(vec2i(x,y)+motion,vec2i(0),s-1);
      sum+=u32(abs(i32(tmp[small(0,vec2i(x,y))])-i32(tmp[small(1,there)])));
    }}
    let order=select(k+1u,0u,k==${center}u);
    if(sum<cost||(sum==cost&&order<mine)){cost=sum;mine=order;}
  }
  atomicMin(&least,cost);
  workgroupBarrier();
  if(cost==atomicLoad(&least)){atomicMin(&first,mine);}
  workgroupBarrier();
  if(lane==0u){
    let won=atomicLoad(&first);
    tmp[block(cell)]=select(won-1u,${center}u,won==0u);
  }`,
};

const readout = {
  native: true,
  extra: `${layout}
// A place right between two pixels is settled as in filters/rollingShutter.ts.
fn texel(q:vec2f)->u32{
  return indexAt(vec2i(floor(clamp(q,vec2f(0.5),vec2f(dims())-0.5)+0.001)));
}
fn current(q:vec2f)->vec4f{return unpack4x8unorm(src[texel(q)]);}
fn earlier(q:vec2f)->vec4f{return unpack4x8unorm(tmp[texel(q)]);}`,
  body: `
  let column=arg(1)>0.0;
  let shift=arg(5u+u32(select(size.y-1-p.y,p.x,column)));
  var scan=select(pos.y/res.y,pos.x/res.x,column);
  if(arg(2)>0.0){scan=1.0-scan;}
  let ago=clamp((1.0-scan)*arg(3),0.0,1.0);
  let q=clamp(pos+select(vec2f(1,0),vec2f(0,-1),column)*shift,vec2f(0.5),res-0.5);
  let now=current(q);
  c=now.rgb;alpha=now.a;
  if(ago>0.0){
    let before=earlier(q);
    let unmoved=abs(now.rgb-before.rgb);
    var least=round((unmoved.r+unmoved.g+unmoved.b)*255.0)+15.3;
    var motion=vec2f(0);
    let home=vec2i(floor(q/(arg(0)*${BLOCK}.0)));
    for(var k=0;k<25;k++){
      let cell=clamp(home+vec2i(k%5,k/5)-2,vec2i(0),blocks()-1);
      let picked=i32(tmp[block(cell)]);
      let back=vec2f(vec2i(picked%${side},picked/${side})-${SEARCH})*arg(0);
      if(all(back==vec2f(0))||all(back==motion)){continue;}
      let d=abs(current(q-ago*back).rgb-earlier(q+(1.0-ago)*back).rgb);
      let cost=round((d.r+d.g+d.b)*255.0);
      if(cost<least){least=cost;motion=back;}
    }
    if(all(motion==vec2f(0))){
      c=screen(mix(light(now.rgb),light(before.rgb),ago));
      alpha=mix(now.a,before.a,ago);
    }else{
      var sum=vec3f(0);
      let recent=ago<0.50001;
      for(var k=-2;k<=2;k++){
        let at=q+f32(k)*0.25*arg(4)*motion;
        if(recent){sum+=light(current(at-ago*motion).rgb);}
        else{sum+=light(earlier(at+(1.0-ago)*motion).rgb);}
      }
      c=screen(sum/5.0);
      alpha=select(before.a,now.a,recent);
    }
  }`,
};

export function shutterStage(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const { id } = req.chain[index];
  const { width, height } = req;
  const prior = req.prevInputs[id];
  const by = shrinkBy(width, height);
  const known =
    Number(o.readout) > 0 &&
    prior?.byteLength === width * height * 4 &&
    Math.min(width, height) >= by;
  const w = Math.floor(width / by);
  const h = Math.floor(height / by);
  const cells = Math.ceil(w / BLOCK) * Math.ceil(h / BLOCK);
  const passes: Pass[] = known
    ? [
        { ...shrink, args: [by], count: w * h },
        { ...search, args: [by], count: cells * 256 },
      ]
    : [];
  passes.push({
    ...readout,
    args: [
      by,
      +(o.axis === "COLUMNS"),
      +(o.direction === "REVERSE"),
      known ? Number(o.readout) : 0,
      Number(o.exposureBlend),
      ...shutterOffsets(width, height, o, req.frameIndex),
    ],
  });
  return {
    index,
    history: {
      id,
      needsInput: true,
      inputOnly: true,
      input: known ? prior : undefined,
      output: undefined,
    },
    feedbackScratch: 4 * (2 * w * h + cells),
    passes,
  };
}
