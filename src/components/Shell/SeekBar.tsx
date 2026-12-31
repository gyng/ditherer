import { t } from "@src/i18n";
import { useRef } from "react";
import { useFilter } from "context/useFilter";
import { ContextMenu, MenuItem, MenuSeparator, Slider, useContextMenu } from "@src/ui";
import { clearMark, markEnd, markStart, type Mark } from "utils/marks";
import { formatTime } from "./formatTime";
import { SeekKeys } from "./SeekKeys";
import { MarkedBand, SeekMarks } from "./SeekMarks";
import type { ShellApp } from "./types";
import s from "./SeekBar.module.css";

/** The place in the video, with the part to loop and export marked on it. */
export const SeekBar = ({
  video,
  disabled,
}: {
  video: ShellApp["video"];
  disabled?: boolean | undefined;
}) => {
  const { state } = useFilter();
  const menu = useContextMenu<{ at: number } | { mark: Mark }>();
  const ref = useRef<HTMLDivElement>(null);
  const length = state.video?.duration ?? 0;
  const duration = Number.isFinite(length) ? length : 0;
  const time = Math.min(video.draftTime ?? state.time ?? 0, duration);
  const { marks, setMarks } = video;

  const timeAt = (clientX: number) => {
    const bar = ref.current!;
    // The middle of the thumb never reaches the edges.
    const thumb = bar.querySelector<HTMLElement>('[data-part="slider-thumb"]')?.offsetWidth ?? 0;
    const { left, width } = bar.getBoundingClientRect();
    const part = (clientX - left - thumb / 2) / (width - thumb);
    return Math.max(0, Math.min(1, part)) * duration;
  };

  const target = menu.at?.target;
  return (
    <div
      ref={ref}
      className={s.seek}
      data-long-press
      onContextMenu={(event) => {
        if (!duration || disabled) return;
        // From the keyboard there is no place, so it is where the video is.
        const pointed = event.clientX > 0 || event.clientY > 0;
        menu.open(event, { at: pointed ? timeAt(event.clientX) : time });
      }}
    >
      <Slider
        label={t("Position")}
        onTrack={marks && duration ? <MarkedBand marks={marks} duration={duration} /> : null}
        value={time}
        min={0}
        max={duration || 1}
        step={0.01}
        disabled={!duration || disabled}
        onChange={video.seek}
        onHold={video.scrub}
        moving={
          state.video && duration && !video.paused && !video.scrubbing && video.draftTime === null
            ? {
                now: () => state.video!.currentTime,
                perSecond: state.videoPlaybackRate,
                from: marks?.start,
              }
            : undefined
        }
      />
      {marks && duration ? (
        <SeekMarks
          video={video}
          marks={marks}
          duration={duration}
          time={time}
          disabled={disabled}
          timeAt={timeAt}
          onMenu={(event, mark) => menu.open(event, { mark })}
        />
      ) : null}
      {duration && !disabled ? (
        <SeekKeys video={video} duration={duration} timeAt={timeAt} />
      ) : null}
      {menu.at && target ? (
        <ContextMenu at={menu.at} onClose={menu.close} label={t("Marks")}>
          {"mark" in target ? (
            <MenuItem
              onSelect={() => setMarks((now) => now && clearMark(now, target.mark, duration))}
            >
              {target.mark === "start" ? t("Clear start mark") : t("Clear end mark")}
            </MenuItem>
          ) : (
            <>
              <MenuItem
                shortcut={formatTime(target.at)}
                onSelect={() => setMarks((now) => markStart(now, target.at, duration))}
              >
                {t("Set start here")}
              </MenuItem>
              <MenuItem
                shortcut={formatTime(target.at)}
                onSelect={() => setMarks((now) => markEnd(now, target.at, duration))}
              >
                {t("Set end here")}
              </MenuItem>
            </>
          )}
          <MenuSeparator />
          <MenuItem disabled={!marks} onSelect={() => setMarks(null)}>
            {t("Clear marks")}
          </MenuItem>
        </ContextMenu>
      ) : null}
    </div>
  );
};
