import { t } from "@src/i18n";
import { useEffect, useState } from "react";
import AudioBeatStrip from "components/AudioBeatStrip";
import AudioBpmReadout from "components/AudioBpmReadout";
import {
  getAudioVizMetricValueForMode,
  getSignalSnapshot,
  getGlobalAudioVizModulation,
  subscribeAudioViz,
} from "utils/audioVizBridge";
import {
  getLastScreensaverChainSwapAt,
  getLastScreensaverVideoSwapAt,
} from "utils/randomCycleBridge";
import { IconButton } from "@src/ui";
import { cx } from "@src/ui/cx";
import surface from "@src/ui/surface.module.css";
import { describeTarget, type TargetOption } from "./AudioMixer";
import { LiveMeter, LiveValue, soundLabel } from "./AudioSounds";
import s from "./SlideshowDetails.module.css";

const CHANNEL = "screensaver";

const Countdown = ({
  label,
  seconds,
  lastSwapAt,
}: {
  label: string;
  seconds: number;
  lastSwapAt: () => number | null;
}) => {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      setNow(performance.now());
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const elapsed = Math.max(0, (now - (lastSwapAt() ?? now)) / 1000);
  return (
    <div>
      <div className={s.line}>
        <span>{label}</span>
        <span>{t("{elapsed} s", { elapsed: Math.max(0, seconds - elapsed).toFixed(1) })}</span>
      </div>
      <div className={s.track}>
        <div className={s.bar} style={{ width: `${Math.min(1, elapsed / seconds) * 100}%` }} />
      </div>
    </div>
  );
};

type DetailsProps = {
  chain: { id: string; displayName: string; enabled: boolean }[];
  /** Every setting a sound can move, to name the ones that do. */
  settings: (readonly [string, TargetOption])[];
  lookSeconds: number | null;
  /** Null while the slideshow keeps its image or video. */
  videoSeconds: number | null;
};

const Details = ({ chain, settings, lookSeconds, videoSeconds }: DetailsProps) => {
  const [snapshot, setSnapshot] = useState(() => getSignalSnapshot(CHANNEL));
  useEffect(
    () =>
      subscribeAudioViz((channel) => {
        if (channel === CHANNEL) setSnapshot(getSignalSnapshot(CHANNEL));
      }),
    [],
  );

  const mix = getGlobalAudioVizModulation(CHANNEL);
  const moves = (mix?.connections ?? []).flatMap((connection) => {
    const setting = settings.find(([key]) => key === connection.target);
    return setting && !connection.muted ? [{ connection, setting }] : [];
  });

  return (
    <section className={s.details} aria-label={t("Slideshow details")}>
      {lookSeconds ? (
        <Countdown
          label={t("Next look")}
          seconds={lookSeconds}
          lastSwapAt={getLastScreensaverChainSwapAt}
        />
      ) : null}
      {videoSeconds ? (
        <Countdown
          label={t("Next video")}
          seconds={videoSeconds}
          lastSwapAt={getLastScreensaverVideoSwapAt}
        />
      ) : null}
      <ol className={s.chain} aria-label={t("Filters")}>
        {chain.map(({ id, displayName, enabled }) => (
          <li key={id} data-off={!enabled}>
            {displayName}
          </li>
        ))}
      </ol>
      {snapshot.enabled ? (
        <div className={s.audio}>
          <div className={s.line}>
            <span>{t("Tempo")}</span>
            <AudioBpmReadout channel={CHANNEL} snapshot={snapshot} />
          </div>
          <AudioBeatStrip channel={CHANNEL} height={4} />
          {moves.map(({ connection, setting: [key, option] }) => {
            const { filter, setting } = describeTarget(key, option);
            const level = (from: typeof snapshot) =>
              getAudioVizMetricValueForMode(
                from,
                connection.metric,
                from.normalize || Boolean(mix?.normalizedMetrics?.includes(connection.metric)),
              );
            return (
              <div key={`${key} ${connection.metric}`}>
                <div className={s.line}>
                  <span className={s.setting}>{setting}</span>
                  <LiveValue
                    channel={CHANNEL}
                    read={(from) => level(from) * connection.weight}
                    format={(value) => `${Math.round(value * 100)}%`}
                  />
                </div>
                <div className={s.sound}>{`${soundLabel(connection.metric)}, ${filter}`}</div>
                <LiveMeter channel={CHANNEL} read={level} />
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
};

/** What the running slideshow is doing, opened over its output by a button. */
export const SlideshowDetails = ({
  open,
  onToggle,
  idle,
  ...details
}: DetailsProps & {
  open: boolean;
  onToggle: () => void;
  /** Hides the button along with the mouse pointer. */
  idle: boolean;
}) => (
  <div className={s.overlay}>
    <div className={cx(surface.surface, s.toggle)} data-part="surface" data-idle={idle}>
      <IconButton
        icon="gear"
        label={open ? t("Hide details") : t("Show details")}
        aria-expanded={open}
        onClick={onToggle}
      />
    </div>
    {open ? (
      <div className={cx(surface.surface, s.panel)} data-part="surface">
        <Details {...details} />
      </div>
    ) : null}
  </div>
);
