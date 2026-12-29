import { usePreviewColors, type PreviewColors } from "utils/previewColors";
import { frameTiming } from "utils/videoTiming";
import { useEffect, useRef, useState } from "react";
import { hasTemporalBehavior } from "@gyng/ditherer-filters";
import type { FilterOptionValues } from "@gyng/ditherer-filters";
import { renderPreview, type PreviewHistory } from "utils/renderPreview";
import { hasAnimatedOption, type PreviewStep } from "./items";

const FRAME_INTERVAL = 1000 / 15;

type Source = HTMLImageElement | HTMLCanvasElement;
interface PreviewOptions {
  savedColors?: Partial<PreviewColors> | undefined;
  /** Memoize this: new steps restart the preview and its temporal state. */
  steps: PreviewStep[] | null;
  source: Source | null;
  video: HTMLVideoElement | null;
  /** Longest side the filters run at. */
  maxSize: number;
  /** Changes a step's options on every frame. Memoize this too. */
  modulate?: ((options: FilterOptionValues, index: number) => FilterOptionValues) | null;
  /** Draws one frame and stops there. */
  still?: boolean;
  /** Called with the steps each time a frame of theirs is drawn. */
  onShown?: (steps: PreviewStep[]) => void;
  onFailure?: (failed: boolean) => void;
}

const sourceSize = (source: Source | HTMLVideoElement) => {
  if (source instanceof HTMLVideoElement) return [source.videoWidth, source.videoHeight];
  if (source instanceof HTMLImageElement) return [source.naturalWidth, source.naturalHeight];
  return [source.width, source.height];
};

/**
 * Draws a live preview into the canvas given to the returned ref. It stops when
 * the canvas goes away.
 */
export const usePreview = ({
  steps,
  source,
  video,
  maxSize,
  modulate = null,
  still = false,
  onShown,
  onFailure,
  savedColors,
}: PreviewOptions) => {
  const colors = usePreviewColors(savedColors);
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const input = video ?? source;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !steps || !input) return;

    const animate =
      !still &&
      (video !== null ||
        modulate !== null ||
        steps.some(({ entry }) => hasAnimatedOption(entry) || hasTemporalBehavior(entry)));
    const history: PreviewHistory = new Map();
    let frameIndex = 0;
    let stopped = false;
    let request = 0;
    onFailure?.(false);

    const show = (result: HTMLCanvasElement) => {
      if (stopped) return;
      canvas.width = result.width;
      canvas.height = result.height;
      context.drawImage(result, 0, 0);
      onShownRef.current?.(steps);
    };

    const draw = () => {
      if (video && video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const [sourceWidth, sourceHeight] = sourceSize(input);
      if (!sourceWidth || !sourceHeight) return;
      const scale = Math.min(1, maxSize / Math.max(sourceWidth, sourceHeight));
      const work = document.createElement("canvas");
      work.width = Math.max(1, Math.round(sourceWidth * scale));
      work.height = Math.max(1, Math.round(sourceHeight * scale));
      work
        .getContext("2d", { willReadFrequently: true })
        ?.drawImage(input, 0, 0, work.width, work.height);

      const fail = (error: unknown) => {
        if (stopped) return;
        cancelAnimationFrame(request);
        onFailure?.(true);
        console.warn("Preview failed:", error);
        show(work);
      };
      try {
        const result = renderPreview({
          input: work,
          colors,
          steps: steps.map(({ entry, options, mix, branch }, index) => ({
            name: entry.displayName,
            filter: entry.filter,
            options: modulate?.(options, index) ?? options,
            mix: mix ?? null,
            branch,
          })),
          history,
          ...frameTiming(input),
          frameIndex,
          isAnimating: animate,
          hasVideoInput: video !== null,
        });
        frameIndex += 1;
        if (!(result instanceof Promise)) return show(result);
        return result.then(show, fail);
      } catch (error) {
        fail(error);
      }
    };

    if (animate) {
      let nextDraw = -Infinity;
      const tick = (time: number) => {
        request = requestAnimationFrame(tick);
        if (time < nextDraw) return;
        const started = performance.now();
        // Slow filters leave the page and the other previews at least half the time.
        const finish = () => {
          nextDraw = time + Math.max(FRAME_INTERVAL, 2 * (performance.now() - started));
        };
        nextDraw = Infinity;
        const drawing = draw();
        if (drawing) void drawing.then(finish);
        else finish();
      };
      request = requestAnimationFrame(tick);
    } else {
      void draw();
    }
    return () => {
      stopped = true;
      cancelAnimationFrame(request);
    };
  }, [canvas, steps, source, video, maxSize, modulate, still, onFailure, colors]);

  return setCanvas;
};
