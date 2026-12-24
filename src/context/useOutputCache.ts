import { useCallback, useRef, type RefObject } from "react";
import { releasePooledCanvas } from "@gyng/ditherer-filters";
import type { ChainEntry, FilterReducerState } from "reducers/filters";

/**
 * Each filter's last picture, by entry id. Canvases come from a pool, and go back
 * to it only when nothing shows, caches or has pinned them.
 */
export const useOutputCache = (
  stateRef: RefObject<FilterReducerState>,
  providerUnmountedRef: RefObject<boolean>,
) => {
  const cachedOutputsRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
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
