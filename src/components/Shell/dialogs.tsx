import { t } from "@src/i18n";
import { editorLook } from "@src/live/looks";
import { ShowMixer } from "./ShowMixer";
import { withKey } from "utils/shortcuts";
import { LivePanel } from "./LivePanel";
import { adaptiveChoice } from "components/App/useAdaptiveQuality";
import { useSyncExternalStore, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { SCALING_ALGORITHM_OPTIONS } from "@gyng/ditherer-filters";
import AudioVizControls from "components/AudioVizControls";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import { ChainPopover } from "components/ChainPopover";
import { assertProject } from "context/shareStateTypes";
import { useFilter } from "context/useFilter";
import { Button, Dialog, Field, Select, Switch, Tabs, TextField } from "@src/ui";
import { cx } from "@src/ui/cx";
import { getSignalSnapshot, subscribeAudioViz } from "utils/audioVizBridge";
import type { ShellApp, SwapTiming } from "./types";
import { SlideshowPreview, type SlideshowPreviewProps } from "./SlideshowPreview";
import s from "./dialogs.module.css";

const FORM = "shell-dialog-form";

const submit = (run: () => void) => (event: FormEvent) => {
  event.preventDefault();
  run();
};

/** After the filters, and not one that is taken. */
const suggestName = ({ chain, savedChains }: ChainEditor) => {
  const names = [...new Set(chain.map(({ displayName }) => displayName))];
  const base = names.slice(0, 2).join(" + ") + (names.length > 2 ? " + more" : "");
  const isTaken = (name: string) => savedChains.some((saved) => saved.name === name);
  let name = base;
  for (let count = 2; isTaken(name); count += 1) name = `${base} ${count}`;
  return name;
};

export const SaveLookDialog = ({
  editor,
  onClose,
  say,
}: {
  editor: ChainEditor;
  onClose: () => void;
  say: (notice: string) => void;
}) => {
  const [name, setName] = useState(() => editor.loadedSavedChain?.name ?? suggestName(editor));
  const [failed, setFailed] = useState(false);
  const trimmed = name.trim();
  const replaces = editor.savedChains.some((saved) => saved.name === trimmed);
  return (
    <Dialog
      title={t("Save as a look")}
      size="small"
      onClose={onClose}
      footer={
        <Button variant="solid" type="submit" form={FORM} disabled={!trimmed}>
          {replaces ? t("Replace") : t("Save")}
        </Button>
      }
    >
      <form
        id={FORM}
        onSubmit={submit(() => {
          if (!editor.saveChain(trimmed)) return setFailed(true);
          say(t("Saved “{trimmed}”. Find it in Looks, under Saved.", { trimmed }));
          onClose();
        })}
      >
        <TextField
          label={t("Name")}
          placeholder={t("Name")}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          autoFocus
        />
        {failed ? (
          <p className={s.error} role="alert">
            {t("Could not save. Browser storage is full or blocked.")}
          </p>
        ) : replaces ? (
          <p className={s.note}>{t("This replaces the saved look with the same name.")}</p>
        ) : null}
      </form>
    </Dialog>
  );
};

export const CycleDialog = ({ editor, onClose }: { editor: ChainEditor; onClose: () => void }) => {
  const [seconds, setSeconds] = useState(String(editor.suggestedCycleSeconds));
  const value = Number(seconds);
  const valid = Number.isFinite(value) && value > 0;
  const finish = (next: number | null) => {
    if (editor.setCycleSeconds(next)) onClose();
  };
  return (
    <Dialog
      title={t("Cycle random chains")}
      size="small"
      onClose={onClose}
      footer={
        <>
          {editor.cycleSeconds ? <Button onClick={() => finish(null)}>{t("Stop")}</Button> : null}
          <Button variant="outline" type="submit" form={FORM} disabled={!valid}>
            {editor.cycleSeconds ? t("Update") : t("Start##to begin")}
          </Button>
        </>
      }
    >
      <form id={FORM} onSubmit={submit(() => finish(value))}>
        <Field label={t("Seconds between chains")}>
          <NumberField
            label={t("Seconds between chains")}
            value={seconds}
            onChange={setSeconds}
            autoFocus
          />
        </Field>
        <p className={s.note}>{t("Each swap replaces the current chain. Undo brings it back.")}</p>
      </form>
    </Dialog>
  );
};

export const ImportDialog = ({ onClose }: { onClose: () => void }) => {
  const { actions } = useFilter();
  const [json, setJson] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      title={t("Import project")}
      onClose={onClose}
      footer={
        <Button variant="outline" type="submit" form={FORM} disabled={!json.trim()}>
          {t("Import")}
        </Button>
      }
    >
      <form
        id={FORM}
        onSubmit={submit(() => {
          try {
            assertProject(json);
            actions.importState(json);
            onClose();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Unknown error");
          }
        })}
      >
        <textarea
          className={s.json}
          aria-label={t("Project JSON")}
          placeholder={t("Paste project JSON")}
          value={json}
          onChange={(event) => setJson(event.target.value)}
          spellCheck={false}
          autoFocus
        />
        {error ? (
          <p className={s.error} role="alert">
            {t("Could not import this. {error}", { error })}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
};

/** Shows text to copy: project JSON, or a link the clipboard refused. */
export const CopyDialog = ({
  title,
  text,
  onClose,
}: {
  title: string;
  text: string;
  onClose: () => void;
}) => {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      initialFocusRef={fieldRef}
      footer={
        <Button
          variant="outline"
          onClick={() => {
            fieldRef.current?.select();
            Promise.resolve(
              navigator.clipboard?.writeText(text) ?? Promise.reject(new Error()),
            ).then(
              () => setResult("copied"),
              () => setResult("failed"),
            );
          }}
        >
          {result === "copied" ? t("Copied") : t("Copy")}
        </Button>
      }
    >
      <textarea ref={fieldRef} className={s.json} aria-label={title} value={text} readOnly />
      {result === "failed" ? (
        <p className={s.error} role="alert">
          {t("The browser blocked copying. The text is selected, so copy it from there.")}
        </p>
      ) : null}
    </Dialog>
  );
};

export const AgentsDialog = ({
  status,
  onClose,
}: {
  status: ShellApp["webMCPStatus"];
  onClose: () => void;
}) => (
  <Dialog title={t("WebMCP")} size="small" onClose={onClose}>
    <p>
      {status.phase === "unsupported"
        ? t(
            "WebMCP is unavailable. This browser does not support it or the feature is disabled. In Chrome, open chrome://flags/#enable-webmcp-testing. If available, enable WebMCP testing, relaunch Chrome and reopen this page.",
          )
        : status.phase === "off"
          ? t("WebMCP is off. Turn it on in Settings or Live to let browser agents use Ditherer.")
          : status.phase === "ready"
            ? t(
                "Browser agents can draw, find looks, edit the chain, load files and export. {registered} tools are ready.",
                { registered: status.registered },
              )
            : status.phase === "registering"
              ? t("Starting…")
              : t("{registered} of {total} tools are ready. {error}", {
                  registered: status.registered,
                  total: status.total,
                  error: status.error ?? "",
                })}
    </p>
    <p>
      {t(
        "Ready means the tools are available. Ditherer can only tell that an agent has used them once it makes a call.",
      )}
    </p>
    <p>
      {t(
        "Switching WebMCP off removes all tools and cancels pending agent cues. Take over in Live blocks agent control of the show only.",
      )}
    </p>
  </Dialog>
);

const NumberField = ({
  label,
  value,
  onChange,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) => (
  <TextField
    label={label}
    className={s.number ?? ""}
    inputMode="decimal"
    value={value}
    aria-invalid={!(Number(value) > 0)}
    onChange={(event) => onChange(event.target.value)}
    autoFocus={autoFocus ?? false}
  />
);

const useDetectedBpm = (channel: "chain" | "screensaver") => {
  const [bpm, setBpm] = useState(() => getSignalSnapshot(channel).detectedBpm);
  useEffect(
    () =>
      subscribeAudioViz((changed) => {
        if (changed === channel) setBpm(getSignalSnapshot(channel).detectedBpm);
      }),
    [channel],
  );
  return bpm;
};

const BeatNote = ({ channel, beats }: { channel: "chain" | "screensaver"; beats: string }) => {
  const bpm = useDetectedBpm(channel);
  return (
    <p className={s.note}>
      {bpm && Number(beats) > 0
        ? t("About {beats} s at {bpm} BPM.", {
            beats: ((60 / bpm) * Number(beats)).toFixed(1),
            bpm: Math.round(bpm),
          })
        : t("Waiting for a beat from the audio input.")}
    </p>
  );
};

/** A length of time, counted in seconds or in beats of the audio. */
const IntervalField = ({
  label,
  seconds,
  setSeconds,
  swap,
}: {
  label: string;
  seconds: string;
  setSeconds: (value: string) => void;
  swap: SwapTiming;
}) => (
  <>
    <Field label={label}>
      <NumberField
        label={label}
        value={swap.synced ? swap.beats : seconds}
        onChange={swap.synced ? swap.setBeats : setSeconds}
      />
      <Select
        label={t("{label}, unit", { label })}
        value={swap.synced ? "beats" : "seconds"}
        onChange={(unit) => swap.setSynced(unit === "beats")}
        options={[
          { value: "seconds", label: "seconds" },
          { value: "beats", label: "beats" },
        ]}
      />
    </Field>
    {swap.synced ? <BeatNote channel="screensaver" beats={swap.beats} /> : null}
  </>
);

export const MixerDialog = ({
  live,
  audio,
  editor,
}: {
  live: ShellApp["live"];
  audio: ShellApp["audio"];
  editor: ChainEditor;
}) => {
  const where = useSyncExternalStore(live.subscribe, () => live.output?.where);
  const showLook = useSyncExternalStore(live.subscribe, live.mixerLook);
  const { state } = useFilter();
  if (where === "here") return null;
  const look = where ? (showLook ?? editorLook(state.chain)) : null;
  const filter = audio.editing === "chain" ? null : audio.editing;
  const step = look?.steps.find((s) => s.id === filter?.id);
  const name = look ? step?.name : filter?.name;
  const clear = () => {
    if (!look) return audio.clear();
    if (live.active())
      live.cue({
        action: "mix",
        entry: step?.id ?? null,
        changes: { connections: [], normalizedMetrics: [] },
      });
    audio.close();
  };
  const title = name ? t("Mixer, {name}", { name }) : t("Mixer");
  return (
    <Dialog
      title={title}
      size="medium"
      docked
      onClose={audio.close}
      footer={
        <>
          {!filter && !look ? (
            <div className={s.footerStart}>
              <ChainPopover editor={editor} />
            </div>
          ) : null}
          <Button onClick={clear}>{t("Clear mix")}</Button>
        </>
      }
    >
      <div data-mixer-panel="">
        {look && (
          <p className={s.note}>
            {t("Changes to {name} apply to this show only.", { name: look.name })}
          </p>
        )}
        <AudioVizControls session={live} channel="chain">
          {!filter && !look ? (
            <>
              <Field label={t("Swap chains on the beat")}>
                <Switch
                  label={t("Swap chains on the beat")}
                  checked={audio.swap.synced}
                  onChange={audio.swap.setSynced}
                />
              </Field>
              {audio.swap.synced ? (
                <>
                  <Field label={t("Beats per swap")}>
                    <NumberField
                      label={t("Beats per swap")}
                      value={audio.swap.beats}
                      onChange={audio.swap.setBeats}
                    />
                  </Field>
                  <BeatNote channel="chain" beats={audio.swap.beats} />
                </>
              ) : null}
            </>
          ) : null}
        </AudioVizControls>
        {look ? <ShowMixer live={live} look={look} step={step} /> : audio.panel}
      </div>
    </Dialog>
  );
};

export const LiveDialog = ({
  agents,
  agentWarning,
  live,
  audio,
}: {
  agents: ReactNode;
  agentWarning: string;
  live: ShellApp["live"];
  audio: ShellApp["audio"];
}) => {
  const where = useSyncExternalStore(live.subscribe, () => live.output?.where);
  if (where === "here") return null;
  return (
    <Dialog
      title={t("Live")}
      size="medium"
      docked
      onClose={audio.close}
      footer={
        where && (
          <Button data-tip={withKey(t("End show"), "live-end")} onClick={live.end}>
            {t("End show")}
          </Button>
        )
      }
    >
      <LivePanel
        tab={audio.tab}
        selectTab={audio.selectTab}
        agentWarning={agentWarning}
        agents={agents}
        live={live}
        source={
          <>
            <AudioVizControls session={live} channel="chain" />
            <Button variant="outline" onClick={() => audio.openChain(false)}>
              {t("Open Mixer")}
            </Button>
          </>
        }
      />
    </Dialog>
  );
};

export const SlideshowDialog = ({
  live,
  slideshow,
  source,
  video,
  adaptive,
}: {
  live: ShellApp["live"];
  slideshow: ShellApp["slideshow"];
  adaptive: ShellApp["adaptive"];
  source: SlideshowPreviewProps["source"];
  video: HTMLVideoElement | null;
}) => {
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("settings");
  const quality = adaptiveChoice(adaptive);

  const start = () => {
    const problem = slideshow.start();
    setError(problem);
    // Every value that can be wrong is on the first tab.
    if (problem) setTab("settings");
  };

  const settings = (
    <>
      <IntervalField
        label={t("New look every")}
        seconds={slideshow.seconds}
        setSeconds={slideshow.setSeconds}
        swap={slideshow.swap}
      />
      <Field label={t("Show")}>
        <Select
          label={t("Show")}
          value={slideshow.randomVideo ? "videos" : "file"}
          onChange={(value) => slideshow.setRandomVideo(value === "videos")}
          options={[
            { value: "file", label: t("Current file") },
            { value: "videos", label: t("Random videos") },
          ]}
        />
      </Field>
      <Field
        label={t("Adaptive quality")}
        hint={t("Works at a smaller size when a look cannot reach this frame rate.")}
      >
        <Select
          label={t("Adaptive quality")}
          value={quality.selected}
          onChange={quality.pick}
          options={quality.options}
        />
      </Field>
      {slideshow.randomVideo ? (
        <>
          <IntervalField
            label={t("New video every")}
            seconds={slideshow.videoSeconds}
            setSeconds={slideshow.setVideoSeconds}
            swap={slideshow.videoSwap}
          />
          <Field
            label={t("Video width")}
            hint={t("In pixels. Smaller keeps the slideshow smooth.")}
          >
            <NumberField
              label={t("Video width")}
              value={slideshow.videoWidth}
              onChange={slideshow.setVideoWidth}
            />
          </Field>
          <Field label={t("Scaling")}>
            <Select
              label={t("Scaling")}
              value={slideshow.videoScaling}
              onChange={slideshow.setVideoScaling}
              options={SCALING_ALGORITHM_OPTIONS.options.map((option) => ({
                value: String(option.value),
                label: option.name ?? String(option.value),
              }))}
            />
          </Field>
        </>
      ) : null}
    </>
  );

  return (
    <Dialog
      title={t("Slideshow")}
      size="large"
      onClose={slideshow.close}
      footer={
        <>
          {error ? (
            <span className={cx(s.error, s.footerStart)} role="alert">
              {error}
            </span>
          ) : (
            <span className={cx(s.note, s.footerStart)}>{t("Leave fullscreen to stop")}</span>
          )}
          <Button variant="solid" onClick={start}>
            {t("Start##to begin")}
          </Button>
        </>
      }
    >
      <div className={s.slideshow}>
        <SlideshowPreview
          source={source}
          video={video}
          looks={{ seconds: slideshow.seconds, swap: slideshow.swap }}
          videos={
            slideshow.randomVideo
              ? {
                  seconds: slideshow.videoSeconds,
                  swap: slideshow.videoSwap,
                  width: slideshow.videoWidth,
                  scaling: slideshow.videoScaling,
                }
              : null
          }
          mix={slideshow.mix}
        />
        <Tabs
          label={t("Slideshow")}
          value={tab}
          onChange={(next) => {
            setTab(next);
            if (next === "sound") slideshow.listen();
          }}
          tabs={[
            { value: "settings", label: t("Settings"), content: settings },
            {
              value: "sound",
              label: t("Live"),
              content: (
                <>
                  <LivePanel
                    live={live}
                    slideshow
                    source={<AudioVizControls session={live} channel="screensaver" />}
                    mappings={
                      <>
                        {slideshow.mix ? (
                          <p className={s.note}>
                            {t("Each new look gets its own mix. Below is the one for your chain.")}
                          </p>
                        ) : null}
                        {slideshow.panel}
                      </>
                    }
                  />
                </>
              ),
            },
          ]}
        />
      </div>
    </Dialog>
  );
};
