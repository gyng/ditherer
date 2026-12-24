import { memo } from "react";
import { Button, IconButton, Menu, MenuItem } from "@src/ui";
import { useShortcuts, withKey } from "utils/shortcuts";
import { zoomPercent, type Size } from "./fit";
import type { ZoomControl } from "./useZoom";
import s from "./styles.module.css";

/** What the stage draws: the result's own pixels, and how wide they are on screen. */
export type Shown = { width: number; result: Size };

export const ZOOM_STEP = 1.5;

/** The factor that shows a file at its own size, given how wide it is on screen now. */
export const actualSize = (source: Size, shown: Shown, control: ZoomControl) =>
  (control.zoom.factor * source.width) / shown.width;

/** The open file's own size, and how large the result is shown next to it. */
export const Readout = memo(function Readout({
  source,
  shown,
  control,
}: {
  source: Size;
  shown: Shown;
  control: ZoomControl;
}) {
  useShortcuts();
  const zoom = zoomPercent(shown.width, source.width);
  const { result } = shown;
  const resized = result.width !== source.width || result.height !== source.height;
  const title = [
    `File: ${source.width} × ${source.height} pixels`,
    ...(resized ? [`Result: ${result.width} × ${result.height} pixels`] : []),
  ].join("\n");

  return (
    <span className={s.readout}>
      <span className={s.sizes} data-tip={title} aria-hidden="true">
        {`${source.width} × ${source.height}`}
      </span>
      <span className={s.srOnly}>{`${source.width} by ${source.height} pixels`}</span>
      <span className={s.zoomButtons} role="group" aria-label="Zoom controls">
        <IconButton
          icon="minus"
          label="Zoom out"
          tip={withKey("Zoom out", "zoom-out")}

          onClick={() => control.by(1 / ZOOM_STEP)}
        />
        <Menu
          label="Zoom"
          align="start"
          trigger={
            <Button className={s.zoom} aria-label={`Zoom, ${zoom}`} data-tip="Zoom">
              {zoom}
            </Button>
          }
        >
          <MenuItem onSelect={control.fit}>Fit</MenuItem>
          {[1, 2, 4].map((times) => (
            <MenuItem
              key={times}
              onSelect={() => control.to(actualSize(source, shown, control) * times)}
            >
              {times * 100}%
            </MenuItem>
          ))}
        </Menu>
        <IconButton
          icon="plus"
          label="Zoom in"
          tip={withKey("Zoom in", "zoom-in")}

          onClick={() => control.by(ZOOM_STEP)}
        />
        <IconButton icon="fit" label="Fit" tip={withKey("Fit", "zoom-fit")} onClick={control.fit} />
      </span>
    </span>
  );
});
