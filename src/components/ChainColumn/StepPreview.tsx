import { t } from "@src/i18n";
import { useEffect, useLayoutEffect, useRef } from "react";
import { cx } from "@src/ui/cx";
import s from "./styles.module.css";

const MAX_SIZE = 200;
// Sharp on dense screens at the size of a stop.
const STOP_SIZE = 96;

type StepPreviewProps = {
  name: string;
  /** Read every frame, so the preview follows video and animation. */
  getCanvas: (maxSide: number) => HTMLCanvasElement | null;
  /** For a glance: drawn ten times a second instead of with every frame. */
  brief?: boolean;
  large?: boolean;
  /** Takes the place of a stop on the line, and is drawn four times a second. */
  stop?: boolean;
  /** Keeps a place of this shape until the picture is there. */
  like?: { width: number; height: number } | null;
};

const BRIEF_MS = 100;
const STOP_MS = 250;

/** The image as it looks right after one filter. */
export const StepPreview = ({
  name,
  getCanvas,
  brief = false,
  large = false,
  stop = false,
  like,
}: StepPreviewProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const getCanvasRef = useRef(getCanvas);
  useEffect(() => {
    getCanvasRef.current = getCanvas;
  });

  // Before the first paint, as what is around it is placed by its size.
  useLayoutEffect(() => {
    let frame = 0;
    let drawnAt = -Infinity;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const now = performance.now();
      if (now - drawnAt < (stop ? STOP_MS : brief ? BRIEF_MS : 0)) return;
      drawnAt = now;
      const target = canvasRef.current;
      const maxSide = large ? 1024 : stop ? STOP_SIZE : MAX_SIZE;
      const source = getCanvasRef.current(maxSide);
      const shape = source?.width ? source : like;
      if (!target || !shape?.width || !shape.height) return;
      const scale = Math.min(1, maxSide / Math.max(shape.width, shape.height));
      const width = Math.max(1, Math.round(shape.width * scale));
      const height = Math.max(1, Math.round(shape.height * scale));
      if (target.width !== width) target.width = width;
      if (target.height !== height) target.height = height;
      if (!source?.width) {
        // Soon there, so it looks again on the next frame.
        drawnAt = -Infinity;
        return;
      }
      const context = target.getContext("2d");
      context?.clearRect(0, 0, width, height);
      context?.drawImage(source, 0, 0, width, height);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [brief, stop, large]);

  return (
    <canvas
      ref={canvasRef}
      className={large ? undefined : stop ? s.picture : cx(s.preview, brief && s.brief)}
      width={MAX_SIZE}
      height={0}
      {...(stop
        ? { "aria-hidden": true }
        : { role: "img", "aria-label": t("The image after {name}", { name }) })}
    />
  );
};
