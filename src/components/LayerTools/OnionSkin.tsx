import { useEffect, useRef } from "react";
import { drawLayers, type Layer } from "utils/layers";
import s from "./styles.module.css";

const MOST = 2048;

/** The frame before, seen through the one that is drawn on. */
export const OnionSkin = ({ layers }: { layers: Layer[] }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight].map(
      (side) => side * devicePixelRatio,
    );
    const scale = Math.min(1, MOST / Math.max(1, width, height));
    canvas.width = Math.max(1, width * scale);
    canvas.height = Math.max(1, height * scale);
    const context = canvas.getContext("2d");
    if (context) drawLayers(context, layers, { changing: true });
  }, [layers]);
  return <canvas ref={ref} className={s.onion} data-onion aria-hidden="true" />;
};
