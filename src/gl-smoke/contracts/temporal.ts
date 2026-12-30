import { filterIndex, type FilterDefinition } from "@gyng/ditherer-filters";
import { estimateMotionField } from "../../../packages/ditherer-filters/src/utils/motionField";
import { MOTION_SOURCE } from "../../../packages/ditherer-filters/src/utils/motionVectors";

type Rgba = [number, number, number, number];
type Result = { ok: true } | { ok: false; reason: string };
type Step = { color: Rgba; options?: Record<string, unknown> };

const SIZE = 4;
const grey = (level: number): Step => ({ color: [level, level, level, 255] });

const solid = ([r, g, b, a]: Rgba) => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = `rgba(${r}, ${g}, ${b}, ${a / 255})`;
  context.fillRect(0, 0, SIZE, SIZE);
  return canvas;
};
const gradient = () => {
  const canvas = solid([0, 0, 0, 255]);
  const context = canvas.getContext("2d")!;
  for (let y = 0; y < SIZE; y += 1)
    for (let x = 0; x < SIZE; x += 1) {
      context.fillStyle = `rgb(${x * 60}, ${y * 60}, ${(x + y) * 30})`;
      context.fillRect(x, y, 1, 1);
    }
  return canvas;
};
const pixels = (canvas: HTMLCanvasElement) => [
  ...canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data,
];
const bytes = (color: Rgba) =>
  Uint8ClampedArray.from({ length: SIZE * SIZE * 4 }, (_, i) => color[i % 4]);
const floats = (color: Rgba) =>
  Float32Array.from({ length: SIZE * SIZE * 4 }, (_, i) => color[i % 4]);

const draw = (
  filter: FilterDefinition,
  input: HTMLCanvasElement,
  options: Record<string, unknown>,
) => pixels(filter.func(input, { ...filter.defaults, ...options }) as HTMLCanvasElement);

/** Runs frames of one color through a filter, and returns the first pixel of each result. */
const play = (name: string, frames: Step[], options: Record<string, unknown> = {}) =>
  frames.map(({ color, options: own }, frame) =>
    draw(filterIndex[name], solid(color), {
      ...options,
      ...own,
      _frameIndex: frame,
      _isAnimating: true,
    }).slice(0, 4),
  );

/** Halfway between two levels in linear light, as light adds up on film. */
const mixLight = (a: number, b: number) => {
  const toLinear = (v: number) =>
    v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
  const mean = (toLinear(a) + toLinear(b)) / 2;
  return 255 * (mean <= 0.0031308 ? mean * 12.92 : 1.055 * mean ** (1 / 2.4) - 0.055);
};
const near = (value: number, wanted: number) => Math.abs(value - wanted) <= 2;

/** Blotches on noise, and a flat corner where every step matches equally well. */
const movingPixels = (width: number, height: number, shift: number) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const noise = ((x * 73 + y * 151 + shift * 37) % 29) - 14;
      const flat = x < width / 3 && y < height / 3;
      for (let channel = 0; channel < 3; channel += 1) {
        const wave = Math.sin((x + shift) / (3 + channel)) * Math.cos((y - shift) / (4 + channel));
        data[at + channel] = flat ? 90 : 128 + 90 * wave + noise;
      }
      data[at + 3] = 255;
    }
  return data;
};

/** What filters that work over time do with small, known frames. */
const CASES: Record<string, () => boolean> = {
  "ABA Bounce shows the first frame's change again on the third beat": () => {
    const out = play("ABA Bounce", [grey(10), grey(120), grey(240)], { strength: 1 });
    return near(out[0][0], 10) && near(out[1][0], 120) && near(out[2][0], 0);
  },
  "ABA Ghost mixes the first two beats": () => {
    const options = { ghostMix: 0.5, persistence: 0, flash: 1 };
    return near(play("ABA Ghost", [grey(0), grey(100), grey(200)], options)[2][0], 50);
  },
  "ABA Ghost lingers into the next round": () => {
    const options = { ghostMix: 1, persistence: 0.9, flash: 1 };
    return play("ABA Ghost", [grey(0), grey(100), grey(200), grey(0)], options)[3][0] > 0;
  },
  "ABA Rebound overshoots": () =>
    play("ABA Rebound", [grey(20), grey(40), grey(100)], { strength: 2, threshold: 0 })[2][0] >=
    150,
  "Flicker mixes the live picture with the last beat": () => {
    const options = { mode: "LIVE_GHOST", amount: 0.5, flash: 1 };
    return near(play("Flicker", [grey(0), grey(60), grey(200)], options)[2][0], 100);
  },
  "Long Exposure blends with its last output": () => {
    const [[r, g, b]] = play("Long Exposure", [{ color: [200, 100, 50, 255] }], {
      mode: "BLEND",
      blendFactor: 0.5,
      _prevOutput: bytes([100, 50, 0, 255]),
    });
    return near(r, mixLight(200, 100)) && near(g, mixLight(100, 50)) && near(b, mixLight(50, 0));
  },
  "Time Median takes the middle of the newest frames": () => {
    const levels = [10, 20, 30, 40, 50, 60, 70, 80, 90];
    const out = play("Time Median", levels.map(grey), { windowSize: 5 });
    return out[4][0] === 30 && out[6][0] === 50 && out[8][0] === 70;
  },
  "Long Exposure fades to the very end": () =>
    play("Long Exposure", [grey(0)], {
      mode: "MAX",
      decay: 0.01,
      _prevOutput: bytes([20, 20, 20, 255]),
    })[0][0] === 19,
  "Motion Analysis cools down where nothing moves": () => {
    const [[r]] = play("Motion Analysis", [grey(100)], {
      source: "PREVIOUS_FRAME",
      renderMode: "ACCUMULATED_HEAT",
      colorMap: "INFERNO",
      coolRate: 0.05,
      _prevInput: bytes([100, 100, 100, 255]),
      _prevOutput: bytes([200, 32, 85, 255]),
    });
    return r > 170 && r < 200;
  },
  "Oscilloscope leaves its trail where the beam was": () => {
    const last = bytes([0, 0, 0, 255]);
    last.fill(200, 0, SIZE * 4);
    const out = draw(filterIndex.Oscilloscope, solid([0, 0, 0, 255]), {
      persistence: 0.9,
      noiseFloor: 0,
      graticule: false,
      bloom: 0,
      intensity: 0,
      _prevOutput: last,
    });
    return out[0] > 150 && out[SIZE * (SIZE - 1) * 4] < 50;
  },
  "Scene Separation keeps what moves": () => {
    const [[r, , , a]] = play("Scene Separation", [{ color: [200, 50, 50, 255] }], {
      mode: "FOREGROUND",
      background: "TRANSPARENT",
      threshold: 20,
      feather: 0,
      _ema: floats([0, 0, 0, 255]),
    });
    return near(r, 200) && a === 255;
  },
  "Scene Separation freezes the first picture from a bitmap renderer": () => {
    const frame = new OffscreenCanvas(SIZE, SIZE);
    frame.getContext("2d")!.drawImage(solid(grey(72).color), 0, 0);
    const source = document.createElement("canvas");
    source.width = source.height = SIZE;
    source.getContext("bitmaprenderer")!.transferFromImageBitmap(frame.transferToImageBitmap());
    const filter = filterIndex["Scene Separation"];
    const options = { mode: "FREEZE_STILL", frozenFrame: "FIRST" };
    draw(filter, source, { ...options, _frameIndex: 0 });
    const next = grey(180).color;
    const [r] = draw(filter, solid(next), { ...options, _frameIndex: 1, _ema: floats(next) });
    return near(r, 72);
  },
  "Scene Separation finds the background": () => {
    const [[r, g, b]] = play("Scene Separation", [grey(220)], {
      mode: "BACKGROUND",
      threshold: 10,
      feather: 0,
      learnRate: 0.02,
      _ema: floats([20, 30, 40, 255]),
    });
    return r < 100 && g < 110 && b < 120;
  },
  "Motion Analysis shows the difference": () => {
    const [[r, g, b]] = play("Motion Analysis", [grey(100)], {
      source: "PREVIOUS_FRAME",
      renderMode: "DIFFERENCE",
      threshold: 5,
      _prevInput: bytes([0, 0, 0, 255]),
    });
    return r > 64 && r === g && g === b;
  },
  "Motion Analysis gathers heat": () => {
    const [[r, g, b]] = play("Motion Analysis", [grey(255)], {
      renderMode: "ACCUMULATED_HEAT",
      colorMap: "HOT",
      accumRate: 0.1,
      coolRate: 0.01,
      _ema: floats([0, 0, 0, 255]),
      _prevOutput: bytes([0, 0, 0, 255]),
    });
    return r + g + b > 0;
  },
  "Ink Drying leaves a trace": () => {
    const options = {
      inkThreshold: 220,
      darkenAmount: 1,
      paperBleed: 0.5,
      dryRate: 0.05,
      edgeShrink: 0.4,
    };
    const out = play("Ink Drying", [grey(0), grey(255)], options);
    return out[0][0] < 50 && out[1][0] < 255;
  },
  "Ink Drying has distinct pens": () => {
    const [pen, marker] = ["FOUNTAIN_PEN", "MARKER_BLEED"].map((style) =>
      play("Ink Drying", [grey(0), grey(255)], { style })[1].join(),
    );
    return pen !== marker;
  },
  "Poster Hold holds a band": () => {
    const options = { levels: 2, holdThreshold: 0, releaseSpeed: 0.25 };
    return play("Poster Hold", [grey(0), grey(255)], options).every(([r]) => r === 0);
  },
  "CRT Degauss leaves the picture alone until it is triggered": () => {
    const input = gradient();
    const before = pixels(input).join();
    return [
      { _frameIndex: 0, _isAnimating: false },
      { _frameIndex: 3, _isAnimating: true, triggerMode: "MANUAL" },
    ].every((options) => draw(filterIndex["CRT Degauss"], input, options).join() === before);
  },
  "A manual CRT pulse changes the picture only for the requested frames": () => {
    const input = gradient();
    const before = pixels(input).join();
    const at = (frame: number) =>
      draw(filterIndex["CRT Degauss"], input, {
        _frameIndex: frame,
        _isAnimating: true,
        _crtBurstFrame: 7,
        triggerMode: "MANUAL",
        duration: 6,
      }).join();
    const burst = at(7);
    return burst !== before && at(7) === burst && at(13) === before;
  },
  "Motion vectors are the same from the GPU and the CPU": () =>
    Object.values(MOTION_SOURCE).every((mode, i) => {
      // Sizes that leave cut-off blocks on both sides, and gaps between blocks.
      const [width, height] = [61, 43];
      const request = {
        current: movingPixels(width, height, 2),
        previous: movingPixels(width, height, 0),
        width,
        height,
        cellSize: 5 + i,
        stride: i % 2 ? 11 + i : 5 + i,
        searchRadius: 1 + i,
        mode,
      };
      const [gpu, cpu] = [true, false].map((useGL) => estimateMotionField(request, 20, useGL));
      return (
        gpu.onGPU &&
        cpu.vectors.some(({ magnitude }) => magnitude > 0) &&
        JSON.stringify(gpu.vectors) === JSON.stringify(cpu.vectors)
      );
    }),
  "Datamosh is the same from the GPU and the CPU": () => {
    const [width, height] = [61, 43];
    const [input, before, held] = [2, 0, 9].map((shift) => movingPixels(width, height, shift));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.putImageData(new ImageData(input, width, height), 0, 0);
    const [gpu, cpu] = [true, false].map((_webglAcceleration) =>
      draw(filterIndex.Datamosh, canvas, {
        blockSize: 7,
        corruptChance: 0.4,
        motionThreshold: 8,
        _frameIndex: 5,
        _prevInput: before,
        _prevOutput: held,
        _webglAcceleration,
      }).join(),
    );
    return gpu === cpu && gpu !== pixels(canvas).join();
  },
  "A large vectorscope looks the same from the GPU and the CPU": () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 480;
    const context = canvas.getContext("2d")!;
    context.putImageData(new ImageData(movingPixels(480, 480, 1), 480, 480), 0, 0);
    const [gpu, cpu] = [true, false].map((_webglAcceleration) =>
      draw(filterIndex.Vectorscope, canvas, { _webglAcceleration }),
    );
    return gpu.every((value, i) => Math.abs(value - cpu[i]) <= 4);
  },
  "Camera Shake moves from frame to frame": () => {
    const options = { amountX: 30, amountY: 24, rotation: 8, inertia: 0.2, frequency: 4 };
    const [first, later] = [0, 9].map((_frameIndex) =>
      draw(filterIndex["Camera Shake"], gradient(), { ...options, _frameIndex }).join(),
    );
    return first !== later;
  },
  "Camera Shake without any shake leaves the picture alone": () => {
    const options = { amountX: 0, amountY: 0, rotation: 0, zoomJitter: 0, _frameIndex: 5 };
    const input = gradient();
    return draw(filterIndex["Camera Shake"], input, options).join() === pixels(input).join();
  },
  "Delay shows the frame from as long ago as it is set to": () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const context = canvas.getContext("2d")!;
    // What it shows is the gray of the frame it is from.
    const seen = (steps: [gray: number, frame: number, frames: number, still?: boolean][]) =>
      steps
        .map(([gray, _frameIndex, frames, still = false]) => {
          context.fillStyle = `rgb(${gray}, ${gray}, ${gray})`;
          context.fillRect(0, 0, SIZE, SIZE);
          return draw(filterIndex.Delay, canvas, { frames, _frameIndex, _isAnimating: !still })[0];
        })
        .join();
    return (
      // Until there are enough, the first one. A frame drawn twice counts once.
      seen([
        [10, 0, 2],
        [11, 1, 2],
        [12, 2, 2],
        [13, 3, 2],
        [14, 3, 2],
      ]) === "10,10,10,11,11" &&
      // The setting can change on the way.
      seen([
        [15, 4, 1],
        [16, 5, 4],
        [17, 6, 2],
      ]) === "14,12,15" &&
      // From the start again, as in a second export, and after it was off.
      seen([
        [20, 0, 2],
        [21, 1, 2],
        [30, 60, 2],
      ]) === "20,20,30" &&
      // A still has no earlier frames, and leaves none.
      seen([
        [90, 61, 2, true],
        [91, 62, 2, true],
        [50, 63, 2],
      ]) === "90,91,50" &&
      // A pause keeps the earlier ones, until the picture is another.
      seen([
        [51, 64, 2],
        [52, 65, 2],
        [52, 66, 2, true],
        [52, 67, 1, true],
        [90, 68, 2, true],
        [52, 69, 2, true],
      ]) === "50,50,50,51,90,52"
    );
  },
};

export const runTemporalBehavior = (): Result => {
  const wrong = Object.entries(CASES).flatMap(([name, check]) => {
    try {
      return check() ? [] : [name];
    } catch (error) {
      return [`${name} (${String(error)})`];
    }
  });
  return wrong.length === 0 ? { ok: true } : { ok: false, reason: `Not true: ${wrong.join("; ")}` };
};

const moving = (frame: number, shift: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = `rgb(${40 + shift}, ${150 - shift}, ${90 + frame * 12})`;
  context.fillRect(0, 0, 32, 32);
  context.fillStyle = "white";
  context.fillRect((frame * 4 + shift) % 24, 8, 8, 14);
  return canvas;
};

/**
 * The same filter twice in a chain: what one entry remembers must not reach the other.
 * Also draws a frame twice, which must not count as another frame for those named here.
 */
export const runEntriesApart = (): Result => {
  const wrong: string[] = [];
  for (const [name, filter] of Object.entries(filterIndex)) {
    if (!filter.temporal) continue;
    // Glitch answers later, through an event.
    const first = filter.func(moving(0, 0), { ...filter.defaults, _frameIndex: 0 });
    if (!first || typeof first !== "object" || !("getContext" in first)) continue;
    const run = (withOther: boolean) => {
      let last: number[] = [];
      for (let frame = 0; frame < 6; frame += 1) {
        const options = { _frameIndex: frame, _isAnimating: true, _hasVideoInput: true };
        last = draw(filter, moving(frame, 0), { ...options, _chainIndex: 0 });
        if (withOther) draw(filter, moving(frame, 9), { ...options, _chainIndex: 1 });
      }
      return last;
    };
    const alone = run(false);
    // Some draw chance anew each time, and cannot be compared.
    if (run(false).some((value, i) => Math.abs(value - alone[i]) > 1)) continue;
    if (run(true).some((value, i) => Math.abs(value - alone[i]) > 1)) wrong.push(name);
  }
  for (const name of ["Poster Hold", "ABA Ghost", "Ink Drying"]) {
    const filter = filterIndex[name];
    if (!filter) return { ok: false, reason: `${name} is missing` };
    const options = { _frameIndex: 0, _isAnimating: true, _hasVideoInput: true };
    const once = draw(filter, moving(0, 0), options);
    const again = draw(filter, moving(0, 0), options);
    if (again.some((value, i) => Math.abs(value - once[i]) > 1)) wrong.push(`${name} drawn again`);
  }
  return wrong.length ? { ok: false, reason: wrong.join(", ") } : { ok: true };
};
