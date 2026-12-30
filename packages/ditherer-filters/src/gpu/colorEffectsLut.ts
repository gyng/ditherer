import type { Pass } from "./device";
import type { FilterOptionValues } from "../filters/types";
import { LUT_PRESET } from "../filters/lutGL";

// Keep the preset in the argument buffer so a change of grade reuses one
// pipeline. The case labels come from the same table as the WebGL shader.
const helpers = `
fn hable(x:vec3f)->vec3f {
  return (x*(0.15*x+0.05)+0.004)/(x*(0.15*x+0.5)+0.06)-0.02/0.30;
}
fn chroma(x:vec3f, scale:f32)->vec3f {
  return mix(vec3f(lum(x)),x,scale);
}
fn clip(x:vec3f)->vec3f {
  return clamp(x,vec3f(0),vec3f(1));
}
`;
const body = `
 let tonemap=arg(0)<=2.0;
 let x=select(c,light(c),tonemap)*exp2(arg(1));
 let l=lum(x);
 let gray=vec3f(l);
 let shadows=1.0-l;
 var y=x;
 switch u32(arg(0)){
  case ${LUT_PRESET.ACES}u:{
    y=clip(x*(2.51*x+0.03)/(x*(2.43*x+0.59)+0.14));
  }
  case ${LUT_PRESET.REINHARD}u:{y=x/(1.0+x);}
  case ${LUT_PRESET.UNCHARTED2}u:{y=hable(x*2.0)/hable(vec3f(11.2));}
  case ${LUT_PRESET.TEAL_ORANGE}u:{
    y+=vec3f((l-0.4)*0.22,(l-0.5)*0.05,-(l-0.5)*0.28);
    y.b=max(y.b,x.b*0.7);
    y=chroma(y,1.25);
  }
  case ${LUT_PRESET.BLEACH_BYPASS}u:{y=(mix(gray,x,0.4)-0.5)*1.35+0.5;}
  case ${LUT_PRESET.CROSS_PROCESS}u:{
    y=vec3f(pow(clamp(x.r,0.0,1.0),0.85)*1.05,
      smoothstep(0.05,0.95,x.g),mix(0.05,0.95,pow(clamp(x.b,0.0,1.0),1.25)));
  }
  case ${LUT_PRESET.KODACHROME}u:{y=chroma(pow(x,vec3f(0.92))*vec3f(1.08,1.02,0.92),1.3);}
  case ${LUT_PRESET.FADED_FILM}u:{
    y=x*0.82+0.12+max(vec3f(0),0.12-x)*vec3f(0.6,0,-0.3);
  }
  case ${LUT_PRESET.TECHNICOLOR}u:{y=mix(gray,x,1.5)*vec3f(1.05,0.98,1.02);}
  case ${LUT_PRESET.MATRIX_GREEN}u:{y=(l*vec3f(0.35,1.15,0.4)-0.5)*1.2+0.5;}
  case ${LUT_PRESET.AMBER_NOIR}u:{
    y=mix(gray,mix(vec3f(0.1,0.08,0.05),vec3f(1,0.75,0.35),smoothstep(0.0,1.0,l)),0.85);
  }
  case ${LUT_PRESET.COLD_WINTER}u:{y=mix(gray,x*vec3f(0.75,0.9,1.05),0.55)*0.88+0.08;}
  case ${LUT_PRESET.LOMO}u:{
    y=mix(gray,x,1.45);
    y.r=pow(clamp(y.r,0.0,1.0),0.9);
    y.b=pow(clamp(y.b,0.0,1.0),1.15);
    y=(y+vec3f(0.04,0.02,-0.02)-0.5)*1.15+0.5;
  }
  case ${LUT_PRESET.VELVIA}u:{y=pow(clip(mix(gray,x,1.7)*vec3f(1,1.05,1.08)),vec3f(0.95));}
  case ${LUT_PRESET.PORTRA}u:{y=(mix(gray,x,0.82)*0.92+0.06)*vec3f(1.06,1.02,0.95);}
  case ${LUT_PRESET.TRIX_BW}u:{
    let tone=(l-0.5)*1.25+0.5;
    y=vec3f(tone+sin(tone*3.14159)*0.04);
  }
  case ${LUT_PRESET.DUNE}u:{
    y=mix(gray,mix(vec3f(0.12,0.05,0),vec3f(1.05,0.55,0.15),smoothstep(0.0,1.0,l)),0.9);
  }
  case ${LUT_PRESET.MOONRISE}u:{y=mix(gray,x,0.55)*vec3f(0.92,0.98,1.08)*0.9+0.08;}
  case ${LUT_PRESET.CLARENDON}u:{
    y=mix(gray,x,1.3)+vec3f(-0.05,0.05,0.08)*shadows+vec3f(0.04,0.04,0.06)*l;
  }
  case ${LUT_PRESET.NASHVILLE}u:{
    y=x*0.9+vec3f(0.08,0.02,0);
    y.r=pow(clamp(y.r,0.0,1.0),0.9);
    y.b=pow(clamp(y.b,0.0,1.0),1.1);
  }
  case ${LUT_PRESET.MAGIC_HOUR}u:{
    y+=vec3f(shadows*0.05+l*0.1,l*0.03,-l*0.08)+vec3f(0.03,-0.01,0.02);
    y=mix(gray,y,1.1);
  }
  case ${LUT_PRESET.JOHN_WICK}u:{
    y=((mix(gray,x,0.7)*vec3f(0.85,1.02,1.1)-0.5)*1.25+0.5)*0.88;
  }
  case ${LUT_PRESET.WES_ANDERSON}u:{
    y=pow(clip(mix(gray,x,0.75)*0.85+0.15+vec3f(0.03,0,-0.02)),vec3f(0.92));
  }
  case ${LUT_PRESET.FURY_ROAD}u:{
    y.r+=(l-0.4)*0.35;
    y.b=max(y.b-(l-0.5)*0.4,x.b*0.5);
    y=(chroma(y,1.55)-0.5)*1.3+0.5;
  }
  case ${LUT_PRESET.NEGATIVE}u:{y=1.0-clip(x);}
  case ${LUT_PRESET.KODAK_GOLD}u:{
    y=chroma(x*vec3f(1.08,1.02,0.88)+vec3f(0.03,0.01,-0.02)*shadows,1.1);
  }
  case ${LUT_PRESET.FUJI_PRO_400H}u:{
    y=(mix(gray,x,0.7)*0.85+0.14)*vec3f(0.98,1.01,1.04);
  }
  case ${LUT_PRESET.CINESTILL_800T}u:{
    y=chroma(x+vec3f(-0.02,0,0.08)*shadows+vec3f(0.12,0,0.05)*(l*l),1.15);
  }
  case ${LUT_PRESET.ILFORD_HP5}u:{y=vec3f((pow(clamp(l,0.0,1.0),0.9)-0.5)*1.18+0.5);}
  case ${LUT_PRESET.EKTACHROME}u:{y=(mix(gray,x,1.3)*vec3f(0.98,1,1.07)-0.5)*1.05+0.5;}
  case ${LUT_PRESET.AGFA_VISTA}u:{y=mix(gray,x*vec3f(1.12,1.02,0.92),1.15)*0.92+0.06;}
  case ${LUT_PRESET.DEAKINS}u:{y=(mix(gray,x,0.5)*vec3f(0.96,1,1.05)-0.5)*1.1+0.47;}
  case ${LUT_PRESET.AMELIE}u:{y=chroma(x*vec3f(1.15,1.1,0.82)+vec3f(0.02,0.03,-0.02),1.2);}
  case ${LUT_PRESET.SAVING_RYAN}u:{y=((mix(gray,x,0.22)-0.5)*1.45+0.5)*vec3f(1.05,1.02,0.88);}
  case ${LUT_PRESET.THREE_HUNDRED}u:{
    y=vec3f(x.r+(l-0.3)*0.25,x.g*0.85,max(x.b-l*0.25,0.02));
    y=(chroma(y,1.4)-0.5)*1.15+0.5;
  }
  case ${LUT_PRESET.BLADE_RUNNER}u:{
    y=chroma(x+vec3f(l*l*0.2,shadows*0.05,shadows*0.18),0.9)*0.92+0.04;
  }
  case ${LUT_PRESET.SIN_CITY}u:{y=vec3f(smoothstep(0.05,0.95,(l-0.5)*1.8+0.5));}
  case ${LUT_PRESET.BREAKING_BAD}u:{y=chroma(x*vec3f(1.08,1.06,0.78)+vec3f(0.03,0.02,-0.02),1.15);}
  case ${LUT_PRESET.MR_ROBOT}u:{y=(mix(gray,x,0.55)*vec3f(0.95,1.08,0.88)-0.5)*1.08+0.5;}
  case ${LUT_PRESET.REVENANT}u:{y=mix(gray,x,0.55)*vec3f(0.92,0.96,1.08)*0.92+0.08;}
  case ${LUT_PRESET.INCEPTION}u:{
    y=chroma(vec3f(x.r+(l-0.4)*0.25,x.g*0.98,max(x.b+(0.5-l)*0.25,x.b*0.6)),1.3);
  }
  case ${LUT_PRESET.DRIVE}u:{
    y=vec3f(x.r+l*0.1,x.g*0.88,x.b+l*0.08+shadows*0.1)+vec3f(0.03,-0.02,0.03);
    y=chroma(y,1.15);
  }
  case ${LUT_PRESET.STRANGER_THINGS}u:{y=chroma(x+vec3f(l*l*0.18,shadows*0.04,shadows*0.12),1.2);}
  case ${LUT_PRESET.JOKER_2019}u:{
    y=chroma(x*vec3f(1.05,1.1,0.75)+vec3f(-0.02,0.04,-0.03),1.25);
    y=(y-0.5)*1.1+0.5;
  }
  default:{}
 }
 if(tonemap){y=screen(clip(y));}
 c=mix(c,y,arg(2));`;

export function lut(o: FilterOptionValues): Pass[] | null {
  const preset = LUT_PRESET[o.preset as keyof typeof LUT_PRESET];
  if (typeof preset !== "number") return null;
  return [{ body, extra: helpers, args: [preset, Number(o.exposure), Number(o.strength)] }];
}
