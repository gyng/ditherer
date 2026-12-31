import { t, useLanguage } from "@src/i18n";
import { memo } from "react";
import { TARGET_FRAME_RATES } from "components/App/useAdaptiveQuality";
import { resolutionChoices } from "components/ChainColumn/resolutionChoices";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import { useFilter } from "context/useFilter";
import { Disclosure, Button, Field, Popover, Select, Switch } from "@src/ui";
import { formatFrameRate, formatStepTime, stepTimingTip } from "utils/frameTiming";
import type { Command } from "./commands";
import { ScaleControl } from "./ScaleControl";
import type { ShellApp } from "./types";
import { useFrameRates } from "./useFrameRates";
import s from "./QualityButton.module.css";

const formatRate = (rate: number | null) => (rate ? formatFrameRate(1000 / rate) : "—");

const Profile = ({ fps }: { fps: number }) => {
  const { state } = useFilter();
  const budget = 1000 / fps;
  const steps = state.stepTimes ?? [];
  const total = state.passTime ?? steps.reduce((n, s) => n + s.ms, 0);
  return (
    <Disclosure label={t("Frame profile")}>
      <p className={s.note}>
        {t("{total} ms of {budget} ms at {fps} fps", {
          total: total.toFixed(1),
          budget: budget.toFixed(1),
          fps,
        })}
        {total > budget ? t(" · over budget") : ""}
      </p>
      {[...steps]
        .sort((a, b) => b.ms - a.ms)
        .map((step, i) => (
          <div key={step.id ?? i} className={s.reading}>
            <span>{step.name}</span>
            <span data-tip={stepTimingTip(step, false, steps)}>{formatStepTime(step, 1)}</span>
          </div>
        ))}
    </Disclosure>
  );
};
const Rates = ({ video }: { video: HTMLVideoElement }) => {
  const rates = useFrameRates(video, useFilter().state.outputImage);
  const playback = video.getVideoPlaybackQuality?.();
  return (
    <>
      <div className={s.reading}>
        <span>{t("Input video")}</span>
        <span>{formatRate(rates.input)}</span>
      </div>
      <div className={s.reading}>
        <span>{t("Output")}</span>
        <span>{formatRate(rates.output)}</span>
      </div>
      {playback && playback.totalVideoFrames > 0 && (
        <div className={s.reading}>
          <span>{t("Input frames dropped")}</span>
          <span>
            {playback.droppedVideoFrames} / {playback.totalVideoFrames}
          </span>
        </div>
      )}
    </>
  );
};

/** The sizes the picture is worked at and shown at, and how a playing video keeps up. */
export const QualityButton = memo(function QualityButton({
  scales,
  adaptive,
  editor,
  video,
  slow,
  slowTip,
  className,
}: {
  /** The Menu's commands for input and output scale. */
  scales: Command[];
  adaptive: ShellApp["adaptive"];
  editor: Pick<ChainEditor, "allFilters" | "isEmpty" | "setResolution">;
  /** Whether there is a video, which is all that Adaptive is for. */
  video: HTMLVideoElement | null;
  /** Falls short of a watchable rate, whatever adaptive quality does. */
  slow: boolean;
  /** Which filters take the time. */
  slowTip: string;
  className?: string | undefined;
}) {
  useLanguage();
  const { settings, change, resolutions } = adaptive;
  const lowered = Object.keys(resolutions).length;
  return (
    <Popover
      label={t("Quality")}
      side="top"
      trigger={
        <Button className={className} data-slow={slow} data-tip={(slow && slowTip) || undefined}>
          {t("Quality")}
          <span className={s.dot} aria-hidden="true" />
          {slow ? <span className={s.srOnly}>{t(", video is not smooth")}</span> : null}
        </Button>
      }
    >
      <div className={s.panel}>
        {scales.map((command) =>
          command.range ? (
            <ScaleControl key={command.id} label={command.label} range={command.range} />
          ) : null,
        )}
        {!video && (
          <Field
            label={t("Fast previews")}
            hint={t(
              "Temporarily reduce slow filters while dragging a slider. Restores full resolution when released. Shares the video Auto resolution setting.",
            )}
          >
            <Switch
              label={t("Fast previews")}
              checked={settings.on}
              onChange={(on) => change({ on })}
            />
          </Field>
        )}
        {video ? (
          <div>
            <Field
              label={t("Auto resolution")}
              hint={t(
                "Lowers the resolution of the slowest filters while a playing video falls short of the target, or of its own frame rate if that is lower. Also enables fast previews while dragging sliders on stills. Exports stay at full resolution.",
              )}
            >
              <Switch
                label={t("Auto resolution")}
                checked={settings.on}
                onChange={(on) => change({ on })}
              />
            </Field>
            {settings.on ? (
              <Field label={t("Target")}>
                <Select
                  label={t("Target")}
                  value={String(settings.fps)}
                  onChange={(fps) => change({ fps: Number(fps) })}
                  options={TARGET_FRAME_RATES.map((fps) => ({
                    value: String(fps),
                    label: t("{fps} fps", { fps }),
                  }))}
                />
              </Field>
            ) : null}
            {settings.on ? (
              <div className={s.reading}>
                <span>{t("Filters")}</span>
                <span>
                  {lowered > 0 ? t("{lowered} lowered", { lowered }) : t("Full resolution")}
                </span>
              </div>
            ) : null}
            <Rates video={video} />
            {slow ? (
              <p className={s.note}>
                {settings.on
                  ? t("Still short of smooth. Lower the input scale, or remove slow filters.")
                  : t("Turn on Auto resolution, lower the input scale, or remove slow filters.")}
              </p>
            ) : null}
          </div>
        ) : null}
        {!editor.isEmpty && <Profile fps={settings.fps} />}
        {editor.allFilters.length === 1 && editor.isEmpty ? null : (
          <div role="group" aria-label={t("Filter resolution")}>
            <Field
              label={t("Filter resolution")}
              hint={t(
                "Lower is faster. The result is scaled back up, so dithering gets coarser, and sizes set in pixels look larger.",
              )}
            >
              {null}
            </Field>
            {editor.allFilters.map(({ id, displayName, enabled, resolution }) =>
              enabled ? (
                <Field key={id} label={displayName}>
                  <Select
                    label={t("{displayName} resolution", { displayName })}
                    {...resolutionChoices(resolution, resolutions[id], (next) =>
                      editor.setResolution(id, next),
                    )}
                  />
                </Field>
              ) : null,
            )}
          </div>
        )}
      </div>
    </Popover>
  );
});
