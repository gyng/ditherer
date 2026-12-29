import type { Page } from "@playwright/test";

// Count live handles, not cumulative calls. No instrumentation in production.
export async function watchShow(page: Page) {
  await page.addInitScript(() => {
    const timeouts = new Set<number>(),
      intervals = new Set<number>();
    const timeout = window.setTimeout.bind(window),
      interval = window.setInterval.bind(window);
    const clear = window.clearTimeout.bind(window);
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      if (typeof fn !== "function") return timeout(fn, ms, ...args);
      const id = timeout(() => {
        timeouts.delete(id);
        fn.apply(window, args);
      }, ms);
      timeouts.add(id);
      return id;
    }) as typeof window.setTimeout;
    window.setInterval = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      const id = interval(fn, ms, ...args);
      intervals.add(id);
      return id;
    }) as typeof window.setInterval;
    const cancel = (id?: number) => {
      if (id !== undefined) {
        timeouts.delete(id);
        intervals.delete(id);
      }
      clear(id);
    };
    Object.assign(window, { clearTimeout: cancel, clearInterval: cancel });
    const videos = new Set<WeakRef<HTMLVideoElement>>();
    const create = document.createElement.bind(document);
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const element = create(tag, options);
      if (element instanceof HTMLVideoElement) videos.add(new WeakRef(element));
      return element;
    }) as typeof document.createElement;
    Object.assign(window, {
      showSample: () => {
        let videoSources = 0;
        for (const ref of videos) {
          const video = ref.deref();
          if (!video) videos.delete(ref);
          else if (video.srcObject || video.getAttribute("src")) videoSources++;
        }
        return { timers: timeouts.size + intervals.size, videoSources };
      },
    });
  });
  const cdp = await page.context().newCDPSession(page);
  // After End show, workers can disappear while we check the remaining media.
  const sampleMedia = () =>
    page.evaluate(() =>
      (
        window as unknown as { showSample: () => { timers: number; videoSources: number } }
      ).showSample(),
    );
  const sample = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const { jsEventListeners } = await cdp.send("Memory.getDOMCounters");
    const { usedSize: heap, backingStorageSize: buffers } = await cdp.send("Runtime.getHeapUsage");
    const main = await sampleMedia();
    const poolSize = () =>
      (
        globalThis as unknown as { __glDiag?: { getPoolSizes: () => { texPool: number } } }
      ).__glDiag?.getPoolSizes().texPool ?? 0;
    const textures = await Promise.all([
      page.evaluate(poolSize),
      ...page.workers().map((worker) => worker.evaluate(poolSize)),
    ]);
    return {
      ...main,
      heap,
      buffers,
      jsEventListeners,
      workers: page.workers().length,
      textures: textures.reduce((sum, n) => sum + n, 0),
    };
  };
  return { sample, sampleMedia, close: () => cdp.detach() };
}

type Sample = Awaited<ReturnType<Awaited<ReturnType<typeof watchShow>>["sample"]>>;
export const listenerWindow = 5;
export function checkGrowth(samples: readonly Sample[]) {
  const base = samples[0],
    now = samples.at(-1)!;
  const check = (key: keyof Sample, allowance: number) => {
    if (now[key] > base[key] + allowance)
      throw new Error(`${key} grew from ${base[key]} to ${now[key]} (allowed +${allowance})`);
  };
  check("heap", 32 * 1024 * 1024);
  check("buffers", 32 * 1024 * 1024);
  check("timers", 6);
  check("workers", 0);
  check("textures", 4);
  check("videoSources", 1);

  // Chrome's listener count swings by up to 50 between identical sets.
  // Catch steady growth early and a rising floor even with that noise.
  if (samples.length < listenerWindow) return;
  const counts = (sample: Sample) => sample.jsEventListeners;
  const first = samples.slice(0, listenerWindow).map(counts);
  const recent = samples.slice(-listenerWindow).map(counts);
  if (
    recent.every((n, i) => !i || n > recent[i - 1]) ||
    Math.min(...recent) > Math.min(...first) + 50
  )
    throw new Error(`Growing listeners (first ${first.join(", ")}, recent ${recent.join(", ")})`);
}
