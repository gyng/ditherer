import { t, tMessage, useLanguage } from "@src/i18n";
import { padName } from "@src/live/looks";
import { MacroControls } from "../App/MacroControls";
import { soundLabel } from "../App/AudioSounds";
import { WarningContext, type InlineWarnings, useLiveWarning } from "./liveWarnings";
import { PendingCode } from "@src/ui/controls/CodeEditor";
import { shapes } from "@src/live/automation";
import { ClockInput, LiveLights } from "./LiveGear";
import { LiveProjection } from "./LiveProjection";
import { liveTabs, liveTab, TAB_LABELS, type LiveTab } from "./liveTabs";
import { reviewPending, subscribeReview } from "utils/codeReview";
import { useLivePads } from "./LivePads";
import { noteKeys, type NoteKey } from "@src/live/notes";
import {
  type ReactNode,
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Button,
  Disclosure,
  Field,
  Heading,
  InfoHeading,
  Select,
  Slider,
  TextField,
  Tabs,
} from "@src/ui";
import {
  subscribeAudioViz,
  getActiveAudioVizChannel,
  getAudioVizSnapshot,
  METRIC_KEYS,
  type AudioVizMetric,
} from "utils/audioVizBridge";
import { getMidiStatus, hasMidiInput, subscribeMidiChanges } from "utils/midi";
import { useShortcuts, withKey } from "utils/shortcuts";
import { position, signalsAt, type Change, type Request } from "@src/live/show";
import type { LiveSession } from "@src/live/session";
import s from "./LivePanel.module.css";

const labelOf = (name: string) =>
  name === "lfo"
    ? "LFO"
    : name === "unlfo"
      ? t("Remove LFO")
      : name[0].toUpperCase() + name.slice(1).replace(/[A-Z]/g, (c) => " " + c.toLowerCase());
const NOTE_NAMES: Partial<Record<NoteKey, string>> = {
  blackout: "Blackout",
  freeze: "Freeze",
  safe: "Safe look",
  takeover: "Take over",
  nextSection: "Next section",
  previousSection: "Previous section",
  jumpSection: "Jump to section",
};
/** What a MIDI note does. */
const nameOfNote = (key: NoteKey) => {
  const name = NOTE_NAMES[key];
  return name ? t(name) : t("Pad {n}", { n: key.slice(3) });
};
const tip = (key: string, label: string) => withKey(label, "live-" + key);
const NumberField = ({
  label,
  value,
  min,
  max,
  step = 1,
  set,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  set: (v: number) => void;
}) => {
  const [draft, edit] = useState<string | null>(null);
  return (
    <Field label={label}>
      <TextField
        label={label}
        type="number"
        min={min}
        max={max}
        step={step}
        value={draft ?? value}
        onChange={(event) => {
          const input = event.currentTarget;
          edit(input.value);
          if (input.value && input.validity.valid) set(input.valueAsNumber);
        }}
        onBlur={() => edit(null)}
      />
    </Field>
  );
};

const Monitor = ({ live }: { live: LiveSession }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    const image = live.output?.picture;
    if (!canvas || !image?.width) return;
    const scale = 240 / Math.max(image.width, image.height);
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  });
  return (
    <canvas
      ref={ref}
      width={240}
      className={s.monitor}
      role="img"
      aria-label={t("Audience preview")}
    />
  );
};

const SignalControls = ({ live }: { live: LiveSession }) => {
  const [signal, choose] = useState<AudioVizMetric>("level");
  const [mode, setMode] = useState("hold");
  const [value, setValue] = useState(1);
  const [beats, setBeats] = useState(4);
  const [shape, setShape] = useState<(typeof shapes)[number]>("sine");
  const [phase, setPhase] = useState(0);
  const [depth, setDepth] = useState(1);
  const [pattern, setPattern] = useState("1010");
  const [when, setWhen] = useState<NonNullable<Request["when"]>>("now");
  const [bars, setBars] = useState(2);
  const audio = getAudioVizSnapshot(getActiveAudioVizChannel());
  const available = audio.status === "live";
  const show = live.show;
  const signals = signalsAt(show, available ? audio : undefined);
  const selected = signals[signal];
  const request: Extract<Change, { signal: string }> =
    mode === "lfo"
      ? { action: "lfo", signal, shape, phase, depth, beats }
      : mode === "unlfo"
        ? { action: "unlfo", signal }
        : mode === "pulse"
          ? { action: "pulse", signal, value, pattern }
          : mode === "ramp"
            ? { action: "ramp", signal, value, beats }
            : mode === "release"
              ? { action: "release", signal }
              : { action: "hold", signal, value };
  const valid = mode !== "pulse" || /^[01]{1,64}$/.test(pattern);
  const late = when === "atBar" && bars <= position(show).bar;
  useLiveWarning(
    "Sound",
    late ? t("Choose a later bar.") : !valid ? t("Check the pulse pattern.") : "",
  );
  const describe = (key: AudioVizMetric) =>
    `${signals[key].value.toFixed(2)} · ${t(signals[key].driver)}`;
  return (
    <div className={s.section}>
      <Field
        label={t("Signal")}
        stacked
        hint={t(
          "Hold, ramp, pulse or cycle a signal with or without sound. Release to follow the source. Removing an LFO holds its current value.",
        )}
      >
        <Select
          label={t("Signal")}
          value={signal}
          onChange={(key) => choose(key as AudioVizMetric)}
          options={METRIC_KEYS.map((key) => ({ value: key, label: soundLabel(key), named: true }))}
        />
      </Field>
      <div className={s.reading}>
        <span>
          {selected.mode === "source"
            ? t("Current")
            : selected.mode === "hold"
              ? t("Held")
              : t(labelOf(selected.mode))}
        </span>
        <span>{describe(signal)}</span>
      </div>
      <Field label={t("Control")}>
        <Select
          label={t("Signal control")}
          value={mode}
          onChange={setMode}
          options={["hold", "ramp", "pulse", "release", "lfo", "unlfo"].map((value) => ({
            value,
            label: labelOf(value),
          }))}
        />
      </Field>
      {show.lfos[signal] && (
        <p>
          {t("{driver} LFO · {shape} · {beats} beats · phase {phase} · depth {depth}", {
            driver: t(show.lfos[signal].driver),
            shape: show.lfos[signal].shape,
            beats: show.lfos[signal].beats,
            phase: show.lfos[signal].phase,
            depth: show.lfos[signal].depth,
          })}
        </p>
      )}
      {mode === "lfo" && (
        <>
          <Field
            label={t("Shape")}
            hint={t(
              "The signal cycles between zero and the selected depth. Release a held value to see or hear the cycle.",
            )}
          >
            <Select
              label={t("LFO shape")}
              options={shapes.map((value) => ({
                value,
                label: value === "square" ? "Square##wave" : labelOf(value),
              }))}
              value={shape}
              onChange={(v) => setShape(v as typeof shape)}
            />
          </Field>
          <NumberField
            label={t("Cycle beats")}
            value={beats}
            set={setBeats}
            min={0.25}
            max={256}
            step={0.25}
          />
          <NumberField
            label={t("Phase")}
            value={phase}
            set={setPhase}
            min={0}
            max={1}
            step={0.01}
          />
          <NumberField
            label={t("Depth")}
            value={depth}
            set={setDepth}
            min={0}
            max={1}
            step={0.01}
          />
        </>
      )}
      {!["release", "lfo", "unlfo"].includes(mode) && (
        <Field label={t("Value {value}", { value: value.toFixed(2) })}>
          <Slider
            label={t("Signal value")}
            value={value}
            min={0}
            max={1}
            step={0.01}
            onChange={(n) => {
              setValue(n);
              if (mode === "hold" && when === "now") live.cue({ action: "hold", signal, value: n });
            }}
          />
        </Field>
      )}
      {mode === "ramp" && (
        <NumberField
          label={t("Ramp beats")}
          min={0.25}
          max={256}
          step={0.25}
          value={beats}
          set={setBeats}
        />
      )}
      {mode === "pulse" && (
        <>
          <Field
            label={t("Beat pattern")}
            hint={t("Use 1 for a pulse and 0 for a rest. The pattern repeats.")}
          >
            <TextField
              label={t("Beat pattern")}
              maxLength={64}
              value={pattern}
              onChange={(event) => setPattern(event.target.value)}
              aria-invalid={!valid}
            />
          </Field>
        </>
      )}
      <Field label={t("When")}>
        <Select
          label={t("When")}
          value={when}
          onChange={(v) => setWhen(v as typeof when)}
          options={["now", "nextBeat", "nextBar", "inBars", "atBar"].map((value) => ({
            value,
            label: labelOf(value),
          }))}
        />
      </Field>
      {(when === "inBars" || when === "atBar") && (
        <NumberField
          label={when === "inBars" ? t("In bars") : t("Bar")}
          min={1}
          max={1000000}
          value={bars}
          set={setBars}
        />
      )}
      {late && <p>{t("Choose a later bar.")}</p>}
      <div className={s.buttons}>
        <Button
          variant="outline"
          disabled={!valid || late}
          onClick={() => {
            if (when === "atBar" && bars <= position(live.show).bar) return;
            live.cue({
              ...request,
              when,
              ...(when === "inBars" ? { bars } : when === "atBar" ? { bar: bars } : {}),
            });
          }}
        >
          {mode === "lfo"
            ? t("Set LFO")
            : mode === "unlfo"
              ? t("Remove LFO")
              : t(labelOf(mode) + " signal")}
        </Button>
        <Button onClick={() => live.cue({ action: "release", signal })}>{t("Release now")}</Button>
      </div>
      {live.midiOn && getMidiStatus() === "ready" && (
        <>
          <Button
            disabled={!valid}
            onClick={() => {
              live.learn(live.learning ? "cancel" : request);
            }}
          >
            {live.learning ? t("Cancel MIDI learn") : t("Learn on MIDI")}
          </Button>
          {live.learning && (
            <p>{t("Move a control or play a note. Learning replaces its current assignment.")}</p>
          )}
        </>
      )}
      <Disclosure label={t("All signals")}>
        {METRIC_KEYS.map((key) => (
          <div key={key} className={s.reading}>
            <span>{soundLabel(key)}</span>
            <span>
              {describe(key)}
              {signals[key].mode === "hold" ? ` · ${t("Held")}` : ""}
            </span>
          </div>
        ))}
      </Disclosure>
    </div>
  );
};

type Props = {
  live: LiveSession;
  source: ReactNode;
  mappings?: ReactNode;
} & (
  | { slideshow: true; agents?: never; tab?: never; selectTab?: never; agentWarning?: never }
  | {
      slideshow?: false;
      agents: ReactNode;
      tab: LiveTab;
      selectTab: (tab: LiveTab) => void;
      agentWarning: string;
    }
);
export const LivePanel = memo(function LivePanel({
  agents,
  live,
  source,
  mappings,
  slideshow,
  tab,
  selectTab,
  agentWarning,
}: Props) {
  useLanguage();
  const [, refresh] = useState(0);
  useEffect(() => live.subscribe(() => refresh((n) => n + 1)), [live]);
  useEffect(() => subscribeMidiChanges(() => refresh((n) => n + 1)), []);
  useShortcuts();
  const { show, output } = live;
  const { bar, beat } = position(show);
  const midi = getMidiStatus();
  const tempoLabel = show.clockInput ? t("MIDI clock") : t(show.tempoFrom);
  const sync = live.syncStatus;
  const queue = (
    <>
      {show.queue.length > 0 && (
        <div className={s.queue} aria-label={t("Pending cues")} role="group">
          {show.queue.map((c) => (
            <div className={s.reading} key={c.id}>
              <span>
                #{c.id} {t(c.driver)} · {t(c.request.action)}{" "}
                {"signal" in c.request
                  ? c.request.signal
                  : "pad" in c.request
                    ? c.request.pad
                    : "media" in c.request
                      ? c.request.media
                      : "option" in c.request
                        ? c.request.option
                        : c.request.action === "look"
                          ? padName(c.request)
                          : ""}{" "}
                · {c.bar ? "bar " + c.bar : "beat " + (Math.floor(c.due) + 1)}
              </span>
              <Button
                aria-label={t("Cancel cue {id}", { id: c.id })}
                onClick={() => live.cancel(c.id, "person")}
              >
                {t("Cancel")}
              </Button>
            </div>
          ))}
        </div>
      )}
    </>
  );
  const clockNotice =
    show.clockInput && sync !== "following"
      ? t("MIDI clock {sync}. Keeping the last tempo.", { sync: t(sync) })
      : "";
  const sound = (
    <div className={s.section}>
      <Disclosure
        label={t("Clock")}
        summary={Math.round(show.bpm * 10) / 10 + " BPM · " + tempoLabel}
      >
        <div className={s.section}>
          <div className={s.reading}>
            <Heading>{t("Clock")}</Heading>
            <span>{t("Bar {bar} · Beat {beat}", { bar, beat })}</span>
          </div>
          {live.midiOn && midi === "ready" && <ClockInput live={live} />}
          <NumberField
            label={"BPM · " + tempoLabel}
            value={show.bpm}
            min={20}
            max={300}
            step={0.1}
            set={(bpm) => live.cue({ action: "tempo", bpm })}
          />
          <NumberField
            label={t("Beats per bar")}
            value={show.beatsPerBar}
            min={1}
            max={16}
            set={(beatsPerBar) => live.cue({ action: "meter", beatsPerBar })}
          />
          <div className={s.buttons}>
            <Button
              data-tip={tip("clock", t("Start or stop clock"))}
              variant="outline"
              onClick={() => live.cue({ action: show.running ? "stop" : "start" })}
            >
              {show.running ? t("Stop clock") : t("Start clock")}
            </Button>
            <Button
              data-tip={tip("tap", t("Tap tempo"))}
              variant="outline"
              onClick={() => live.cue({ action: "tap" })}
            >
              {t("Tap tempo")}
            </Button>
            <Button
              data-tip={tip("downbeat", t("Downbeat"))}
              onClick={() => live.cue({ action: "downbeat" })}
            >
              {t("Downbeat")}
            </Button>
            <Button
              data-tip={tip("auto", t("Follow source tempo"))}
              onClick={() => live.cue({ action: "auto" })}
            >
              {t("Follow source tempo")}
            </Button>
            <Button
              data-tip={tip("earlier", t("Nudge back"))}
              onClick={() => live.cue({ action: "nudge", beats: -0.125 })}
            >
              {t("−⅛ beat")}
            </Button>
            <Button
              data-tip={tip("later", t("Nudge ahead"))}
              onClick={() => live.cue({ action: "nudge", beats: 0.125 })}
            >
              {t("+⅛ beat")}
            </Button>
          </div>
        </div>
      </Disclosure>
      <div className={s.section}>
        <Heading>{t("Signals")}</Heading>
        {source}
        <MacroControls live={live} />
        <Disclosure
          label={t("Control signals")}
          summary={
            t("{count} held", { count: Object.keys(show.overrides).length }) +
            (Object.keys(show.lfos).length ? " · " + Object.keys(show.lfos).length + " LFO" : "")
          }
        >
          <SignalControls live={live} />
        </Disclosure>
      </div>
      {slideshow && (
        <div className={s.section}>
          <Heading>{t("Mappings")}</Heading>
          {mappings}
        </div>
      )}
    </div>
  );
  const gear = (
    <div className={s.section}>
      <Heading>{t("Gear")}</Heading>
      {midi === "unsupported" ? (
        <p>{t("MIDI unavailable. Use buttons or keys.")}</p>
      ) : (
        <>
          <Button
            variant="outline"
            data-tip={tip("midi", t("Connect or disconnect MIDI"))}
            onClick={() => live.midi(!live.midiOn)}
          >
            {live.midiOn ? t("Disconnect MIDI") : t("Connect MIDI")}
          </Button>
          {live.midiOn && (
            <p>
              {midi === "blocked"
                ? t("MIDI blocked. Allow MIDI in browser permissions or use buttons and keys.")
                : midi === "connecting"
                  ? t("Connecting…")
                  : !hasMidiInput()
                    ? t("No MIDI input. Use buttons or keys.")
                    : live.learning === "tempo"
                      ? t("Move a knob or fader to set 40 to 240 BPM.")
                      : output
                        ? t("Choose Learn, then play a note on any channel.")
                        : t(
                            "Choose Learn here for the tempo, or beside a value under Control signals.",
                          )}
            </p>
          )}
          {live.midiOn && midi === "ready" && (
            <Button
              data-tip={tip("learn-tempo", t("Learn tempo on MIDI"))}
              onClick={() => live.learnTempo()}
            >
              {live.learning === "tempo" ? t("Cancel tempo learn") : t("Learn tempo on MIDI")}
            </Button>
          )}
          {output && live.midiOn && midi === "ready" && <LiveLights live={live} />}
          {output && live.midiOn && midi === "ready" && (
            <Disclosure label={t("MIDI notes")}>
              {noteKeys.map((key) => (
                <div className={s.buttons} key={key}>
                  <span>
                    {nameOfNote(key)} ·{" "}
                    {live.notes[key] === null
                      ? t("Unassigned")
                      : t("Note {value}", { value: live.notes[key] })}
                  </span>
                  <Button
                    aria-label={t("Learn {replace}", {
                      replace: nameOfNote(key),
                    })}
                    onClick={() => {
                      live.learn(live.learning === key ? "cancel" : key);
                    }}
                  >
                    {live.learning === key ? t("Cancel") : t("Learn")}
                  </Button>
                  <Button
                    aria-label={t("Clear {replace} note", { replace: key.replace("pad", "pad ") })}
                    onClick={() => live.bind(key, null)}
                  >
                    {t("Clear")}
                  </Button>
                </div>
              ))}
            </Disclosure>
          )}
        </>
      )}
    </div>
  );
  if (slideshow)
    return (
      <div className={s.panel} data-live-panel="">
        {queue}
        {clockNotice && <p role="status">{clockNotice}</p>}
        {sound}
        {gear}
      </div>
    );
  const setup = (
    <div className={s.section}>
      <div className={s.section}>
        <div className={s.reading}>
          <InfoHeading
            label={t("Output")}
            hint={t(
              "Open a window for the audience or use this screen. Tap the picture or press Escape to return. Playback may pause if both windows are hidden. Set safe look replaces the initial still with the current picture.",
            )}
          />
          {output && (
            <span>
              {output.where === "window" ? t("Output open") : t("Preview")} ·{" "}
              {t("{fps} fps", { fps: live.fps })}
            </span>
          )}
        </div>
        <div className={s.buttons}>
          {output?.where === "window" ? (
            <Button
              variant="outline"
              data-tip={tip("close", t("Close output"))}
              onClick={() => output.close()}
            >
              {t("Close output")}
            </Button>
          ) : (
            <Button
              variant="solid"
              data-tip={tip("window", t("Open output"))}
              onClick={() => live.open()}
            >
              {t("Open output")}
            </Button>
          )}
          <Button data-tip={tip("here", t("Use this screen"))} onClick={() => live.open(true)}>
            {t("Use this screen")}
          </Button>
        </div>
        {output?.needsPlacement && !output.fullscreen && (
          <p>{output.note && tMessage(output.note)}</p>
        )}
        {output?.where === "window" && (
          <p>
            {output.fullscreen
              ? t("Fullscreen")
              : tip("fullscreen", t("Click the picture for fullscreen"))}
          </p>
        )}
        {output?.where === "window" && !output.drivenByOutput && (
          <p>{t("Keep the output window visible to prevent pauses.")}</p>
        )}

        {output && !navigator.wakeLock && (
          <p>{t("Screen wake lock unavailable. Turn off automatic sleep on this device.")}</p>
        )}
      </div>
      {output && (
        <>
          <Disclosure label={t("Output settings")}>
            <Button
              disabled={!output.ready}
              data-tip={tip("remember", t("Set safe look"))}
              onClick={() => live.cue({ action: "remember" })}
            >
              {t("Set safe look")}
            </Button>

            <NumberField
              label={t("Flashes per second")}
              min={1}
              max={12}
              value={output.limit}
              set={(limit) => {
                output.limit = limit;
              }}
            />
            <p>
              {t(
                "Limits abrupt full-picture changes. Higher rates can put photosensitive viewers at risk.",
              )}
            </p>
            {output.limited && <p>{t("Holding a flash")}</p>}
          </Disclosure>
          <Disclosure label={t("Projection mapping")}>
            <LiveProjection output={output} />
          </Disclosure>
        </>
      )}
      {gear}
      <div className={s.section}>{agents}</div>
    </div>
  );
  const tempo = Math.round(show.bpm * 10) / 10 + " BPM · " + tempoLabel;
  return (
    <Workspace
      live={live}
      tab={tab}
      selectTab={selectTab}
      sound={sound}
      setup={setup}
      queue={queue}
      clockNotice={clockNotice}
      agentWarning={agentWarning}
      clock={
        <>
          <span>{show.running ? tempo : t("Clock stopped")}</span>
          <span>{t("Bar {bar} · Beat {beat}", { bar, beat })}</span>
        </>
      }
    />
  );
});

const sourceWarning = () => {
  const source = getAudioVizSnapshot("chain");
  return source.status === "error" ? source.error : "";
};

function Workspace({
  live,
  tab,
  selectTab,
  sound,
  setup,
  queue,
  clock,
  clockNotice,
  agentWarning,
}: {
  live: LiveSession;
  tab: LiveTab;
  selectTab: (tab: LiveTab) => void;
  sound: ReactNode;
  setup: ReactNode;
  queue: ReactNode;
  clock: ReactNode;
  clockNotice: string;
  agentWarning: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const focusMedia = useRef(false);
  useLayoutEffect(() => {
    // A show key can select a different tab without a pointer or Radix moving focus.
    const list = panel.current?.querySelector('[role="tablist"]');
    if (list && (focusMedia.current || list.contains(document.activeElement)))
      list.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
    focusMedia.current = false;
  }, [tab]);
  const { show, output } = live;
  const pads = useLivePads(live, tab === "Play", () => {
    focusMedia.current = true;
    selectTab("Media");
  });
  const pending = useSyncExternalStore(subscribeReview, reviewPending);
  const audioError = useSyncExternalStore(subscribeAudioViz, sourceWarning);
  const midi = getMidiStatus();
  const map = output?.mapping;
  const [inline, report] = useState<InlineWarnings>({});
  const issues = {
    Play: [
      live.skipped.length
        ? t("Skipped to keep up · {name}. Retrying automatically.", {
            name: live.skipped.map((step) => step.name).join(", "),
          })
        : "",
      live.warning,
      live.cueError,
      output && live.sectionWarning,
      output && live.listNote,
      output &&
        live.listReport &&
        !live.listReport.startsWith("All section references") &&
        live.listReport,
      (pending || pads?.review) && t("Review code before playing."),
    ],
    Sound: [clockNotice, audioError],
    Media: [pads?.warning, output && live.storageNote],
    Setup: [
      !output?.needsPlacement && output?.note,
      map?.warning,
      map?.scan && t("Calibration patterns on output. Cancel in Setup."),
      map?.note && !map.note.startsWith("Map saved") && map.note,
      output?.limited && t("Holding a flash"),
      live.lightError,
      agentWarning,
      live.midiOn &&
        (midi === "blocked"
          ? t("MIDI blocked. Allow MIDI in browser permissions or use buttons and keys.")
          : midi === "ready" && !hasMidiInput() && t("No MIDI input. Use buttons or keys.")),
    ],
  };
  const content = {
    Play: (
      <>
        <PendingCode />
        {pads?.play ?? (
          <div className={s.guide}>
            <Heading>{t("Preview a show")}</Heading>
            <p>
              {t(
                "Choose “Start show” to preview your picture here. When you’re ready, choose an output in Setup.",
              )}
            </p>
            <dl>
              <dt>{t("Media")}</dt>
              <dd>{t("Assign looks and clips to pads or load a saved set.")}</dd>
              <dt>{t("Play##tab for performing")}</dt>
              <dd>{t("Trigger pads and mix between decks A and B.")}</dd>
              <dt>{t("Sound")}</dt>
              <dd>{t("Set the tempo or sync to audio.")}</dd>
              <dt>{t("Setup")}</dt>
              <dd>{t("Open an audience window or use this screen.")}</dd>
            </dl>
          </div>
        )}
        {queue}
      </>
    ),
    Sound: sound,
    Media: pads?.media ?? (
      <p>{t("Start a show to assign pads or load a set in private preview.")}</p>
    ),
    Setup: setup,
  };
  for (const { name, message } of Object.values(inline)) issues[name].push(message);
  const warnings = liveTabs.flatMap((name) =>
    issues[name].flatMap((text) => (text ? [t(TAB_LABELS[name]) + " · " + tMessage(text)] : [])),
  );
  return (
    <div ref={panel} className={s.panel + " " + s.workspace} data-live-panel="">
      <div className={s.overview}>
        {output && <Monitor live={live} />}
        <div className={s.details}>
          {pads && (
            <div className={s.program} data-tip={pads.underlying ?? pads.program}>
              <strong aria-live="polite" aria-atomic="true">
                <b data-on-air={output?.where === "window" || undefined}>{pads.outputLabel} ·</b>{" "}
                {pads.program}
              </strong>
              {pads.underlying && <span>{pads.underlying}</span>}
            </div>
          )}
          <div className={s.clock}>{clock}</div>
          <div className={s.reading}>
            <span className={s.operator}>
              {show.agent === "playing"
                ? t("Agent playing")
                : show.agent === "blocked"
                  ? t("Agent blocked")
                  : output
                    ? t("Manual")
                    : t("Show stopped")}
            </span>
            {show.agent === "blocked" ? (
              <Button onClick={() => live.allow()}>{t("Allow agents")}</Button>
            ) : (
              output && (
                <Button
                  variant="outline"
                  data-tip={tip("takeover", t("Take over"))}
                  onClick={() => live.safety("takeover")}
                >
                  {t("Take over")}
                </Button>
              )
            )}
            {!output && (
              <Button
                variant="solid"
                data-tip={tip("start", t("Start show"))}
                onClick={() => live.enable()}
              >
                {t("Start show")}
              </Button>
            )}
          </div>
        </div>
      </div>
      {output && (
        <div className={s.performance}>
          {(["blackout", "freeze", "safe"] as const).map((key) => {
            const label = key === "safe" ? t("Safe look") : t(labelOf(key));
            return (
              <Button
                key={key}
                disabled={!output.ready}
                variant="outline"
                className={s.safety}
                aria-pressed={show[key]}
                data-tip={tip(key, label)}
                onClick={() => live.safety(key)}
              >
                {label}
              </Button>
            );
          })}
        </div>
      )}
      {warnings.length > 0 && (
        <div className={s.warnings} role="status" tabIndex={0}>
          {warnings.map((text, i) => (
            <div key={i}>{text}</div>
          ))}
        </div>
      )}
      <WarningContext.Provider value={report}>
        <Tabs
          label={t("Live")}
          keepMounted
          value={tab}
          onChange={(v) => selectTab(liveTab(v))}
          tabs={liveTabs.map((name) => ({
            value: name,
            content: content[name],
            label: (
              <>
                {t(TAB_LABELS[name])}
                {issues[name].some(Boolean) && <strong aria-hidden="true"> !</strong>}
              </>
            ),
          }))}
        />
      </WarningContext.Provider>
    </div>
  );
}
