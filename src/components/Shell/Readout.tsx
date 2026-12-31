import { t, useLanguage } from "@src/i18n";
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
  useLanguage();
  useShortcuts();
  const zoom = zoomPercent(shown.width, source.width);
  const { result } = shown;
  const resized = result.width !== source.width || result.height !== source.height;
  const title = [
    t("File: {width} × {height} pixels", { width: source.width, height: source.height }),
    ...(resized
      ? [t("Result: {width} × {height} pixels", { width: result.width, height: result.height })]
      : []),
  ].join("\n");

  return (
    <span className={s.readout}>
      <span className={s.sizes} data-tip={title} aria-hidden="true">
        {`${source.width} × ${source.height}`}
      </span>
      <span className={s.srOnly}>
        {t("{width} by {height} pixels", { width: source.width, height: source.height })}
      </span>
      <span className={s.zoomButtons} role="group" aria-label={t("Zoom controls")}>
        <IconButton
          icon="minus"
          label={t("Zoom out")}
          tip={withKey(t("Zoom out"), "zoom-out")}

          onClick={() => control.by(1 / ZOOM_STEP)}
        />
        <Menu
          label={t("Zoom")}
          align="start"
          trigger={
            <Button
              className={s.zoom}
              aria-label={t("Zoom, {zoom}", { zoom })}
              data-tip={t("Zoom")}
            >
              {zoom}
            </Button>
          }
        >
          <MenuItem onSelect={control.fit}>{t("Fit")}</MenuItem>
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
          label={t("Zoom in")}
          tip={withKey(t("Zoom in"), "zoom-in")}

          onClick={() => control.by(ZOOM_STEP)}
        />
        <IconButton
          icon="fit"
          label={t("Fit")}
          tip={withKey(t("Fit"), "zoom-fit")}
          onClick={control.fit}
        />
      </span>
    </span>
  );
});
