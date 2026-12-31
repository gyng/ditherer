import { t } from "@src/i18n";
import { memo, useEffect, useRef } from "react";
import {
  Button,
  ContextMenu,
  Field,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Popover,
  Switch,
  useContextMenu,
} from "@src/ui";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { enter } from "@src/ui/enter";
import { hasMotion, springEasing } from "@src/ui/spring";
import { layersAt, MOST_FPS } from "utils/frames";
import { drawLayers, sameLayers, type Layer } from "utils/layers";
import type { Frames } from "./useFrames";
import type { LayerTools } from "./useLayerTools";
import s from "./FrameStrip.module.css";

const HEIGHT = 80;
const POP = springEasing({ stiffness: 520, damping: 18 });
type Picture = CanvasImageSource & { width: number; height: number };

/** Drawn again only when something on it changes. */
const Thumb = memo(
  ({ picture, layers }: { picture: Picture; layers: Layer[] }) => {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
      const canvas = ref.current;
      if (!canvas) return;
      canvas.height = HEIGHT;
      canvas.width = Math.max(1, Math.round((HEIGHT * picture.width) / picture.height));
      const context = canvas.getContext("2d");
      if (!context) return;
      context.drawImage(picture, 0, 0, canvas.width, canvas.height);
      drawLayers(context, layers, { changing: true });
    }, [picture, layers]);
    return <canvas ref={ref} aria-hidden="true" />;
  },
  (one, other) => one.picture === other.picture && sameLayers(one.layers, other.layers),
);

/** Under the picture: every frame of the drawing, to choose, add and play. */
export const FrameStrip = ({
  frames,
  tools,
  picture,
}: {
  frames: Frames;
  tools: LayerTools;
  picture: Picture;
}) => {
  const { animation, frame, isPlaying } = frames;
  const listRef = useRef<HTMLDivElement>(null);
  const count = animation?.frames ?? 0;
  const knownRef = useRef(count);
  useEffect(() => {
    const chosen = listRef.current?.children[frame];
    if (!(chosen instanceof HTMLElement)) return;
    // Only the list moves, and not the page around it.
    const list = listRef.current!;
    const past = chosen.offsetLeft + chosen.offsetWidth - list.clientWidth + 8;
    if (chosen.offsetLeft - 8 < list.scrollLeft) list.scrollLeft = chosen.offsetLeft - 8;
    else if (past > list.scrollLeft) list.scrollLeft = past;
    if (knownRef.current !== count && !isPlaying && hasMotion(chosen))
      chosen.animate?.([{ scale: 0.7 }, { scale: 1 }], POP);
    knownRef.current = count;
  }, [frame, count, isPlaying]);
  // A right click chooses its frame first, and playing stops at the one that shows, so both menus
  // are about the chosen one.
  const contextMenu = useContextMenu<null>();
  if (!animation) return null;
  const actions = (
    <>
      <MenuItem disabled={!frames.canDuplicate} onSelect={frames.duplicate}>
        {t("Duplicate")}
      </MenuItem>
      <MenuItem disabled={frame === 0} onSelect={() => frames.move(frame - 1)}>
        {t("Move earlier")}
      </MenuItem>
      <MenuItem disabled={frame === count - 1} onSelect={() => frames.move(frame + 1)}>
        {t("Move later")}
      </MenuItem>
      <MenuItem disabled={count < 2} onSelect={frames.remove}>
        {t("Delete frame")}
      </MenuItem>
      <MenuSeparator />
      <MenuItem onSelect={frames.end}>{t("Keep only this frame")}</MenuItem>
    </>
  );
  return (
    <div className={s.strip} data-part="bar" role="region" aria-label={t("Frames")}>
      <IconButton
        icon={isPlaying ? "pause" : "play"}
        label={isPlaying ? t("Stop playing") : t("Play frames")}
        tip=""
        onClick={frames.toggle}
      />
      <div
        ref={listRef}
        className={s.list}
        role="group"
        aria-label={t("All frames")}
        data-long-press
      >
        {Array.from({ length: count }, (_, index) => (
          <button
            key={index}
            ref={enter}
            type="button"
            className={s.frame}
            aria-label={t("Frame {value}", { value: index + 1 })}
            aria-pressed={index === frame}
            onClick={() => frames.go(index)}
            onContextMenu={(event) => {
              contextMenu.open(event, null);
              if (index !== frame || isPlaying) frames.go(index);
            }}
          >
            <Thumb picture={picture} layers={layersAt(tools.layers, index)} />
            <span>{index + 1}</span>
          </button>
        ))}
      </div>
      {contextMenu.at ? (
        <ContextMenu
          at={contextMenu.at}
          onClose={contextMenu.close}
          label={t("Frame {value} actions", { value: frame + 1 })}
        >
          {actions}
        </ContextMenu>
      ) : null}
      <IconButton
        icon="plus"
        label={t("Add frame")}
        tip=""
        disabled={frames.isFull}
        onClick={frames.add}
      />
      <Popover
        label={t("Speed of the frames")}
        align="end"
        trigger={
          <Button
            className={s.speed}
            aria-label={t("{fps} frames a second", { fps: animation.fps })}
          >
            {t("{fps} fps", { fps: animation.fps })}
          </Button>
        }
      >
        <div className={s.settings}>
          <Field label={t("Frames a second")}>
            <RangeControl
              label={t("Frames a second")}
              value={animation.fps}
              min={1}
              max={MOST_FPS}
              onChange={frames.setFps}
            />
          </Field>
          <Field
            label={t("Onion skin")}
            hint={t("Shows the frame before through this one while you draw")}
          >
            <Switch label={t("Onion skin")} checked={tools.onion} onChange={tools.setOnion} />
          </Field>
        </div>
      </Popover>
      <Menu
        label={t("Frame actions")}
        trigger={<IconButton icon="more" label={t("Frame actions")} tip="" />}
        onOpen={() => isPlaying && frames.toggle()}
      >
        {actions}
      </Menu>
    </div>
  );
};
