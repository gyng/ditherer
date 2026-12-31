import { t } from "@src/i18n";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MouseEvent } from "react";
import { SCALING_ALGORITHM } from "@gyng/ditherer-filters";
import { useFilter } from "context/useFilter";
import { cx } from "@src/ui/cx";
import { hasMotion } from "@src/ui/spring";
import { Icon } from "@src/ui/Icon";
import { pressPicture } from "./pressPicture";
import { AreaGlow } from "components/LayerTools/AreaGlow";
import { DrawSurface } from "components/LayerTools/DrawSurface";
import { OnionSkin } from "components/LayerTools/OnionSkin";
import { PendingLayers } from "components/LayerTools/PendingLayers";
import { frameNow, layersAt } from "utils/frames";
import type { LayerTools } from "components/LayerTools/useLayerTools";
import { Dissolve } from "./Dissolve";
import { fitCanvas, type Size } from "./fit";
import type { Shown } from "./Readout";
import type { ShellApp } from "./types";
import { clampZoom, type ZoomControl } from "./useZoom";
import { useCameraDrag } from "./useCameraDrag";
import { useZoomGestures } from "./useZoomGestures";
import glitch from "@src/ui/glitch.module.css";
import s from "./Stage.module.css";

type StageProps = {
  app: ShellApp;
  zoom: ZoomControl;
  sideBySide: boolean;
  dropping: boolean;
  /** Asks for a file. */
  onOpen: () => void;
  /** Reports the space one canvas can fill. */
  onSpace: (space: { width: number; height: number }) => void;
  /** Reports what is drawn, and how wide it is on screen. */
  onShown: (shown: Shown) => void;
  onContextMenu: (event: MouseEvent) => void;
  tools: LayerTools;
  /** Gets the element for what filters place in the picture. */
  handles: (element: HTMLElement | null) => void;
};

const GAP = 24;

/** Shows for a moment that a click played or paused. */
type Mark = { id: number; icon: "play" | "pause" };

/** Keeps a zoomed picture out of the one beside it. */
const clipTo = (size: Size, space: Size, x: number, y: number, grown: number) => {
  const across = (size.width - space.width) / 2;
  const down = (size.height - space.height) / 2;
  const inset = [down - y, across + x, down + y, across - x];
  return `inset(${inset.map((side) => `${Math.max(0, side) / grown}px`).join(" ")})`;
};

export const Stage = ({
  app,
  zoom,
  sideBySide,
  dropping,
  onOpen,
  onSpace,
  onShown,
  onContextMenu,
  tools,
  handles,
}: StageProps) => {
  const { state, actions } = useFilter();
  const { layers, frame } = state;
  /** What the frame before has that this one has not. */
  const before = useMemo(
    () => (frame > 0 ? layers.filter((layer) => layer.frame === frame - 1) : null),
    [layers, frame],
  );
  const { canvas, compare, media, video } = app;
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [holding, setHolding] = useState(false);
  const dismissesRef = useRef(false);
  const [mark, setMark] = useState<Mark | null>(null);
  // Counts the files opened, as two can share a name. A video's frames are one file.
  const openedRef = useRef({ source: null as unknown, count: 0 });
  const current = state.video ?? state.inputImage;
  if (openedRef.current.source !== current)
    openedRef.current = { source: current, count: openedRef.current.count + 1 };
  const opened = openedRef.current.count;
  const inputNode = useRef<HTMLCanvasElement | null>(null);
  const setInput = useCallback(
    (node: HTMLCanvasElement | null) => {
      inputNode.current = node;
      canvas.input(node);
    },
    [canvas.input],
  );

  useEffect(() => {
    if (!stage) return;
    const measure = () => {
      const { paddingLeft, paddingRight, paddingTop, paddingBottom } = getComputedStyle(stage);
      setRoom({
        width: stage.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight),
        height: stage.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom),
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage]);

  const output = state.outputImage
    ? {
        width: Math.floor(state.outputImage.width * state.outputScale),
        height: Math.floor(state.outputImage.height * state.outputScale),
      }
    : { width: 0, height: 0 };

  // Two images sit whichever way leaves them larger.
  const crisp = state.scalingAlgorithm === SCALING_ALGORITHM.PIXELATED;
  const row = { width: (room.width - GAP) / 2, height: room.height };
  const column = { width: room.width, height: (room.height - GAP) / 2 };
  const stacked =
    sideBySide &&
    fitCanvas(output, column, 1, false).width > fitCanvas(output, row, 1, false).width;
  const space = !sideBySide ? room : stacked ? column : row;
  const fit = fitCanvas(output, space, window.devicePixelRatio, crisp);
  // Side by side, neither picture may grow over the gap between them.
  const view = !sideBySide
    ? space
    : stacked
      ? { width: space.width, height: fit.height }
      : { width: fit.width, height: space.height };
  zoom.boundsRef.current = {
    fit,
    space: view,
    actual: fit.width ? (state.inputImage?.width ?? fit.width) / fit.width : 1,
  };
  // The window or the picture can change size under a zoom.
  const { factor } = zoom.zoom;
  const placeOf = () => {
    const at = clampZoom(zoom.zoomRef.current, fit, view, true);
    const give = zoom.giveRef.current;
    return { x: at.x + give.x, y: at.y + give.y };
  };
  const size = { width: fit.width * factor, height: fit.height * factor };
  const spills = size.width > view.width + 1 || size.height > view.height + 1;
  const shrunk = size.width < output.width / Math.max(window.devicePixelRatio, 1);

  useEffect(() => onSpace(space), [onSpace, space.width, space.height]);
  useEffect(
    () => onShown({ width: size.width, result: output }),
    [onShown, size.width, output.width, output.height],
  );

  // As the filters get the picture.
  const grid: [number, number] = [
    Math.max(1, Math.round((state.inputImage?.width ?? 1) * state.scale)),
    Math.max(1, Math.round((state.inputImage?.height ?? 1) * state.scale)),
  ];
  const style: CSSProperties = {
    width: size.width,
    height: size.height,
    imageRendering: crisp && !shrunk ? "pixelated" : "auto",
  };
  // Takes the place of the size that fits, so that zooming moves nothing around it.
  const placed: CSSProperties = {
    width: size.width,
    height: size.height,
    margin: `${(fit.height - size.height) / 2}px ${(fit.width - size.width) / 2}px`,
  };
  // Its place is not in the styles above: it is painted for each step of a drag as well.
  const paint = () => {
    const { x, y } = placeOf();
    // What it has grown by since its styles were set.
    const grown = zoom.zoomRef.current.factor / factor;
    const now = { width: size.width * grown, height: size.height * grown };
    const moved = !canvas.fullscreen && Boolean(x || y || grown !== 1);
    const clipped = !canvas.fullscreen && sideBySide && (spills || moved);
    for (const node of [inputNode.current, canvas.frame.current]) {
      if (!node) continue;
      node.style.transform = moved ? `translate(${x}px, ${y}px) scale(${grown})` : "";
      node.style.clipPath = clipped ? clipTo(now, view, x, y, grown) : "";
    }
  };
  useLayoutEffect(() => {
    zoom.paintRef.current = paint;
    paint();
  });
  const { space: spaceHeld, panning } = useZoomGestures(
    stage,
    zoom,
    !canvas.fullscreen && size.width > 0,
    (target) => {
      const picture =
        target === inputNode.current || !stage ? inputNode.current : canvas.frame.current;
      const box = (picture ?? stage)?.getBoundingClientRect();
      const { x, y } = placeOf();
      return box
        ? { x: box.left + box.width / 2 - x, y: box.top + box.height / 2 - y }
        : { x: 0, y: 0 };
    },
    (fingers) => {
      // As in other drawing apps.
      if (!tools.open) return;
      if (fingers === 2) app.history.undo();
      else if (fingers === 3) app.history.redo();
    },
  );
  const turning = useCameraDrag(
    stage,
    canvas.frame,
    !tools.open && !compare.original && size.width > 0,
  );
  // Not a prop, as what the filter column puts over the picture would not reach that.
  useEffect(() => {
    if (!stage) return;
    const onPress = () => {
      dismissesRef.current = Boolean(
        document.querySelector('[data-part="surface"][data-state="open"]:not([role="tooltip"])'),
      );
    };
    stage.addEventListener("pointerdown", onPress, true);
    return () => stage.removeEventListener("pointerdown", onPress, true);
  }, [stage]);
  const resetZoom = zoom.reset;
  useEffect(resetZoom, [resetZoom, opened, sideBySide]);
  const setOriginal = compare.setOriginal;
  useEffect(() => setOriginal(false), [setOriginal, opened]);
  const outputStyle: CSSProperties = canvas.fullscreen
    ? { objectFit: canvas.fullscreenMode, imageRendering: crisp ? "pixelated" : "auto" }
    : style;
  // Named from the result itself: one from before a change can still arrive after it.
  const look = state.stepTimes?.map((step) => step.name).join() ?? "";
  const original = compare.original && !canvas.fullscreen;
  const comparing = compare.enabled && !canvas.fullscreen;
  const split = holding || original ? 100 : compare.position;

  return (
    <div
      ref={setStage}
      className={cx(s.stage, stacked && s.stacked)}
      data-pannable={size.width > 0 && !canvas.fullscreen}
      data-space={spaceHeld}
      data-playable={Boolean(state.video) && !canvas.fullscreen}
      data-panning={panning || turning}
      // The browser would drag what is selected, and the picture would stay behind.
      onDragStart={(event) => event.preventDefault()}
      data-long-press
      onContextMenu={canvas.fullscreen || !state.inputImage ? undefined : onContextMenu}
      onClick={(event) => {
        // A click that closes a menu does only that.
        if (dismissesRef.current) return;
        if (!state.video || !(event.target instanceof HTMLCanvasElement) || !stage) return;
        const picture =
          event.target === inputNode.current ? inputNode.current : canvas.frame.current;
        if (picture && hasMotion(picture)) {
          const box = picture.getBoundingClientRect();
          if (!canvas.fullscreen) pressPicture(picture, box, event);
          setMark((last) => ({ id: (last?.id ?? 0) + 1, icon: video.paused ? "play" : "pause" }));
        }
        video.toggle();
      }}
    >
      <canvas
        ref={setInput}
        className={s.canvas}
        style={{ ...style, ...placed }}
        hidden={!sideBySide}
        role="img"
        aria-label={t("Original")}
      />
      <div
        ref={canvas.frame}
        tabIndex={-1}
        className={cx(
          s.frame,
          canvas.fullscreen && s.fullscreen,
          canvas.cursorHidden && s.cursorHidden,
        )}
        style={canvas.fullscreen ? undefined : placed}
      >
        <canvas
          ref={canvas.output}
          className={s.canvas}
          style={outputStyle}
          role="img"
          aria-label={t("Result")}
          aria-hidden={original || undefined}
        />
        <Dissolve
          opened={opened}
          image={state.outputImage}
          chain={state.outputChain}
          look={look}
          style={outputStyle}
        />
        {comparing || original ? (
          <canvas
            ref={canvas.comparison}
            className={cx(s.canvas, s.original)}
            style={{ ...style, clipPath: `inset(0 ${100 - split}% 0 0)` }}
            {...(original ? { role: "img", "aria-label": t("Original") } : { "aria-hidden": true })}
          />
        ) : null}
        {original ? (
          <span aria-hidden="true" className={s.badge}>
            {t("Original")}
          </span>
        ) : null}
        {comparing && !original ? (
          <>
            <span className={s.divider} style={{ left: `${split}%` }} aria-hidden="true" />
            <input
              type="range"
              className={s.split}
              // Only the divider, as the rest is to draw on.
              style={
                tools.open
                  ? {
                      zIndex: 1,
                      clipPath: `inset(0 calc(${100 - split}% - 12px) 0 calc(${split}% - 12px))`,
                    }
                  : undefined
              }
              min={0}
              max={100}
              value={compare.position}
              onChange={(event) => compare.setPosition(Number(event.target.value))}
              onKeyDown={(event) => {
                if (event.key === " ") {
                  event.preventDefault();
                  setHolding(true);
                }
              }}
              onKeyUp={() => setHolding(false)}
              onBlur={() => setHolding(false)}
              aria-label={t("Original and result split. Hold Space for the original.")}
            />
          </>
        ) : null}
        {!state.realtimeFiltering && state.inputImage && !original ? (
          <PendingLayers
            layers={layersAt(state.layersDraft ?? state.layers, frameNow(state))}
            applied={state.outputLayers && layersAt(state.outputLayers, state.outputFrame)}
          />
        ) : null}
        {state.inputImage && !original && state.layers.some(({ kind }) => kind === "area") ? (
          <AreaGlow chosen={tools.areaId ? tools.active : null} pointed={tools.pointed} />
        ) : null}
        {tools.open && tools.onion && before && !original && !canvas.fullscreen ? (
          <OnionSkin layers={before} />
        ) : null}
        {tools.open && state.playingFrame !== null ? (
          // A press stops them, as a stroke needs one to go on.
          <div
            className={s.stop}
            data-stops
            onPointerDown={() => actions.showFrame(state.playingFrame ?? 0)}
          />
        ) : tools.open && state.inputImage && !original && !canvas.fullscreen ? (
          <DrawSurface
            tools={tools}
            aspect={size.width / Math.max(1, size.height)}
            grid={grid}
            cell={size.width / grid[0]}
            colorAt={(x, y) => {
              const result = canvas.outputRef.current;
              const pixel = result
                ?.getContext("2d")
                ?.getImageData(
                  Math.min(result.width - 1, Math.max(0, Math.floor(x * result.width))),
                  Math.min(result.height - 1, Math.max(0, Math.floor(y * result.height))),
                  1,
                  1,
                ).data;
              return pixel?.[3]
                ? `#${[...pixel.slice(0, 3)].map((part) => part.toString(16).padStart(2, "0")).join("")}`
                : null;
            }}
          />
        ) : null}
        {state.inputImage && !original && !tools.open && !canvas.fullscreen ? (
          <div ref={handles} className={s.handles} />
        ) : null}
        {mark ? (
          <span
            key={mark.id}
            aria-hidden="true"
            className={s.mark}
            onAnimationEnd={() => setMark(null)}
          >
            <Icon name={mark.icon} />
          </span>
        ) : null}
        {canvas.overlay}
      </div>
      {!state.inputImage && !media.loading ? (
        <button type="button" className={s.empty} onClick={onOpen}>
          {t("Open, drop or paste an image or video")}
        </button>
      ) : null}
      {dropping ? (
        <div className={s.drop}>
          <span className={glitch.arrive}>{t("Drop to open")}</span>
        </div>
      ) : null}
    </div>
  );
};
