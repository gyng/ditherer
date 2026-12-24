import { memo } from "react";
import { TARGET_FRAME_RATES } from "components/App/useAdaptiveQuality";
import { resolutionChoices } from "components/ChainColumn/resolutionChoices";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import { useFilter } from "context/useFilter";
import { Button, Field, Popover, Select, Switch } from "@src/ui";
import { formatFrameRate } from "utils/frameTiming";
import type { Command } from "./commands";
import { ScaleControl } from "./ScaleControl";
import type { ShellApp } from "./types";
import { useFrameRates } from "./useFrameRates";
import s from "./QualityButton.module.css";

const formatRate = (rate: number | null) => (rate ? formatFrameRate(1000 / rate) : "—");

const Rates = ({ video }: { video: HTMLVideoElement }) => {
  const rates = useFrameRates(video, useFilter().state.outputImage);
  return (
    <>
      <div className={s.reading}>
        <span>Input video</span>
        <span>{formatRate(rates.input)}</span>
      </div>
      <div className={s.reading}>
        <span>Output</span>
        <span>{formatRate(rates.output)}</span>
      </div>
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
  const { settings, change, resolutions } = adaptive;
  const lowered = Object.keys(resolutions).length;
  return (
    <Popover
      label="Quality"
      side="top"
      trigger={
        <Button className={className} data-slow={slow} data-tip={(slow && slowTip) || undefined}>
          Quality
          <span className={s.dot} aria-hidden="true" />
          {slow ? <span className={s.srOnly}>, video is not smooth</span> : null}
        </Button>
      }
    >
      <div className={s.panel}>
        {scales.map((command) =>
          command.range ? (
            <ScaleControl key={command.id} label={command.label} range={command.range} />
          ) : null,
        )}
        {video ? (
          <div>
            <Field
              label="Auto resolution"
              hint="Lowers the resolution of the slowest filters while a playing video falls short of the target, or of its own frame rate if that is lower. Still images and exports stay at full resolution."
            >
              <Switch
                label="Auto resolution"
                checked={settings.on}
                onChange={(on) => change({ on })}
              />
            </Field>
            {settings.on ? (
              <Field label="Target">
                <Select
                  label="Target"
                  value={String(settings.fps)}
                  onChange={(fps) => change({ fps: Number(fps) })}
                  options={TARGET_FRAME_RATES.map((fps) => ({
                    value: String(fps),
                    label: `${fps} fps`,
                  }))}
                />
              </Field>
            ) : null}
            {settings.on ? (
              <div className={s.reading}>
                <span>Filters</span>
                <span>{lowered > 0 ? `${lowered} lowered` : "Full resolution"}</span>
              </div>
            ) : null}
            <Rates video={video} />
            {slow ? (
              <p className={s.note}>
                {settings.on
                  ? "Still short of smooth. Lower the input scale, or remove slow filters."
                  : "Turn on Auto resolution, lower the input scale, or remove slow filters."}
              </p>
            ) : null}
          </div>
        ) : null}
        {editor.allFilters.length === 1 && editor.isEmpty ? null : (
          <div role="group" aria-label="Filter resolution">
            <Field
              label="Filter resolution"
              hint="Lower is faster. The result is scaled back up, so dithering gets coarser, and sizes set in pixels look larger."
            >
              {null}
            </Field>
            {editor.allFilters.map(({ id, displayName, enabled, resolution }) =>
              enabled ? (
                <Field key={id} label={displayName}>
                  <Select
                    label={`${displayName} resolution`}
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
