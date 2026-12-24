import { useLayoutEffect, useRef } from "react";
import { drawLayers, type Layer } from "utils/layers";
import s from "./styles.module.css";

/** Without automatic filtering, shows changed layers over the last result until the next one. */
export const PendingLayers = ({ layers, result }: { layers: Layer[]; result: unknown }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const appliedRef = useRef({ layers, result });
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (appliedRef.current.result !== result) appliedRef.current = { layers, result };
    const isPending = appliedRef.current.layers !== layers;
    canvas.width = isPending ? Math.max(1, canvas.clientWidth * devicePixelRatio) : 1;
    canvas.height = isPending ? Math.max(1, canvas.clientHeight * devicePixelRatio) : 1;
    const context = canvas.getContext("2d");
    if (isPending && context) drawLayers(context, layers, true);
  }, [layers, result]);
  return <canvas ref={canvasRef} className={s.pending} aria-hidden="true" />;
};
