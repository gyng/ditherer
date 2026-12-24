import { memo, useEffect, useRef } from "react";
import { getOrderedThresholdMapPreview } from "@gyng/ditherer-filters";
import { drawThresholdPattern } from "./helpers";
import s from "./FilterControls.module.css";

/** A small picture of a threshold map, repeated as it is over an image. */
export const ThresholdPattern = memo(({ map, polarity }: { map: string; polarity: string }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvasRef.current)
      drawThresholdPattern(
        canvasRef.current,
        getOrderedThresholdMapPreview(map, polarity).thresholdMap,
      );
  }, [map, polarity]);
  return <canvas ref={canvasRef} className={s.threshold} aria-hidden="true" />;
});
