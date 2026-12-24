import type { CSSProperties } from "react";
import { cx } from "@src/ui/cx";
import { ATLAS, type AtlasTile } from "./lookAtlas";
import s from "./AtlasThumbnail.module.css";

const at = (index: number, count: number) => (count > 1 ? `${(index / (count - 1)) * 100}%` : "0%");

/** A picture from the atlas. One with several frames plays them. */
export const AtlasThumbnail = ({
  tile,
  atlas = ATLAS,
  className,
}: {
  tile: AtlasTile;
  atlas?: typeof ATLAS;
  className?: string | undefined;
}) => (
  <div
    className={cx(s.tile, className)}
    data-loaded="true"
    data-moving={tile.frames > 1}
    style={
      {
        backgroundImage: `url("${atlas.url}")`,
        backgroundSize: `${atlas.columns * 100}% ${atlas.rows * 100}%`,
        // Here and not in the stylesheet, where a background of the place it is in could reset it.
        backgroundPositionX: at(tile.column, atlas.columns),
        "--to": at(tile.column + tile.frames, atlas.columns),
        "--frames": tile.frames,
        backgroundPositionY: at(tile.row, atlas.rows),
      } as CSSProperties
    }
  />
);
