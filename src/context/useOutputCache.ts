import { useCallback, useRef, type RefObject } from "react";
import { releasePooledCanvas, takePooledCanvas } from "@gyng/ditherer-filters";
import type { ChainEntry, FilterReducerState } from "reducers/filters";

/** A display-only copy. Never pass a scaled canvas back to a filter. */
export function copyPreview(frame: HTMLCanvasElement | OffscreenCanvas, limit: number) {
  if (!Number.isFinite(limit) || limit < 1 || !frame.width || !frame.height) return null;
  const scale = Math.min(1, Math.min(1024, limit) / Math.max(frame.width, frame.height));
  const width = Math.max(1, Math.round(frame.width * scale));
  const height = Math.max(1, Math.round(frame.height * scale));
  const copy = takePooledCanvas(width, height) as HTMLCanvasElement;
  let drawn = false;
  try {
    const context = copy.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.clearRect(0, 0, width, height);
    context.drawImage(frame, 0, 0, width, height);
    drawn = true;
    return copy;
  } catch {
    // A missing preview should never interrupt playback.
    return null;
  } finally {
    if (!drawn) releasePooledCanvas(copy);
  }
}

/**
 * Each filter's last picture, by entry id. Canvases come from a pool, and go back
 * to it only when nothing shows, caches or has pinned them.
 */
export const useOutputCache = (
  stateRef: RefObject<FilterReducerState>,
  providerUnmountedRef: RefObject<boolean>,
) => {
  const cachedOutputsRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  // Display-only images live outside the full-size cache. Pausing the video
  // must never make one a source for later filters.
  const thumbnails = useRef(
    new Map<string, { canvas: HTMLCanvasElement; at: number; frame: number }>(),
  );
  const latestFrame = useRef(0);
  const requests = useRef(new Map<string, number>());
  // Undefined uses the mounted still. Null means playback is waiting for
  // the matching input frame. Never read a newer video frame for Compare.
  const prepared = useRef<HTMLCanvasElement | null | undefined>(undefined);
  const sourceSize = useRef(0);
  const requestPreview = (id: string | null, maxSide: number, current: boolean) => {
    if (id === null) {
      sourceSize.current = Math.max(sourceSize.current, maxSide);
      const state = stateRef.current;
      if (prepared.current !== undefined) return prepared.current;
      return !state.convertGrayscale && state.inputCanvas instanceof HTMLCanvasElement
        ? state.inputCanvas
        : null;
    }
    requests.current.set(id, Math.max(maxSide, requests.current.get(id) ?? 0));
    const cached = cachedOutputsRef.current.get(id);
    if (cached) return cached;
    const sample = thumbnails.current.get(id);
    return sample && (!current || sample.frame === latestFrame.current) ? sample.canvas : null;
  };
  const getIntermediatePreview = (
    id: string | null,
    maxSide = 1024,
    compareWith?: string | null,
  ) => {
    // Markers can keep an older picture between samples. Compare needs
    // both sides from the same frame, even on its first draw after hover.
    const result = requestPreview(id, maxSide, compareWith !== undefined);
    if (compareWith !== undefined && !requestPreview(compareWith, maxSide, true)) return null;
    return result;
  };
  const takePreviewRequests = () => {
    const sizes = requests.current;
    if (sizes.size) requests.current = new Map();
    return sizes;
  };
  const clearThumbnails = useCallback(() => {
    requests.current.clear();
    for (const { canvas } of thumbnails.current.values()) releasePooledCanvas(canvas);
    thumbnails.current.clear();
  }, []);
  const commitThumbnails = (staged: Map<string, HTMLCanvasElement>) => {
    const frame = ++latestFrame.current;
    const now = performance.now();
    for (const [id, { canvas, at }] of thumbnails.current) {
      if (
        staged.has(id) ||
        now - at > 1000 ||
        !stateRef.current.chain.some((e) => e.id === id && e.enabled)
      ) {
        thumbnails.current.delete(id);
        releasePooledCanvas(canvas);
      }
    }
    for (const [id, canvas] of staged) thumbnails.current.set(id, { canvas, at: now, frame });
  };
  const deferredCanvasReleasesRef = useRef<Set<HTMLCanvasElement>>(new Set());
  const pinnedCanvasCountsRef = useRef<Map<HTMLCanvasElement, number>>(new Map());

  const canvasIsCached = useCallback(
    (canvas: HTMLCanvasElement) => Array.from(cachedOutputsRef.current.values()).includes(canvas),
    [],
  );

  const canvasIsPinned = useCallback(
    (canvas: HTMLCanvasElement) => (pinnedCanvasCountsRef.current.get(canvas) ?? 0) > 0,
    [],
  );

  const releaseOrDeferCanvas = useCallback(
    (canvas: HTMLCanvasElement) => {
      if (canvasIsCached(canvas)) return;
      if (
        canvasIsPinned(canvas) ||
        (!providerUnmountedRef.current && canvas === stateRef.current.outputImage)
      ) {
        deferredCanvasReleasesRef.current.add(canvas);
        return;
      }
      deferredCanvasReleasesRef.current.delete(canvas);
      releasePooledCanvas(canvas);
    },
    [canvasIsCached, canvasIsPinned],
  );

  const flushDeferredCanvasReleases = useCallback(
    (
      displayedCanvas: HTMLCanvasElement | OffscreenCanvas | null = providerUnmountedRef.current
        ? null
        : stateRef.current.outputImage,
    ) => {
      for (const canvas of deferredCanvasReleasesRef.current) {
        if (canvas === displayedCanvas || canvasIsCached(canvas) || canvasIsPinned(canvas))
          continue;
        deferredCanvasReleasesRef.current.delete(canvas);
        releasePooledCanvas(canvas);
      }
    },
    [canvasIsCached, canvasIsPinned],
  );

  const pinCachedCanvas = useCallback((canvas: HTMLCanvasElement) => {
    pinnedCanvasCountsRef.current.set(canvas, (pinnedCanvasCountsRef.current.get(canvas) ?? 0) + 1);
  }, []);

  const unpinCachedCanvas = useCallback(
    (canvas: HTMLCanvasElement) => {
      const count = pinnedCanvasCountsRef.current.get(canvas) ?? 0;
      if (count <= 1) pinnedCanvasCountsRef.current.delete(canvas);
      else pinnedCanvasCountsRef.current.set(canvas, count - 1);
      flushDeferredCanvasReleases();
    },
    [flushDeferredCanvasReleases],
  );

  const setPrepared = useCallback(
    (next: HTMLCanvasElement | null | undefined) => {
      const old = prepared.current;
      if (next === old) return;
      if (next) pinCachedCanvas(next);
      prepared.current = next;
      if (old) unpinCachedCanvas(old);
    },
    [pinCachedCanvas, unpinCachedCanvas],
  );
  const clearPrepared = useCallback(() => {
    sourceSize.current = 0;
    setPrepared(undefined);
  }, [setPrepared]);

  // Stills can reuse the grayscale canvas already made for the chain. A
  // playing source is mutable, so capture a bounded copy only on demand.
  const stageSource = (
    input: HTMLCanvasElement | OffscreenCanvas,
    grayscale: HTMLCanvasElement | null,
    playing: boolean,
  ) => {
    const size = Math.min(sourceSize.current, 1024);
    sourceSize.current = 0;
    const snapshot = playing && size > 0 ? copyPreview(grayscale ?? input, size) : null;
    return {
      commit: () => setPrepared(playing ? snapshot : (grayscale ?? undefined)),
      release: () => {
        if (snapshot) releaseOrDeferCanvas(snapshot);
      },
    };
  };

  const clearCachedOutputs = useCallback(() => {
    const canvases = new Set(cachedOutputsRef.current.values());
    cachedOutputsRef.current.clear();
    for (const canvas of canvases) releaseOrDeferCanvas(canvas);
  }, [releaseOrDeferCanvas]);

  // A cached step depends on every enabled stage before it. Semantic changes
  // at one chain position therefore invalidate that entry and the complete
  // downstream suffix, while preserving reusable upstream work.
  const evictCachedOutputsFromChainIndex = useCallback(
    (chainIndex: number, chain: readonly ChainEntry[] = stateRef.current.chain) => {
      if (chainIndex < 0 || chainIndex >= chain.length) return;
      const removedCanvases = new Set<HTMLCanvasElement>();
      for (let index = chainIndex; index < chain.length; index += 1) {
        const canvas = cachedOutputsRef.current.get(chain[index].id);
        if (canvas) removedCanvases.add(canvas);
        cachedOutputsRef.current.delete(chain[index].id);
      }
      const retainedCanvases = new Set(cachedOutputsRef.current.values());
      for (const canvas of removedCanvases) {
        if (!retainedCanvases.has(canvas)) releaseOrDeferCanvas(canvas);
      }
    },
    [releaseOrDeferCanvas],
  );

  const commitCachedOutputs = useCallback(
    (staged: Map<string, HTMLCanvasElement>) => {
      const replacedCanvases = new Set<HTMLCanvasElement>();
      for (const [id, canvas] of staged) {
        const previous = cachedOutputsRef.current.get(id);
        if (previous && previous !== canvas) replacedCanvases.add(previous);
        cachedOutputsRef.current.set(id, canvas);
      }
      staged.clear();
      for (const canvas of replacedCanvases) releaseOrDeferCanvas(canvas);
      flushDeferredCanvasReleases();
    },
    [flushDeferredCanvasReleases, releaseOrDeferCanvas],
  );

  const discardStagedOutputs = useCallback(
    (
      staged: Map<string, HTMLCanvasElement>,
      originalInput: HTMLCanvasElement | OffscreenCanvas,
    ) => {
      const canvases = new Set(staged.values());
      staged.clear();
      for (const canvas of canvases) {
        if (canvas !== originalInput) releaseOrDeferCanvas(canvas);
      }
    },
    [releaseOrDeferCanvas],
  );

  return {
    getIntermediatePreview,
    stageSource,
    clearPrepared,
    takePreviewRequests,
    clearThumbnails,
    commitThumbnails,
    cachedOutputsRef,
    releaseOrDeferCanvas,
    flushDeferredCanvasReleases,
    pinCachedCanvas,
    unpinCachedCanvas,
    clearCachedOutputs,
    evictCachedOutputsFromChainIndex,
    commitCachedOutputs,
    discardStagedOutputs,
  };
};
