import { t } from "@src/i18n";
import { Fragment, useEffect, useRef, useState } from "react";
import { Button, Field, IconButton, Popover, Select, Slider, Switch } from "@src/ui";
import { humanizeControlName } from "@src/ui/controls/labels";
import { RangeControl } from "@src/ui/controls/RangeControl";
import {
  AUTO_VIZ_MAX_CONNECTIONS,
  autoVizConnectionCount,
  buildAutoVizConnections,
  snapToRange,
} from "utils/autoViz";
import {
  getAudioVizMetricValueForMode,
  type AudioVizChannel,
  type AudioVizConnection,
  type AudioVizMetric,
  type AudioVizSnapshot,
  type EntryAudioModulation,
  type GlobalAudioVizModulation,
} from "utils/audioVizBridge";
import { describeMidiControl } from "utils/midi";
import { AudioGraph, type GraphSetting } from "./AudioGraph";
import { LiveMeter, LiveValue, SOUND_HELP, SoundPicker, soundLabel } from "./AudioSounds";
import type { MidiLinks } from "./useMidiLinks";
import s from "./AudioMixer.module.css";

const VIEW_KEY = "ditherer-mixer-view";
const readView = (): "list" | "graph" => {
  try {
    return localStorage.getItem(VIEW_KEY) === "graph" ? "graph" : "list";
  } catch {
    return "list";
  }
};
const DEFAULT_STRENGTH = 0.5;
/** Percent. The slider covers what is useful; a typed value can go further. */
const SLIDER_LIMIT = 200;
const STRENGTH_LIMIT = 3000;

export type AutoVizMode = "balanced" | "punchy" | "flow" | "chaotic";
const AUTO_VIZ_MODES: Array<{ value: AutoVizMode; label: string }> = [
  { value: "balanced", label: "Balanced" },
  { value: "punchy", label: "Punchy" },
  { value: "flow", label: "Flow" },
  { value: "chaotic", label: "Chaotic" },
];
export type TargetOption = {
  label?: string;
  optionName?: string;
  targetLabel?: string;
  range?: number[];
  step?: number;
  filterOff?: boolean;
};

/** Connections of the mix that is not shown here, but moves the same settings. */
export type OtherMix = (AudioVizConnection & { normalized: boolean })[];

export const buildAudioConnectionDraft = (
  modulation: EntryAudioModulation | GlobalAudioVizModulation | null | undefined,
) => (modulation?.connections ?? []).map((connection) => ({ ...connection }));
export const buildNormalizedMetricsDraft = (
  modulation: EntryAudioModulation | GlobalAudioVizModulation | null | undefined,
) => [...(modulation?.normalizedMetrics ?? [])];

const settingLabel = (name: string) => {
  const label = humanizeControlName(name);
  return label.charAt(0).toUpperCase() + label.slice(1);
};

const decimalsOf = (value: number) => (String(value).split(".")[1] ?? "").length;

/**
 * Splits a chain-wide target, "2. Bloom / threshold" keyed "entryId:threshold",
 * into its filter and setting. Targets of a single filter have no filter part.
 */
export const describeTarget = (key: string, option: TargetOption) => {
  const name = option.label || option.optionName;
  const suffix = ` / ${name}`;
  if (!name || !option.targetLabel?.endsWith(suffix)) {
    return {
      entryId: null,
      filter: null,
      setting: t(settingLabel(option.targetLabel || option.label || key)),
    };
  }
  return {
    entryId: key.slice(0, key.indexOf(":")),
    filter: option.targetLabel.slice(0, -suffix.length),
    setting: t(settingLabel(name)),
  };
};

/** Lists every setting audio can drive, with the sounds that move it. */
export const AudioMixer = ({
  macros,
  channel,
  rangeOptions,
  optionValues,
  connections,
  normalizedMetrics,
  onNormalizedMetricsChange,
  onConnectionsChange,
  autoVizMode,
  autoAmount,
  onAmountChange,
  onAutoVizModeChange,
  autoVizOnChainChange,
  onAutoVizOnChainChange,
  midi,
  midiKeyPrefix = "",
  otherMix = [],
}: {
  macros?: import("react").ReactNode;
  channel: AudioVizChannel;
  rangeOptions: Array<readonly [string, TargetOption]>;
  optionValues: Record<string, unknown>;
  connections: AudioVizConnection[];
  normalizedMetrics: AudioVizMetric[];
  onNormalizedMetricsChange: (metrics: AudioVizMetric[]) => void;
  onConnectionsChange: (connections: AudioVizConnection[]) => void;
  autoVizMode?: AutoVizMode;
  autoAmount?: number;
  onAmountChange?: (amount: number) => void;
  onAutoVizModeChange?: (mode: AutoVizMode) => void;
  autoVizOnChainChange?: boolean;
  onAutoVizOnChainChange?: (enabled: boolean) => void;
  midi?: MidiLinks;
  /** Added to a setting's key to make "entryId:option", when the mixer shows one filter. */
  midiKeyPrefix?: string;
  otherMix?: OtherMix;
}) => {
  const [ownMode, setOwnMode] = useState<AutoVizMode>("balanced");
  const [ownAmount, setOwnAmount] = useState(0);
  const amount = autoAmount ?? ownAmount;
  const setAmount = onAmountChange ?? setOwnAmount;
  const [picking, setPicking] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [view, setView] = useState(readView);
  // A suggested mix brings its own sounds, so the graph starts over.
  const [suggestions, setSuggestions] = useState(0);
  const addRefs = useRef(new Map<string, HTMLButtonElement>());

  /** The widest each strength slider has been, so it does not shrink under a drag. */
  const limits = useRef(new Map<string, number>());

  const learn = midi?.learn;
  useEffect(() => () => learn?.(null), [learn]);

  const mode = autoVizMode ?? ownMode;
  const setMode = onAutoVizModeChange ?? setOwnMode;
  const levelOf = (snapshot: AudioVizSnapshot, metric: AudioVizMetric) =>
    getAudioVizMetricValueForMode(
      snapshot,
      metric,
      snapshot.normalize || normalizedMetrics.includes(metric),
    );

  const suggest = () => {
    const next = buildAutoVizConnections(
      mode,
      rangeOptions.map(([key, option]) => [key, { ...option, value: optionValues[key] }] as const),
      connections,
      amount ? amount / rangeOptions.length : null,
    );
    onConnectionsChange(next.connections);
    onNormalizedMetricsChange(next.normalizedMetrics);
    setSuggestions((count) => count + 1);
  };

  const changeView = (next: "list" | "graph") => {
    setView(next);
    // The graph has nowhere to show that a knob is awaited.
    midi?.learn(null);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Without storage the choice lasts until the page closes.
    }
  };

  const add = (target: string, setting: string, metric: AudioVizMetric) => {
    onConnectionsChange([...connections, { metric, target, weight: DEFAULT_STRENGTH }]);
    setPicking(null);
    setAnnouncement(
      t("{soundLabel} now moves {setting}.", { soundLabel: soundLabel(metric), setting }),
    );
  };

  const remove = (connection: AudioVizConnection, setting: string) => {
    addRefs.current.get(connection.target)?.focus();
    onConnectionsChange(connections.filter((item) => item !== connection));
    setAnnouncement(
      t("{soundLabel} no longer moves {setting}.", {
        soundLabel: soundLabel(connection.metric),
        setting,
      }),
    );
  };

  const targets = rangeOptions.map(([key, option]) => describeTarget(key, option));
  const grouped = new Set(targets.map((target) => target.entryId)).size > 1;
  const nameOf = (index: number) => {
    const { filter, setting } = targets[index];
    return grouped && filter ? `${filter}, ${setting}` : setting;
  };

  const headingOf = (index: number) =>
    `${targets[index].filter}${rangeOptions[index][1].filterOff ? t(", off") : ""}`;

  // A moved knob ends the wait, which takes the focused Cancel button away.
  const waitingFor = useRef<string | null>(null);
  const learningKey = midi?.learning ?? null;
  useEffect(() => {
    const key = waitingFor.current;
    waitingFor.current = learningKey;
    const control = key && learningKey === null ? midi?.controlOf(key) : null;
    const index = rangeOptions.findIndex(([option]) => midiKeyPrefix + option === key);
    if (!control || index < 0) return;
    setAnnouncement(
      t("{describeMidiControl} now moves {nameOf}.", {
        describeMidiControl: describeMidiControl(control),
        nameOf: nameOf(index),
      }),
    );
    if (document.activeElement === document.body) {
      addRefs.current.get(rangeOptions[index][0])?.focus();
    }
  }, [learningKey]);

  const renderSource = (source: AudioVizConnection, name: string) => {
    const sound = soundLabel(source.metric);
    const limitKey = `${source.target} ${source.metric}`;
    const limit = Math.max(
      limits.current.get(limitKey) ?? SLIDER_LIMIT,
      Math.abs(Math.round(source.weight * 100)),
    );
    limits.current.set(limitKey, limit);
    return (
      <div key={source.metric} className={s.source} data-muted={source.muted}>
        <Popover
          label={t("About {sound}", { sound })}
          trigger={
            <button type="button" className={s.sound}>
              {sound}
              <LiveMeter channel={channel} read={(snapshot) => levelOf(snapshot, source.metric)} />
            </button>
          }
        >
          <div className={s.about}>
            <p>{t(SOUND_HELP[source.metric])}</p>
            <Field label={t("Normalize")}>
              <Switch
                label={t("Normalize {sound}", { sound })}
                checked={normalizedMetrics.includes(source.metric)}
                onChange={(on) =>
                  onNormalizedMetricsChange(
                    on
                      ? [...normalizedMetrics, source.metric]
                      : normalizedMetrics.filter((item) => item !== source.metric),
                  )
                }
              />
            </Field>
          </div>
        </Popover>
        <RangeControl
          label={t("{sound} strength for {name}", { sound, name })}
          value={Math.round(source.weight * 100)}
          min={-limit}
          max={limit}
          entryLimit={STRENGTH_LIMIT}
          onChange={(percent) =>
            onConnectionsChange(
              connections.map((item) =>
                item === source ? { ...item, weight: percent / 100 } : item,
              ),
            )
          }
        />
        <span className={s.unit}>%</span>
        <IconButton
          icon={source.muted ? "eyeOff" : "eye"}
          tip={source.muted ? t("Turn on") : t("Turn off")}
          label={
            source.muted
              ? t("Turn on {sound} for {name}", { sound, name })
              : t("Turn off {sound} for {name}", { sound, name })
          }
          onClick={() =>
            onConnectionsChange(
              connections.map((item) =>
                item === source ? { ...item, muted: !source.muted } : item,
              ),
            )
          }
        />
        <IconButton
          icon="close"
          tip={t("Remove")}
          label={t("Remove {sound} from {name}", { sound, name })}
          onClick={() => remove(source, name)}
        />
      </div>
    );
  };

  // Without filter names above them, the settings are the first level of headings.
  const Heading = grouped ? "h4" : "h3";

  /** What moves a setting, and how far. */
  const describeSetting = ([key, option]: readonly [string, TargetOption]) => {
    const sources = connections.filter((connection) => connection.target === key);
    const base = Number(optionValues[key]);
    const [min, max] = option.range ?? [0, 1];
    const step = option.step ?? 0;
    const others = otherMix.filter((connection) => connection.target === key && !connection.muted);
    // A filter's own mix goes first, then the chain's, as in FilterContext.
    const mixes = midiKeyPrefix ? [sources, others] : [others, sources];
    const moved = (levels: (item: AudioVizConnection | OtherMix[number]) => number) =>
      mixes.reduce((value, mix) => {
        if (mix.length === 0) return value;
        const push = mix.reduce(
          (sum, item) => (item.muted ? sum : sum + levels(item) * item.weight),
          0,
        );
        return snapToRange(value + push * (max - min), [min, max], step);
      }, base);
    const live = (snapshot: AudioVizSnapshot) =>
      moved((item) =>
        "normalized" in item
          ? getAudioVizMetricValueForMode(
              snapshot,
              item.metric,
              snapshot.normalize || item.normalized,
            )
          : levelOf(snapshot, item.metric),
      );
    const decimals = step > 0 ? Math.max(decimalsOf(step), decimalsOf(min)) : 2;
    const format = (value: number) => String(Number(value.toFixed(decimals)));
    return { sources, others, base, min, max, moved, live, format };
  };

  const renderSetting = (entry: readonly [string, TargetOption], index: number) => {
    const [key] = entry;
    const { setting } = targets[index];
    const name = nameOf(index);
    const { sources, others, base, min, max, moved, live, format } = describeSetting(entry);
    const active = sources.length > 0;
    const isMoved = active || others.length > 0;
    const midiKey = midiKeyPrefix + key;
    const control = midi?.controlOf(midiKey) ?? null;
    const learning = midi?.learning === midiKey;

    const connect = (
      <Popover
        label={t("Connect {name}", { name })}
        align="end"
        open={picking === key}
        onOpenChange={(open) => setPicking(open ? key : null)}
        trigger={
          <IconButton
            icon="link"
            ref={(element: HTMLButtonElement | null) => {
              if (element) addRefs.current.set(key, element);
              else addRefs.current.delete(key);
            }}
            label={t("Connect {name}", { name })}
            tip={t("Connect a sound")}
          />
        }
      >
        <SoundPicker
          used={sources.map((source) => source.metric)}
          channel={channel}
          levelOf={levelOf}
          onPick={(metric) => add(key, name, metric)}
          midi={midi}
          onPickMidi={() => {
            midi?.learn(midiKey);
            setPicking(null);
          }}
        />
      </Popover>
    );

    return (
      <section
        key={key}
        className={s.setting}
        data-active={active || learning || control !== null}
        aria-label={name}
      >
        <div className={s.row}>
          <Heading className={s.name}>{setting}</Heading>
          {Number.isFinite(base) ? (
            <span className={s.range}>
              {isMoved
                ? t("{format} to {format2}", {
                    format: format(base),
                    format2: format(moved(() => 1)),
                  })
                : format(base)}
            </span>
          ) : null}
          {isMoved && Number.isFinite(base) ? (
            <LiveValue channel={channel} read={live} format={format} />
          ) : null}
          {connect}
        </div>
        {midi && learning ? (
          <div className={s.source}>
            <span className={s.midi} role="status">
              {midi.status === "blocked"
                ? t("MIDI is blocked. Allow it in the browser's site settings.")
                : midi.status === "ready" && !midi.hasInput
                  ? t("No MIDI controller found. Plug one in, then move a knob.")
                  : midi.status === "connecting"
                    ? t("Allow MIDI when the browser asks.")
                    : t("Move a knob or fader.")}
            </span>
            <Button
              className={s.quiet}
              onClick={() => {
                waitingFor.current = null;
                addRefs.current.get(key)?.focus();
                midi.learn(null);
              }}
            >
              {t("Cancel")}
            </Button>
          </div>
        ) : midi && control ? (
          <div className={s.source}>
            <span className={s.midi}>{describeMidiControl(control)}</span>
            {midi.status === "idle" || midi.status === "blocked" ? (
              <Button
                onClick={() => {
                  addRefs.current.get(key)?.focus();
                  void midi.connect();
                }}
              >
                {t("Turn on MIDI")}
              </Button>
            ) : null}
            <IconButton
              icon="close"
              tip={t("Remove")}
              label={t("Remove MIDI from {name}", { name })}
              onClick={() => {
                addRefs.current.get(key)?.focus();
                midi.unlink(midiKey);
                setAnnouncement(t("MIDI no longer moves {name}.", { name }));
              }}
            />
          </div>
        ) : null}
        {active ? (
          <>
            <LiveMeter
              channel={channel}
              read={(snapshot) => (live(snapshot) - min) / (max - min || 1)}
            />
            {sources.map((source) => renderSource(source, name))}
          </>
        ) : null}
        {others.length > 0 ? (
          <p className={s.note}>
            {midiKeyPrefix
              ? t("The chain's mix moves it too, with {sounds}.", {
                  sounds: others.map((item) => soundLabel(item.metric).toLowerCase()).join(", "),
                })
              : t("This filter's own mix moves it too, with {sounds}.", {
                  sounds: others.map((item) => soundLabel(item.metric).toLowerCase()).join(", "),
                })}
          </p>
        ) : null}
      </section>
    );
  };

  const maxAmount = Math.max(1, Math.min(AUTO_VIZ_MAX_CONNECTIONS, rangeOptions.length));

  return (
    <div className={s.mixer}>
      <div className={s.srOnly} aria-live="polite">
        {announcement}
      </div>
      {rangeOptions.length === 0 ? (
        <p className={s.note}>{t("Nothing in the chain has a setting that audio can move.")}</p>
      ) : null}
      {macros}
      <div className={s.toolbar}>
        <Popover label={t("Suggest a mix")} trigger={<Button>{t("Suggest a mix")}</Button>}>
          <div className={s.suggest}>
            <Field label={t("Style")}>
              <Select
                label={t("Style")}
                value={mode}
                options={AUTO_VIZ_MODES}
                onChange={(value) => setMode(value as AutoVizMode)}
              />
            </Field>
            <Field label={t("Amount")} hint={t("How many settings to connect.")}>
              <div className={s.amount}>
                <Slider
                  label={t("Amount")}
                  min={0}
                  max={maxAmount}
                  step={1}
                  value={Math.min(amount, maxAmount)}
                  onChange={setAmount}
                />
              </div>
              <span className={s.amountValue}>
                {amount === 0
                  ? t("Auto, {autoVizConnectionCount}", {
                      autoVizConnectionCount: autoVizConnectionCount(mode, rangeOptions.length),
                    })
                  : Math.min(amount, maxAmount)}
              </span>
            </Field>
            {autoVizOnChainChange !== undefined && onAutoVizOnChainChange ? (
              <Field label={t("Repeat when the chain changes")}>
                <Switch
                  label={t("Repeat when the chain changes")}
                  checked={autoVizOnChainChange}
                  onChange={onAutoVizOnChainChange}
                />
              </Field>
            ) : null}
            <Button variant="outline" disabled={rangeOptions.length === 0} onClick={suggest}>
              {connections.some((item) => rangeOptions.some(([key]) => key === item.target))
                ? t("Replace mix")
                : t("Create mix")}
            </Button>
          </div>
        </Popover>
        <div className={s.views} role="group" aria-label={t("View")}>
          {(["list", "graph"] as const).map((value) => (
            <Button
              key={value}
              className={s.view}
              aria-pressed={view === value}
              onClick={() => changeView(value)}
            >
              {value === "list" ? t("List") : t("Graph")}
            </Button>
          ))}
        </div>
      </div>
      {view === "graph" && rangeOptions.length > 0 ? (
        <AudioGraph
          key={suggestions}
          channel={channel}
          settings={rangeOptions.map((entry, index): GraphSetting => {
            const { sources, others, base, live, format } = describeSetting(entry);
            const isFirst = targets[index].entryId !== targets[index - 1]?.entryId;
            return {
              key: entry[0],
              label: targets[index].setting,
              name: nameOf(index),
              filter: grouped && isFirst ? headingOf(index) : null,
              value: !Number.isFinite(base) ? null : sources.length + others.length > 0 ? (
                <LiveValue channel={channel} read={live} format={format} />
              ) : (
                format(base)
              ),
            };
          })}
          connections={connections}
          levelOf={levelOf}
          onConnect={(metric, setting) => add(setting.key, setting.name, metric)}
          onAnnounce={setAnnouncement}
          renderConnection={renderSource}
        />
      ) : (
        rangeOptions.map((entry, index) => (
          <Fragment key={entry[0]}>
            {grouped && targets[index].entryId !== targets[index - 1]?.entryId ? (
              <h3 className={s.filter}>{headingOf(index)}</h3>
            ) : null}
            {renderSetting(entry, index)}
          </Fragment>
        ))
      )}
    </div>
  );
};
