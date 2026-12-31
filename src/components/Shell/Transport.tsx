import { t } from "@src/i18n";
import { useEffect, useRef, useState } from "react";
import { useFilter } from "context/useFilter";
import { Button, IconButton, Popover, TextField } from "@src/ui";
import { hasMotion, springEasing } from "@src/ui/spring";
import { isLiveVideo } from "utils/liveVideo";
import { formatTime } from "./formatTime";
import { withKey } from "utils/shortcuts";
import { SeekBar } from "./SeekBar";
import type { ShellApp } from "./types";
import s from "./styles.module.css";

const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

/** What browsers can play. */
const SLOWEST = 0.0625;
const FASTEST = 16;

/** A label that changes, kept as wide as the longest it can be. */
const Steady = ({ children, widest }: { children: string; widest: string }) => (
  <span className={s.steady} data-widest={widest}>
    {children}
  </span>
);

const Speed = ({ rate, onChange }: { rate: number; onChange: (rate: number) => void }) => {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const typed = Number(draft.replace(/[x×]/i, "").replace(",", ".").trim());
  const valid = typed >= SLOWEST && typed <= FASTEST;
  const pick = (next: number) => {
    onChange(next);
    setOpen(false);
  };
  return (
    <Popover
      label={t("Speed")}
      align="end"
      open={open}
      onOpenChange={(next) => {
        setDraft(String(rate));
        setOpen(next);
      }}
      trigger={
        <Button className={s.quiet} aria-label={t("Speed, {rate}×", { rate })}>
          <Steady widest="0.25×">{`${rate}×`}</Steady>
        </Button>
      }
    >
      <form
        className={s.speed}
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) pick(typed);
        }}
      >
        <TextField
          label={t("Type a speed")}
          inputMode="decimal"
          autoComplete="off"
          value={draft}
          aria-invalid={!valid}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => event.target.select()}
        />
        <Button type="submit" variant="outline" disabled={!valid}>
          {t("Set")}
        </Button>
        <div className={s.rates}>
          {RATES.map((preset) => (
            <Button key={preset} aria-pressed={preset === rate} onClick={() => pick(preset)}>
              {preset}×
            </Button>
          ))}
        </div>
        {valid ? null : (
          <p className={s.speedHint}>
            {t("Between {SLOWEST} and {FASTEST}.", { SLOWEST, FASTEST })}
          </p>
        )}
      </form>
    </Popover>
  );
};

const RecordedControls = ({ video }: { video: ShellApp["video"] }) => {
  const { state, actions } = useFilter();
  const length = state.video?.duration ?? 0;
  const duration = Number.isFinite(length) ? length : 0;
  const time = Math.min(video.draftTime ?? state.time ?? 0, duration);

  return (
    <>
      <SeekBar video={video} />
      <span className={s.time}>
        {formatTime(time)}
        <span className={s.duration}> / {duration ? formatTime(duration) : "–"}</span>
      </span>
      {/* On phones the two share one place, so that pausing moves nothing. */}
      <div className={s.extras}>
        <div className={s.steps}>
          <IconButton
            icon="frameBack"
            label={t("Previous frame")}
            tip={withKey(t("Previous frame"), "frame-previous")}
            className={s.quiet}
            onClick={() => video.step(-1)}
          />
          <IconButton
            icon="frameNext"
            label={t("Next frame")}
            tip={withKey(t("Next frame"), "frame-next")}
            className={s.quiet}
            onClick={() => video.step(1)}
          />
        </div>
        <div className={s.whilePlaying}>
          <Speed rate={state.videoPlaybackRate} onChange={actions.setInputPlaybackRate} />
          <IconButton
            icon={state.videoVolume === 0 ? "speakerOff" : "speaker"}
            label={state.videoVolume === 0 ? t("Unmute") : t("Mute")}
            tip={withKey(state.videoVolume === 0 ? t("Unmute") : t("Mute"), "mute")}
            className={s.quiet}
            onClick={video.toggleMute}
          />
        </div>
      </div>
    </>
  );
};

export const Transport = ({
  video,
  media,
}: {
  video: ShellApp["video"];
  media: ShellApp["media"];
}) => {
  const { state } = useFilter();
  const live = isLiveVideo(state.video);
  const barRef = useRef<HTMLDivElement>(null);
  const wasPausedRef = useRef(video.paused);
  useEffect(() => {
    if (wasPausedRef.current === video.paused) return;
    wasPausedRef.current = video.paused;
    const icon = barRef.current?.querySelector(
      `[aria-label="${video.paused ? "Play" : "Pause"}"] svg`,
    );
    if (!icon?.animate || !hasMotion(icon)) return;
    icon.animate({ scale: [0.55, 1] }, springEasing({ stiffness: 520, damping: 15 }));
  }, [video.paused]);

  return (
    <div
      ref={barRef}
      className={s.transport}
      data-paused={video.paused}
      data-part="bar"
      role="region"
      aria-label={t("Playback")}
    >
      <IconButton
        icon={video.paused ? "play" : "pause"}
        label={video.paused ? t("Play") : t("Pause")}
        tip={withKey(video.paused ? t("Play") : t("Pause"), "play")}
        className={s.play}
        onClick={video.toggle}
      />
      {live ? (
        <>
          <span className={s.live}>
            {video.paused ? t("Live, paused") : t("Live##from a camera or screen")}
          </span>
          {media.camera?.canSwitch ? (
            <IconButton
              icon="switchCamera"
              label={t("Switch camera")}
              className={s.quiet}
              onClick={media.switchCamera}
            />
          ) : null}
          {media.camera ? (
            <IconButton
              icon="mirror"
              label={t("Mirror the camera")}
              className={s.quiet}
              aria-pressed={media.camera.mirrored}
              onClick={media.mirrorCamera}
            />
          ) : null}
          <Button className={s.quiet} onClick={media.stopLive}>
            {media.camera ? t("Take photo") : t("Stop capture")}
          </Button>
        </>
      ) : (
        <RecordedControls video={video} />
      )}
    </div>
  );
};
