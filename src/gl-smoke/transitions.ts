import { Warp } from "@src/live/warp";
import { surface } from "@src/live/projection";
import { effects, type Effect } from "@src/live/fader";
import { Output } from "@src/live/output";
import { initialShow } from "@src/live/show";
import { TransitionRenderer, transitionExamples } from "@src/live/transitions";
import { runContractSuites, type ContractRecorder } from "./contractRunner";
import type { Contract } from "./types";

function bars(light: string, dark: string, width = 64, height = 48) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, width / 2, height);
  ctx.fillStyle = dark;
  ctx.fillRect(width / 2, 0, width / 2, height);
  return c;
}

export async function checkTransitions(record: ContractRecorder) {
  // At halfway luma reveals the light half of B, leaving A in the dark half.
  const a = bars("#ff0000", "#330000"),
    b = bars("#00ffff", "#003333");
  const gpu = new TransitionRenderer();
  const contracts: Contract[] = [];
  function check(mode: string, draw: () => Promise<void>) {
    contracts.push({
      name: "Transition",
      mode,
      run: async () => {
        await draw();
        return { ok: true };
      },
    });
  }
  check("projective warp, order, decks, mask, crop and soft edge", async () => {
    const warp = new Warp();
    try {
      const images = { program: a, A: b, B: bars("blue", "blue") };
      const target = bars("black", "black"),
        ctx = target.getContext("2d")!;
      const fill = surface();
      const draw = (layers: ReturnType<typeof surface>[]) => {
        ctx.drawImage(warp.draw(a, layers, images), 0, 0);
        return (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data;
      };
      const flat = draw([fill]);
      if (flat(2, 2)[0] !== 255 || flat(52, 2)[0] !== 51)
        throw new Error("Incorrect program projection");
      const pixel = draw([
        fill,
        {
          ...fill,
          source: "A",
          crop: [0, 0, 0.4, 1],
          corners: [
            [0.1, 0.1],
            [0.9, 0.1],
            [0.8, 0.9],
            [0.2, 0.9],
          ],
          mask: [
            [0.4, 0.4],
            [0.6, 0.4],
            [0.6, 0.6],
            [0.4, 0.6],
          ],
        },
        { ...fill, on: false, source: "B" },
      ]);
      if (pixel(1, 2)[0] !== 255 || pixel(42, 22)[1] < 250 || pixel(32, 24)[1] !== 0)
        throw new Error("Incorrect deck projection");
      const blend = draw([{ ...fill, source: "B", edges: [0.5, 0, 0, 0] }]);
      if (blend(1, 2)[2] > 30 || blend(32, 24)[2] !== 255)
        throw new Error("Incorrect projection blend");
      const lose = warp.canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context");
      if (lose) {
        const event = (name: string) =>
          new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("Missing " + name)), 5000);
            warp.canvas.addEventListener(
              name,
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true },
            );
          });
        const lost = event("webglcontextlost");
        lose.loseContext();
        await lost;
        // Let the lost event finish dispatching before requesting restoration.
        await new Promise((r) => setTimeout(r));
        const restored = event("webglcontextrestored");
        lose.restoreContext();
        await restored;
        if (draw([fill])(2, 2)[0] !== 255) throw new Error("Projection did not recover");
      }
    } finally {
      warp.dispose();
    }
  });
  function testEffect(mode: string, effect: Effect) {
    check(mode, async () => {
      const draw = (t: number) => gpu.render(a, b, t, effect);
      if ((await draw(0)) !== a || (await draw(1)) !== b)
        throw new Error(effect.type + " changed a cut");
      const mid = await draw(0.5);
      const pixels = mid.getContext("2d")!.getImageData(0, 0, a.width, a.height).data;
      let red = 0,
        blue = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        red += pixels[i];
        blue += pixels[i + 2];
      }
      if (!red || !blue) throw new Error(effect.type + " did not mix both inputs");
      if (effect.type === "luma" && (pixels[2] < 250 || pixels[4 * (a.width - 1)] < 48))
        throw new Error("Luma did not reveal the bright half first");
      if (effect.type === "fade" && Math.abs(pixels[0] - 128) > 1)
        throw new Error(`Incorrect fade midpoint, red=${pixels[0]}, expected 128`);
      const snapshot = mid.toDataURL();
      await draw(0.85);
      if ((await draw(0.5)).toDataURL() !== snapshot)
        throw new Error(effect.type + " changed on reverse");
    });
  }
  for (const type of effects) if (type !== "custom") testEffect(type, { type });
  testEffect("hard vertical wipe", { type: "wipe", angle: 90, softness: 0 });
  for (const [name, shader] of Object.entries(transitionExamples))
    testEffect(name, { type: "custom", shader });
  check("invalid shader endpoints", async () => {
    const invalid: Effect = { type: "custom", shader: "invalid" };
    if ((await gpu.render(a, b, 0, invalid)) !== a || (await gpu.render(a, b, 1, invalid)) !== b)
      throw new Error("Shader changed endpoints");
  });
  const wide = bars("red", "red", 64, 32),
    square = bars("blue", "blue", 32, 32);
  for (const path of ["shader", "plain"])
    check(path + " fit", async () => {
      const output = new Output();
      try {
        for (const [first, second] of [
          [wide, square],
          [square, wide],
        ]) {
          const mid =
            path === "shader"
              ? await gpu.render(first, second, 0.5, { type: "fade" })
              : output.picture;
          if (path === "plain") output.mix(first, second, 0.5, initialShow(0));
          if (mid.width !== 64 || mid.height !== 32)
            throw new Error("Mix changed shape on reversal");
          const row = mid.getContext("2d")!.getImageData(0, 16, 64, 1).data;
          // Canvas2D can round a half-strength channel down to 126 on the CPU.
          const tolerance = path === "plain" ? 3 : 1;
          for (let x = 0; x < 64; x++) {
            const red = row[x * 4];
            const blue = row[x * 4 + 2];
            const expectedBlue = x >= 16 && x < 48 ? 128 : 0;
            if (Math.abs(red - 128) > tolerance || Math.abs(blue - expectedBlue) > tolerance)
              throw new Error(
                `Incorrect square fit at x=${x}, red=${red}, blue=${blue}, expected 128 and ${expectedBlue}`,
              );
          }
        }
      } finally {
        output.dispose();
      }
    });
  try {
    return await runContractSuites([{ name: "transitions", contracts }], record);
  } finally {
    gpu.dispose();
  }
}
