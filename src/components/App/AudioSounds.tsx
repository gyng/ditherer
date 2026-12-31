import { t } from "@src/i18n";
import { Command } from "cmdk";
import { useSyncExternalStore } from "react";
import {
  MACROS,
  getSignalSnapshot,
  subscribeAudioViz,
  type AudioVizChannel,
  type AudioVizMetric,
  type AudioVizSnapshot,
} from "utils/audioVizBridge";
import type { MidiLinks } from "./useMidiLinks";
import { cx } from "@src/ui/cx";
import surface from "@src/ui/surface.module.css";
import s from "./AudioMixer.module.css";

/** The sounds a mix can use, and the parts that show them live. */

const SOUND_GROUPS: { label: string; metrics: { value: AudioVizMetric; label: string }[] }[] = [
  {
    label: "Tempo & rhythm",
    metrics: [
      { value: "bpm", label: "BPM" },
      { value: "beat", label: "Beat" },
      { value: "beatHold", label: "Beat hold" },
      { value: "barBeat", label: "Bar beat" },
      { value: "barPhase", label: "Bar phase" },
      { value: "tempoPhase", label: "Tempo phase" },
      { value: "beatConfidence", label: "Beat confidence" },
    ],
  },
  {
    label: "Loudness & transients",
    metrics: [
      { value: "level", label: "Level" },
      { value: "pulse", label: "Pulse" },
      { value: "onset", label: "Onset" },
      { value: "peakDecay", label: "Peak decay" },
      { value: "subKick", label: "Sub kick" },
    ],
  },
  {
    label: "Bands (raw)",
    metrics: [
      { value: "bass", label: "Bass" },
      { value: "mid", label: "Mid" },
      { value: "treble", label: "Treble" },
    ],
  },
  {
    label: "Bands (smoothed)",
    metrics: [
      { value: "bassEnvelope", label: "Bass envelope" },
      { value: "midEnvelope", label: "Mid envelope" },
      { value: "trebleEnvelope", label: "Treble envelope" },
    ],
  },
  {
    label: "Character",
    metrics: [
      { value: "percussive", label: "Percussive" },
      { value: "harmonic", label: "Harmonic" },
      { value: "roughness", label: "Roughness##of a sound" },
      { value: "spectralCentroid", label: "Spectral centroid" },
      { value: "spectralFlux", label: "Spectral flux" },
      { value: "bandRatio", label: "Band ratio" },
      { value: "zeroCrossing", label: "Zero crossing" },
    ],
  },
  {
    label: "Stereo",
    metrics: [
      { value: "stereoWidth", label: "Stereo width" },
      { value: "stereoBalance", label: "Stereo balance" },
    ],
  },
  {
    label: "Macros",
    metrics: MACROS.map((value) => ({
      value,
      label: `Macro ${value.slice(-1)}`,
    })),
  },
];

const SOUNDS = SOUND_GROUPS.flatMap((group) => group.metrics);

export const SOUND_HELP: Record<AudioVizMetric, string> = {
  level: "Overall RMS loudness of the incoming audio.",
  bass: "Low-frequency energy. Good for heavier, slower modulation.",
  mid: "Mid-band energy from the incoming audio.",
  treble: "High-frequency energy. Good for crispness and fine detail changes.",
  pulse: "Short-term loudness spike relative to recent average level.",
  beat: "A short beat trigger pulse when the detector thinks a beat just hit.",
  bpm: "Detected tempo in beats per minute.",
  beatHold: "A slower-decaying version of the beat trigger.",
  onset: "Transient detection. Good for hits, attacks, and sudden changes.",
  spectralCentroid: "Perceived brightness of the sound from dark to bright.",
  spectralFlux: "How much the spectrum changed since the last frame.",
  bandRatio: "Low-band energy relative to high-band energy.",
  stereoWidth: "Difference between left and right channels.",
  stereoBalance: "Left/right energy balance.",
  zeroCrossing: "Noisiness or high-frequency sign-change rate in the waveform.",
  subKick: "Very low-end energy, useful for kick and sub movement.",
  bassEnvelope: "Smoothed low-frequency energy.",
  midEnvelope: "Smoothed mid-frequency energy.",
  trebleEnvelope: "Smoothed high-frequency energy.",
  peakDecay: "A falling peak meter that holds louder moments briefly.",
  roughness: "A harshness/noise-style metric from treble and zero crossings.",
  harmonic: "Bias toward more tonal, sustained content.",
  percussive: "Bias toward more transient, percussive content.",
  tempoPhase: "Looping phase between detected beats.",
  barPhase: "Phase across the current bar, anchored to the downbeat.",
  barBeat: "Beat within the bar, from 0 on the first beat to 1 on the last.",
  macro1: "Controlled in Mixer or Live → Sound.",
  macro2: "Controlled in Mixer or Live → Sound.",
  macro3: "Controlled in Mixer or Live → Sound.",
  macro4: "Controlled in Mixer or Live → Sound.",
  beatConfidence: "How stable the current beat detection seems.",
};

export const soundLabel = (metric: AudioVizMetric) =>
  t(SOUNDS.find((sound) => sound.value === metric)?.label ?? metric);

/**
 * One number from the audio. It changes every frame, so only the small parts
 * that show it subscribe, and the rest of the mixer stays still.
 */
export const useLive = (channel: AudioVizChannel, read: (snapshot: AudioVizSnapshot) => number) =>
  useSyncExternalStore(subscribeAudioViz, () => read(getSignalSnapshot(channel)));

const Meter = ({ value }: { value: number }) => (
  <span className={s.meter} data-part="meter" aria-hidden="true">
    <span style={{ width: `${Math.min(1, Math.max(0, value)) * 100}%` }} />
  </span>
);

type LiveProps = { channel: AudioVizChannel; read: (snapshot: AudioVizSnapshot) => number };

export const LiveMeter = ({ channel, read }: LiveProps) => <Meter value={useLive(channel, read)} />;

export const LiveValue = ({
  channel,
  read,
  format,
}: LiveProps & { format: (v: number) => string }) => (
  <span data-part="live-value" className={s.live}>
    {format(useLive(channel, read))}
  </span>
);

/** Whole words, not cmdk's fuzzy match, which finds "Bar phase" for "bass". */
const matches = (_value: string, search: string, keywords: string[] = []) =>
  Number(keywords.join(" ").toLowerCase().includes(search.trim().toLowerCase()));

/** Every sound that does not move this setting yet, with its level right now. */
export const SoundPicker = ({
  used,
  channel,
  levelOf,
  onPick,
  midi,
  onPickMidi,
}: {
  used: AudioVizMetric[];
  midi?: MidiLinks | undefined;
  onPickMidi?: (() => void) | undefined;
  channel: AudioVizChannel;
  levelOf: (snapshot: AudioVizSnapshot, metric: AudioVizMetric) => number;
  onPick: (metric: AudioVizMetric) => void;
}) => (
  <Command className={s.picker} label={t("Search sounds")} loop filter={matches}>
    <Command.Input className={s.search} placeholder={t("Search sounds")} autoFocus />
    <Command.List className={cx(surface.titles, s.list)} label={t("Sounds")}>
      <Command.Empty className={s.note}>{t("Nothing matches")}</Command.Empty>
      {midi ? (
        <Command.Item
          className={s.item}
          data-part="item"
          value="midi"
          keywords={[t("MIDI knob or fader controller")]}
          disabled={midi.status === "unsupported"}
          onSelect={() => onPickMidi?.()}
        >
          {t("MIDI knob or fader")}
          {midi.status === "unsupported" ? (
            <span className={s.note}>{t("Not in this browser")}</span>
          ) : null}
        </Command.Item>
      ) : null}
      {SOUND_GROUPS.map((group) => (
        <Command.Group key={group.label} className={surface.titled} heading={t(group.label)}>
          {group.metrics
            .filter((sound) => !used.includes(sound.value))
            .map((sound) => (
              <Command.Item
                key={sound.value}
                className={s.item}
                data-part="item"
                value={sound.value}
                keywords={[sound.label, group.label, t(sound.label), t(group.label)]}
                data-tip={t(SOUND_HELP[sound.value])}
                onSelect={() => onPick(sound.value)}
              >
                {t(sound.label)}
                <LiveMeter channel={channel} read={(snapshot) => levelOf(snapshot, sound.value)} />
              </Command.Item>
            ))}
        </Command.Group>
      ))}
    </Command.List>
  </Command>
);
