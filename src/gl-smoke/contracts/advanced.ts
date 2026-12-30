import { filterIndex, getGLCtx, nearest } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult } from "../types";

type Draw = (
  name: string,
  image: ImageData,
  options: Record<string, unknown>,
) => Promise<Uint8ClampedArray>;

function signal(value: (x: number, y: number) => number) {
  const image = new ImageData(64, 32);
  for (let i = 0; i < image.width * image.height; i++) {
    const gray = value(i % image.width, Math.floor(i / image.width));
    image.data.fill(gray, i * 4, i * 4 + 3);
    image.data[i * 4 + 3] = 255;
  }
  return image;
}

// Use signals whose Fourier coefficients are known independently of the
// renderer. A real sinusoid has one conjugate pair, a flat field only DC.
export async function checkAdvancedSignals(draw: Draw, fft: boolean): Promise<CheckResult> {
  const errors: string[] = [];
  if (fft) {
    for (const gray of [0, 128]) {
      const flat = signal(() => gray);
      const out = await draw("FFT Phase Only", flat, {});
      if (out.some((v, i) => v !== flat.data[i])) errors.push(`Phase Only added noise to ${gray}`);
    }

    // One byte of contrast is still a real signal. The inverse amplitude of
    // the two unit-phase bins is 2 * gain/100 * 255 / sqrt(width * height).
    const wave = [1, 0, -1, 0];
    const faint = signal((x) => 128 + wave[x % 4]);
    const raised = await draw("FFT Phase Only", faint, { gain: 40 });
    const amplitude = (2 * 0.4 * 255) / Math.sqrt(faint.width * faint.height);
    if (
      raised.some((v, i) => {
        const target = i % 4 === 3 ? 255 : 128 + wave[(i >> 2) % 4] * amplitude;
        return Math.abs(v - target) > 1;
      })
    )
      errors.push("Phase Only lost a faint sinusoid or invented other frequencies");

    // Moving a cosine halfway to its opposite phase gives a sine. If the
    // pair turns in the same direction, the entire real signal disappears.
    for (const slope of [0, 4]) {
      const angle = (x: number, y: number) => (2 * Math.PI * (x + slope * y)) / 64;
      const input = signal((x, y) => 128 + 48 * Math.cos(angle(x, y)));
      const out = await draw("FFT Dephase", input, { amount: 0.5 });
      const sign = out[4 * 16] > 128 ? 1 : -1;
      const sine = signal((x, y) => 128 + sign * 48 * Math.sin(angle(x, y)));
      if (out.some((v, i) => Math.abs(v - sine.data[i]) > 2))
        errors.push(`Dephase lost the amplitude of a cosine (slope ${slope})`);
    }
  }

  // A live cell with one live neighbor survives only when the second
  // neighbor is strictly above the cutoff. Gray 144 used to round up.
  for (const last of [143, 144, 145]) {
    const input = signal((x, y) => (y === 4 && x >= 3 && x <= 5 ? (x === 5 ? last : 145) : 0));
    const out = await draw("Cellular Automata", input, {
      steps: 1,
      cellSize: 1,
      threshold: 144,
      palette: { ...nearest, options: { levels: 256 } },
    });
    if (out[4 * (4 * input.width + 4)] !== (last > 144 ? 145 : 0))
      errors.push(`Cellular Automata seeded a wrong neighbor at ${last}`);
  }
  return errors.length ? { ok: false, reason: errors.join(", ") } : { ok: true };
}

async function render(
  name: string,
  image: ImageData,
  options: Record<string, unknown>,
  bitmap: boolean,
) {
  const input = document.createElement("canvas");
  input.width = image.width;
  input.height = image.height;
  if (bitmap) {
    const context = input.getContext("bitmaprenderer");
    if (!context) throw Error(`Missing bitmap renderer for ${name}`);
    context.transferFromImageBitmap(await createImageBitmap(image));
  } else {
    input.getContext("2d")!.putImageData(image, 0, 0);
  }
  const filter = filterIndex[name];
  const out = canvasPixels(
    (await filter.func(input, {
      ...filter.defaults,
      _frameIndex: 0,
      _webglAcceleration: true,
      ...options,
    })) as HTMLCanvasElement,
  );
  if (!out || out.length !== image.data.length) throw Error(`${name} readback failed`);
  return out;
}

export async function runAdvancedContracts(): Promise<CheckResult> {
  const floats = !!getGLCtx()?.gl.getExtension("EXT_color_buffer_float");
  const signals = await checkAdvancedSignals(
    (name, image, options) => render(name, image, options, name === "Cellular Automata"),
    floats,
  );
  if (!signals.ok) return signals;

  // Switching to a different still of the same size should restart the
  // simulation regardless of which canvas context owns its pixels.
  const before = signal((x, y) => ((x + y) % 2 ? 40 : 220));
  const after = signal((x, y) => (x < 32 && y < 24 ? 254 : 15));
  const cases = ["Motion Vectors", "Infinite Call Windows"];
  if (floats) cases.push("Stable Fluids", "Reaction-Diffusion");
  for (const name of cases) {
    const simulation = name === "Stable Fluids" || name === "Reaction-Diffusion";
    const switched = async (bitmap: boolean) => {
      const settings = {
        _chainEntryId: name + bitmap,
        _webglAcceleration: simulation,
      };
      if (simulation) await render(name, before, settings, bitmap);
      return render(
        name,
        after,
        {
          ...settings,
          _frameIndex: 1,
          _prevInput: before.data,
          _prevOutput: before.data,
          display: "ARROWS",
        },
        bitmap,
      );
    };
    const regular = await switched(false);
    const transferred = await switched(true);
    if (regular.some((v, i) => v !== transferred[i]))
      return { ok: false, reason: `${name} changed after switching bitmap-backed pictures` };
  }
  return { ok: true };
}
