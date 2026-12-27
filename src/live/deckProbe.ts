// In the dev console: await (await import('/src/live/deckProbe.ts')).probe()
import { liveRenderer, type PreviewFrame } from "utils/renderPreview";
import { Warp } from "./warp";
import { surface } from "./projection";
import { cueLook } from "./looks";
export async function probe(width = 1280, height = 720, count = 30, surfaces = 0) {
  const input = document.createElement("canvas");
  input.width = width;
  input.height = height;
  const ctx = input.getContext("2d")!;
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#162bff");
  gradient.addColorStop(1, "#ffdf40");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  const sample = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const rows = [];
  const layers = Array.from({ length: Math.max(0, Math.min(6, surfaces)) }, (_, i) => ({
    ...surface(),
    source: (["A", "B", "program"] as const)[i % 3],
    edges: [0.05, 0, 0.05, 0],
  }));
  for (const preset of ["Gameboy Screen", "Amber Terminal", "Glass Sculpture"])
    for (const parallel of [false, true]) {
      const frames: PreviewFrame[] = [0, 1].map(() => ({
        input,
        frameIndex: 0,
        history: new Map(),
        isAnimating: true,
        hasVideoInput: true,
        steps: cueLook({ preset }).steps.map((s) => ({ ...s, options: s.filter.options ?? {} })),
      }));
      const a = liveRenderer(true),
        b = parallel ? liveRenderer(true) : a;
      const warp = layers.length ? new Warp() : null;
      try {
        const times: number[] = [];

        const projection: number[] = [];
        let cold = 0;
        for (let i = 0; i <= count; i++) {
          frames.forEach((frame) => (frame.frameIndex = i));
          const start = performance.now();
          const pair = parallel
            ? await Promise.all([a.draw(frames[0]), b.draw(frames[1])])
            : [await a.draw(frames[0]), await b.draw(frames[1])];
          if (warp) {
            const begin = performance.now();
            const c = warp.draw({ width, height }, layers, {
              A: pair[0].canvas,
              B: pair[1].canvas,
              program: input,
            });
            sample.drawImage(c, 0, 0, 8, 8);
            sample.getImageData(0, 0, 8, 8);
            if (i) projection.push(performance.now() - begin);
          }
          const ms = performance.now() - start;
          if (
            !pair.every(
              (p) =>
                p.steps.length === frames[0].steps.length &&
                !p.steps.some((s) => s.backend?.startsWith("GL-unavailable")),
            )
          )
            throw new Error("Incomplete render");
          if (i) times.push(ms);
          else cold = ms;
        }
        const sorted = times.slice().sort((x, y) => x - y);
        projection.sort((x, y) => x - y);
        rows.push({
          surfaces: layers.length,
          warpMedian: projection[Math.floor(count / 2)],
          warpP95: projection[Math.floor(count * 0.95)],
          preset,
          workers: parallel ? 2 : 1,
          width,
          height,
          cold,
          median: sorted[Math.floor(count / 2)],
          p95: sorted[Math.floor(count * 0.95)],
          times,
        });
      } finally {
        warp?.dispose();
        a.dispose();
        if (parallel) b.dispose();
      }
    }
  console.table(rows);
  return rows;
}
