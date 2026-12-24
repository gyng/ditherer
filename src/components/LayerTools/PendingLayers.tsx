import { useLayoutEffect, useRef } from "react";
import { drawLayers, sameLayers, type Layer } from "utils/layers";
import s from "./styles.module.css";

/** Browsers give up on a canvas as large as a picture zoomed far in. */
const MOST = 2048;

/** Without automatic filtering, shows layers over a result that was made without them. */
export const PendingLayers = ({
  layers,
  applied,
}: {
  layers: Layer[];
  applied: Layer[] | null;
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Those above the filters are on the result at once.
  const waiting = layers.filter(({ above }) => !above);
  const isPending =
    applied !== null &&
    waiting.length > 0 &&
    !sameLayers(
      waiting,
      applied.filter(({ above }) => !above),
    );
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = canvas.clientWidth * devicePixelRatio;
    const height = canvas.clientHeight * devicePixelRatio;
    const scale = Math.min(1, MOST / Math.max(1, width, height));
    canvas.width = Math.max(1, width * scale);
    canvas.height = Math.max(1, height * scale);
    const context = canvas.getContext("2d");
    if (context) drawLayers(context, waiting, { changing: true, areas: true });
  }, [layers, isPending]);
  return isPending ? (
    <canvas ref={canvasRef} className={s.pending} data-pending aria-hidden="true" />
  ) : null;
};
