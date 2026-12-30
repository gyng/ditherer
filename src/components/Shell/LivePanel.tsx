import { padName } from "@src/live/looks";
import { MacroControls } from "../App/MacroControls";
import { WarningContext, type InlineWarnings, useLiveWarning } from "./liveWarnings";
import { PendingCode } from "@src/ui/controls/CodeEditor";
import { shapes } from "@src/live/automation";
import { ClockInput, LiveLights } from "./LiveGear";
import { LiveProjection } from "./LiveProjection";
import { liveTabs, liveTab, type LiveTab } from "./liveTabs";
import { reviewPending, subscribeReview } from "utils/codeReview";
import { useLivePads } from "./LivePads";
import { noteKeys } from "@src/live/notes";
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
      ? "Remove LFO"
      : name[0].toUpperCase() + name.slice(1).replace(/[A-Z]/g, (c) => " " + c.toLowerCase());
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
    <canvas ref={ref} width={240} className={s.monitor} role="img" aria-label="Audience preview" />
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
  useLiveWarning("Sound", late ? "Choose a later bar." : !valid ? "Check the pulse pattern." : "");
  const describe = (key: AudioVizMetric) =>
    `${signals[key].value.toFixed(2)} · ${signals[key].driver}`;
  return (
    <div className={s.section}>
      <Field
        label="Signal"
        stacked
        hint="Hold, ramp, pulse or cycle a signal with or without sound. Release to follow the source. Removing an LFO holds its current value."
      >
        <Select
          label="Signal"
          value={signal}
          onChange={(key) => choose(key as AudioVizMetric)}
          options={METRIC_KEYS.map((key) => ({ value: key, label: labelOf(key) }))}
        />
      </Field>
      <div className={s.reading}>
        <span>
          {selected.mode === "source"
            ? "Current"
            : selected.mode === "hold"
              ? "Held"
              : labelOf(selected.mode)}
        </span>
        <span>{describe(signal)}</span>
      </div>
      <Field label="Control">
        <Select
          label="Signal control"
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
          {show.lfos[signal].driver} LFO · {show.lfos[signal].shape} · {show.lfos[signal].beats}{" "}
          beats · phase {show.lfos[signal].phase} · depth {show.lfos[signal].depth}
        </p>
      )}
      {mode === "lfo" && (
        <>
          <Field
            label="Shape"
            hint="The signal cycles between zero and the selected depth. Release a held value to see or hear the cycle."
          >
            <Select
              label="LFO shape"
              options={shapes.map((value) => ({ value, label: labelOf(value) }))}
              value={shape}
              onChange={(v) => setShape(v as typeof shape)}
            />
          </Field>
          <NumberField
            label="Cycle beats"
            value={beats}
            set={setBeats}
            min={0.25}
            max={256}
            step={0.25}
          />
          <NumberField label="Phase" value={phase} set={setPhase} min={0} max={1} step={0.01} />
          <NumberField label="Depth" value={depth} set={setDepth} min={0} max={1} step={0.01} />
        </>
      )}
      {!["release", "lfo", "unlfo"].includes(mode) && (
        <Field label={"Value " + value.toFixed(2)}>
          <Slider
            label="Signal value"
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
          label="Ramp beats"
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
            label="Beat pattern"
            hint="Use 1 for a pulse and 0 for a rest. The pattern repeats."
          >
            <TextField
              label="Beat pattern"
              maxLength={64}
              value={pattern}
              onChange={(event) => setPattern(event.target.value)}
              aria-invalid={!valid}
            />
          </Field>
        </>
      )}
      <Field label="When">
        <Select
          label="When"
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
          label={when === "inBars" ? "In bars" : "Bar"}
          min={1}
          max={1000000}
          value={bars}
          set={setBars}
        />
      )}
      {late && <p>Choose a later bar.</p>}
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
          {mode === "lfo" ? "Set LFO" : mode === "unlfo" ? "Remove LFO" : labelOf(mode) + " signal"}
        </Button>
        <Button onClick={() => live.cue({ action: "release", signal })}>Release now</Button>
      </div>
      {live.midiOn && getMidiStatus() === "ready" && (
        <>
          <Button
            disabled={!valid}
            onClick={() => {
              live.learn(live.learning ? "cancel" : request);
            }}
          >
            {live.learning ? "Cancel MIDI learn" : "Learn on MIDI"}
          </Button>
          {live.learning && (
            <p>Move a control or play a note. Learning replaces its current assignment.</p>
          )}
        </>
      )}
      <Disclosure label="All signals">
        {METRIC_KEYS.map((key) => (
          <div key={key} className={s.reading}>
            <span>{labelOf(key)}</span>
            <span>
              {describe(key)}
              {signals[key].mode === "hold" ? " · held" : ""}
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
  const [, refresh] = useState(0);
  useEffect(() => live.subscribe(() => refresh((n) => n + 1)), [live]);
  useEffect(() => subscribeMidiChanges(() => refresh((n) => n + 1)), []);
  useShortcuts();
  const { show, output } = live;
  const { bar, beat } = position(show);
  const midi = getMidiStatus();
  const tempoLabel = show.clockInput ? "MIDI clock" : show.tempoFrom;
  const sync = live.syncStatus;
  const queue = (
    <>
      {show.queue.length > 0 && (
        <div className={s.queue} aria-label="Pending cues" role="group">
          {show.queue.map((c) => (
            <div className={s.reading} key={c.id}>
              <span>
                #{c.id} {c.driver} · {c.request.action}{" "}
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
              <Button aria-label={"Cancel cue " + c.id} onClick={() => live.cancel(c.id, "person")}>
                Cancel
              </Button>
            </div>
          ))}
        </div>
      )}
    </>
  );
  const clockNotice =
    show.clockInput && sync !== "following"
      ? "MIDI clock " + sync + ". Keeping the last tempo."
      : "";
  const sound = (
    <div className={s.section}>
      <Disclosure label="Clock" summary={Math.round(show.bpm * 10) / 10 + " BPM · " + tempoLabel}>
        <div className={s.section}>
          <div className={s.reading}>
            <Heading>Clock</Heading>
            <span>
              Bar {bar} · Beat {beat}
            </span>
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
            label="Beats per bar"
            value={show.beatsPerBar}
            min={1}
            max={16}
            set={(beatsPerBar) => live.cue({ action: "meter", beatsPerBar })}
          />
          <div className={s.buttons}>
            <Button
              data-tip={tip("clock", "Start or stop clock")}
              variant="outline"
              onClick={() => live.cue({ action: show.running ? "stop" : "start" })}
            >
              {show.running ? "Stop clock" : "Start clock"}
            </Button>
            <Button
              data-tip={tip("tap", "Tap tempo")}
              variant="outline"
              onClick={() => live.cue({ action: "tap" })}
            >
              Tap tempo
            </Button>
            <Button
              data-tip={tip("downbeat", "Downbeat")}
              onClick={() => live.cue({ action: "downbeat" })}
            >
              Downbeat
            </Button>
            <Button
              data-tip={tip("auto", "Follow source tempo")}
              onClick={() => live.cue({ action: "auto" })}
            >
              Follow source tempo
            </Button>
            <Button
              data-tip={tip("earlier", "Nudge back")}
              onClick={() => live.cue({ action: "nudge", beats: -0.125 })}
            >
              −⅛ beat
            </Button>
            <Button
              data-tip={tip("later", "Nudge ahead")}
              onClick={() => live.cue({ action: "nudge", beats: 0.125 })}
            >
              +⅛ beat
            </Button>
          </div>
        </div>
      </Disclosure>
      <div className={s.section}>
        <Heading>Signals</Heading>
        {source}
        <MacroControls live={live} />
        <Disclosure
          label="Control signals"
          summary={
            Object.keys(show.overrides).length +
            " held" +
            (Object.keys(show.lfos).length ? " · " + Object.keys(show.lfos).length + " LFO" : "")
          }
        >
          <SignalControls live={live} />
        </Disclosure>
      </div>
      {slideshow && (
        <div className={s.section}>
          <Heading>Mappings</Heading>
          {mappings}
        </div>
      )}
    </div>
  );
  const gear = (
    <div className={s.section}>
      <Heading>Gear</Heading>
      {midi === "unsupported" ? (
        <p>MIDI unavailable. Use buttons or keys.</p>
      ) : (
        <>
          <Button
            variant="outline"
            data-tip={tip("midi", "Connect or disconnect MIDI")}
            onClick={() => live.midi(!live.midiOn)}
          >
            {live.midiOn ? "Disconnect MIDI" : "Connect MIDI"}
          </Button>
          {live.midiOn && (
            <p>
              {midi === "blocked"
                ? "MIDI blocked. Allow MIDI in browser permissions or use buttons and keys."
                : midi === "connecting"
                  ? "Connecting…"
                  : !hasMidiInput()
                    ? "No MIDI input. Use buttons or keys."
                    : live.learning === "tempo"
                      ? "Move a knob or fader to set 40 to 240 BPM."
                      : output
                        ? "Choose Learn, then play a note on any channel."
                        : "Learn tempo here or a value under Control signals."}
            </p>
          )}
          {live.midiOn && midi === "ready" && (
            <Button
              data-tip={tip("learn-tempo", "Learn tempo on MIDI")}
              onClick={() => live.learnTempo()}
            >
              {live.learning === "tempo" ? "Cancel tempo learn" : "Learn tempo on MIDI"}
            </Button>
          )}
          {output && live.midiOn && midi === "ready" && <LiveLights live={live} />}
          {output && live.midiOn && midi === "ready" && (
            <Disclosure label="MIDI notes">
              {noteKeys.map((key) => (
                <div className={s.buttons} key={key}>
                  <span>
                    {labelOf(key).replace("Pad", "Pad ")} ·{" "}
                    {live.notes[key] === null ? "Unassigned" : "Note " + live.notes[key]}
                  </span>
                  <Button
                    aria-label={
                      "Learn " + key.replace("pad", "pad ").replace("Section", " section")
                    }
                    onClick={() => {
                      live.learn(live.learning === key ? "cancel" : key);
                    }}
                  >
                    {live.learning === key ? "Cancel" : "Learn"}
                  </Button>
                  <Button
                    aria-label={"Clear " + key.replace("pad", "pad ") + " note"}
                    onClick={() => live.bind(key, null)}
                  >
                    Clear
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
            label="Output"
            hint="Open a window for the audience or use this screen. Tap the picture or press Escape to return. Playback may pause if both windows are hidden. Set safe look replaces the initial still with the current picture."
          />
          {output && (
            <span>
              {output.where === "window" ? "Output open" : "Preview"} · {live.fps} fps
            </span>
          )}
        </div>
        <div className={s.buttons}>
          {output?.where === "window" ? (
            <Button
              variant="outline"
              data-tip={tip("close", "Close output")}
              onClick={() => output.close()}
            >
              Close output
            </Button>
          ) : (
            <Button
              variant="solid"
              data-tip={tip("window", "Open output")}
              onClick={() => live.open()}
            >
              Open output
            </Button>
          )}
          <Button data-tip={tip("here", "Use this screen")} onClick={() => live.open(true)}>
            Use this screen
          </Button>
        </div>
        {output?.needsPlacement && !output.fullscreen && <p>{output.note}</p>}
        {output?.where === "window" && (
          <p>
            {output.fullscreen
              ? "Fullscreen"
              : tip("fullscreen", "Click the picture for fullscreen")}
          </p>
        )}
        {output?.where === "window" && !output.drivenByOutput && (
          <p>Keep the output window visible to prevent pauses.</p>
        )}

        {output && !navigator.wakeLock && (
          <p>Screen wake lock unavailable. Turn off automatic sleep on this device.</p>
        )}
      </div>
      {output && (
        <>
          <Disclosure label="Output settings">
            <Button
              disabled={!output.ready}
              data-tip={tip("remember", "Set safe look")}
              onClick={() => live.cue({ action: "remember" })}
            >
              Set safe look
            </Button>

            <NumberField
              label="Flashes per second"
              min={1}
              max={12}
              value={output.limit}
              set={(limit) => {
                output.limit = limit;
              }}
            />
            <p>
              Limits abrupt full-picture changes. Higher rates can put photosensitive viewers at
              risk.
            </p>
            {output.limited && <p>Holding a flash</p>}
          </Disclosure>
          <Disclosure label="Projection mapping">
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
          <span>{show.running ? tempo : "Clock stopped"}</span>
          <span>
            Bar {bar} · Beat {beat}
          </span>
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
        ? "Skipped to keep up · " +
          live.skipped.map((step) => step.name).join(", ") +
          ". Retrying automatically."
        : "",
      live.warning,
      live.cueError,
      output && live.sectionWarning,
      output && live.listNote,
      output &&
        live.listReport &&
        !live.listReport.startsWith("All section references") &&
        live.listReport,
      (pending || pads?.review) && "Review code before playing.",
    ],
    Sound: [clockNotice, audioError],
    Media: [pads?.warning, output && live.storageNote],
    Setup: [
      !output?.needsPlacement && output?.note,
      map?.warning,
      map?.scan && "Calibration patterns on output. Cancel in Setup.",
      map?.note && !map.note.startsWith("Map saved") && map.note,
      output?.limited && "Holding a flash",
      live.lightError,
      agentWarning,
      live.midiOn &&
        (midi === "blocked"
          ? "MIDI blocked. Allow MIDI in browser permissions or use buttons and keys."
          : midi === "ready" && !hasMidiInput() && "No MIDI input. Use buttons or keys."),
    ],
  };
  const content = {
    Play: (
      <>
        <PendingCode />
        {pads?.play ?? (
          <div className={s.guide}>
            <Heading>Preview a show</Heading>
            <p>
              Choose <strong>Start show</strong> to preview your picture here. When you’re ready,
              choose an output in Setup.
            </p>
            <dl>
              <dt>Media</dt>
              <dd>Assign looks and clips to pads or load a saved set.</dd>
              <dt>Play</dt>
              <dd>Trigger pads and mix between decks A and B.</dd>
              <dt>Sound</dt>
              <dd>Set the tempo or sync to audio.</dd>
              <dt>Setup</dt>
              <dd>Open an audience window or use this screen.</dd>
            </dl>
          </div>
        )}
        {queue}
      </>
    ),
    Sound: sound,
    Media: pads?.media ?? <p>Start a show to assign pads or load a set in private preview.</p>,
    Setup: setup,
  };
  for (const { name, message } of Object.values(inline)) issues[name].push(message);
  const warnings = liveTabs.flatMap((name) =>
    issues[name].filter(Boolean).map((text) => name + " · " + text),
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
                ? "Agent playing"
                : show.agent === "blocked"
                  ? "Agent blocked"
                  : output
                    ? "Manual"
                    : "Show stopped"}
            </span>
            {show.agent === "blocked" ? (
              <Button onClick={() => live.allow()}>Allow agents</Button>
            ) : (
              output && (
                <Button
                  variant="outline"
                  data-tip={tip("takeover", "Take over")}
                  onClick={() => live.safety("takeover")}
                >
                  Take over
                </Button>
              )
            )}
            {!output && (
              <Button
                variant="solid"
                data-tip={tip("start", "Start show")}
                onClick={() => live.enable()}
              >
                Start show
              </Button>
            )}
          </div>
        </div>
      </div>
      {output && (
        <div className={s.performance}>
          {(["blackout", "freeze", "safe"] as const).map((key) => {
            const label = key === "safe" ? "Safe look" : labelOf(key);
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
          label="Live"
          keepMounted
          value={tab}
          onChange={(v) => selectTab(liveTab(v))}
          tabs={liveTabs.map((name) => ({
            value: name,
            content: content[name],
            label: (
              <>
                {name}
                {issues[name].some(Boolean) && <strong aria-hidden="true"> !</strong>}
              </>
            ),
          }))}
        />
      </WarningContext.Provider>
    </div>
  );
}
