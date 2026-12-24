import { useEffect, useRef } from "react";
import { hasMotion } from "@src/ui/spring";
import { drawLayers, type Layer } from "utils/layers";
import s from "./styles.module.css";

const MOST = 1024;
const FLASH_MS = 900;

let checks: HTMLCanvasElement | null = null;
/** Black and white squares, which show on any picture. */
const checkered = () => {
  if (checks) return checks;
  checks = document.createElement("canvas");
  checks.width = checks.height = 4;
  const context = checks.getContext("2d");
  if (!context) return checks;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, 4, 4);
  context.fillStyle = "#000";
  context.fillRect(0, 0, 2, 2);
  context.fillRect(2, 2, 2, 2);
  return checks;
};

/** Shows where an area lies: for a moment when it is chosen, and as long as its row is pointed at. */
export const AreaGlow = ({ chosen, pointed }: { chosen: Layer | null; pointed: Layer | null }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const area = pointed ?? chosen;
  const latestRef = useRef(area);
  latestRef.current = area;
  useEffect(() => {
    const canvas = ref.current;
    const layer = latestRef.current;
    if (!canvas || layer?.kind !== "area" || !canvas.clientWidth) return;
    if (!pointed && !hasMotion(canvas)) return;
    const scale = Math.min(1, MOST / Math.max(canvas.clientWidth, canvas.clientHeight));
    canvas.width = Math.max(1, canvas.clientWidth * scale);
    canvas.height = Math.max(1, canvas.clientHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) return;
    drawLayers(context, [{ ...layer, hidden: false }], { changing: true, areas: true });
    context.globalCompositeOperation = "source-in";
    const pattern = context.createPattern(checkered(), "repeat");
    if (pattern) context.fillStyle = pattern;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const animation = canvas.animate?.(
      pointed ? [{ opacity: 0.45 }, { opacity: 0.45 }] : [{ opacity: 0.7 }, { opacity: 0 }],
      { duration: pointed ? 1 : FLASH_MS, easing: "ease-out", fill: pointed ? "forwards" : "none" },
    );
    return () => animation?.cancel();
  }, [area?.id, pointed]);
  return <canvas ref={ref} className={s.glow} data-pointed={Boolean(pointed)} aria-hidden="true" />;
};
