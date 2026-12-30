export const ROW_ALT = {
  BOUSTROPHEDON: "BOUSTROPHEDON",
  REVERSE: "REVERSE",
  BLOCK2: "BLOCK2",
  BLOCK3: "BLOCK3",
  BLOCK4: "BLOCK4",
  BLOCK8: "BLOCK8",
  TRIANGULAR: "TRIANGULAR",
  GRAYCODE: "GRAYCODE",
  BITREVERSE: "BITREVERSE",
  PRIME: "PRIME",
  RANDOM: "RANDOM",
};

// Trial-division primality test. Cheap enough for a per-row check up to ~10⁴ rows.
const isPrime = (n: number): boolean => {
  if (n < 2) return false;
  if (n < 4) return true;
  if ((n & 1) === 0) return false;
  for (let i = 3; i * i <= n; i += 2) if (n % i === 0) return false;
  return true;
};

// Whether row y has an odd number of set bits: the Thue-Morse sequence, which is
// balanced and never settles into a repeat. Must match thue_morse in lib.rs.
const thueMorse = (y: number): boolean => {
  let bits = y;
  bits ^= bits >>> 16;
  bits ^= bits >>> 8;
  bits ^= bits >>> 4;
  bits ^= bits >>> 2;
  bits ^= bits >>> 1;
  return (bits & 1) === 1;
};

// A fixed coin toss per row, so video does not flicker. The low bit of a plain
// product only repeats the low bit of y. Must match random_row in lib.rs.
const randomRow = (y: number): boolean => {
  let hash = Math.imul(y ^ 0x9e3779b9, 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return hash >>> 31 === 1;
};

// Triangular: segment lengths grow 1,2,3,4,... Find which segment row y is in
// (segment k spans rows [k(k+1)/2, (k+1)(k+2)/2)) and use the segment parity.
const triangularSegment = (y: number): number => Math.floor((-1 + Math.sqrt(1 + 8 * y)) / 2);

// Shared by the sequential scan and the per-frame WebGPU direction table.
// The WASM matcher uses the same patterns in row_reverse.
export function reverseRow(y: number, rowAlt: string) {
  switch (rowAlt) {
    case ROW_ALT.RANDOM:
      return randomRow(y);
    case ROW_ALT.BITREVERSE:
      return thueMorse(y);
    case ROW_ALT.GRAYCODE:
      return ((y ^ (y >> 1)) & 1) === 1;
    case ROW_ALT.PRIME:
      return isPrime(y);
    case ROW_ALT.TRIANGULAR:
      return (triangularSegment(y) & 1) === 1;
    case ROW_ALT.BLOCK2:
      return ((y >> 1) & 1) === 1;
    case ROW_ALT.BLOCK3:
      return (((y / 3) | 0) & 1) === 1;
    case ROW_ALT.BLOCK4:
      return ((y >> 2) & 1) === 1;
    case ROW_ALT.BLOCK8:
      return ((y >> 3) & 1) === 1;
    case ROW_ALT.REVERSE:
      return (y & 1) === 0;
    default:
      return (y & 1) === 1;
  }
}

// Sixteen rows in each f32, exact even for the pseudo-random pattern.
export function rowBits(height: number, pattern: string) {
  const words: number[] = new Array(Math.ceil(height / 16)).fill(0);
  for (let y = 0; y < height; y++) {
    if (reverseRow(y, pattern)) words[y >> 4] |= 1 << (y & 15);
  }
  return words;
}
