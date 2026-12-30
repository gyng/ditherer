// Recover individual draws of the same Mulberry32 stream used by the CPU.
export const mulberryWord = `
fn randomWord(seed:u32)->u32{
 var t=(seed^(seed>>15u))*(1u|seed);
 t=(t+(t^(t>>7u))*(61u|t))^t;
 return t^(t>>14u);
}
`;

export function frameSeed(frame: number) {
  const seed = (frame * 7919 + 31337) >>> 0;
  return [seed & 65535, seed >>> 16];
}
