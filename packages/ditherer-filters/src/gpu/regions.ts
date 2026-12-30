import { eachTriangle } from "../filters/delaunay";
import { voronoiCells } from "../filters/voronoi";
import type { WorkerFilterRequest } from "../workers/types";
import type { Stage } from "./device";

// A run is two words: first pixel, then length and region number.
// Splitting long rows caps serial work, even in a nearly empty picture.
function rowWriter() {
  const runs: number[] = [];
  return {
    add(cell: number, first: number, end: number) {
      for (let start = first; start < end; start += 64) {
        runs.push(start, (Math.min(end - start, 64) << 16) | cell);
      }
    },
    packed: () => new Uint32Array(runs),
  };
}

// Reuse the exact worker assignment across video frames. Weak keys let
// old grids go as soon as the filter switches seed, size or cell count.
const cached = new WeakMap<Int32Array, Uint32Array<ArrayBuffer>>();
function cellRuns(assignment: Int32Array) {
  const stored = cached.get(assignment);
  if (stored) return stored;
  const writer = rowWriter();
  for (let i = 0; i < assignment.length;) {
    const start = i;
    const cell = assignment[i++];
    while (i < assignment.length && assignment[i] === cell) i++;
    writer.add(cell, start, i);
  }
  const packed = writer.packed();
  cached.set(assignment, packed);
  return packed;
}

export function bindRegions(req: WorkerFilterRequest, stage: Stage) {
  const { chain, width, height } = req;
  const { options = {}, filterName } = chain[stage.index];
  let packed: Uint32Array<ArrayBuffer>,
    count = 0;
  if (filterName === "Voronoi") {
    const grid = voronoiCells(width, height, options);
    packed = cellRuns(grid.assignment);
    count = grid.cells;
  } else {
    const writer = rowWriter();
    eachTriangle(
      new Uint8ClampedArray(req.imageData),
      width,
      height,
      options,
      ({ minY, maxY, starts, ends }) => {
        for (let y = minY; y <= maxY; y++)
          writer.add(count, y * width + starts[y], y * width + ends[y] + 1);
        count++;
      },
    );
    packed = writer.packed();
  }
  if (!packed.length || !count) return false;
  const pixels = width * height;
  stage.uploads = [packed.buffer];
  stage.feedbackScratch = (count * 4 + pixels) * 4;
  const [clear, reduce, paint] = stage.passes;
  clear.count = Math.max(count * 4, pixels);
  clear.args = [packed.length, count * 4, pixels];
  reduce.count = packed.length / 2;
  reduce.args = paint.args = [packed.length, packed.length + count * 4];
  return true;
}

export function regionStage(index: number): Stage {
  return {
    index,
    passes: [
      {
        args: [],
        prepare: true,
        body: `
    let start=u32(arg(0));
    if(i<u32(arg(1))){tmp[start+i]=0u;}
    if(i<u32(arg(2))){tmp[start+u32(arg(1))+i]=0u;}`,
      },
      {
        args: [],
        atomicScratch: true,
        prepare: true,
        body: `
    let first=atomicLoad(&tmp[2u*i]);
    let run=atomicLoad(&tmp[2u*i+1u]);
    let cell=run&65535u;
    let n=run>>16u;
    var sum=vec3u(0);
    for(var k=first;k<first+n;k++){
      let pixel=src[k];
      sum+=vec3u(pixel,pixel>>8u,pixel>>16u)&vec3u(255u);
      // Shared edges contribute to both means. The last triangle to
      // cover the edge in the CPU walk owns the displayed color.
      atomicMax(&tmp[u32(arg(1))+k],cell+1u);
    }
    let offset=u32(arg(0))+cell*4u;
    atomicAdd(&tmp[offset],sum.r);
    atomicAdd(&tmp[offset+1u],sum.g);
    atomicAdd(&tmp[offset+2u],sum.b);
    atomicAdd(&tmp[offset+3u],n);`,
      },
      {
        args: [],
        prepare: true,
        body: `
    let owner=tmp[u32(arg(1))+i];
    if(owner==0u){dst[i]=src[i];return;}
    let offset=u32(arg(0))+4u*(owner-1u);
    let n=tmp[offset+3u];
    let mean=(vec3u(tmp[offset],tmp[offset+1u],tmp[offset+2u])+n/2u)/n;
    dst[i]=mean.r|(mean.g<<8u)|(mean.b<<16u)|0xff000000u;`,
      },
    ],
  };
}
