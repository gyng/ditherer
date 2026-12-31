import { plural, t, tMessage } from "@src/i18n";
import { useLiveWarning } from "./liveWarnings";
import { useLayoutEffect, useRef, useState } from "react";
import { Button, Disclosure, Field, Select, Slider, TextField } from "@src/ui";
import { CodeEditor } from "@src/ui/controls/CodeEditor";
import { FilterControls } from "@src/ui/controls";
import { describeMidiControl, getMidiStatus } from "utils/midi";
import { withKey } from "utils/shortcuts";
import { effects, type Deck, type Effect } from "@src/live/fader";
import { transitionExamples } from "@src/live/transitions";
import { atBeat, slots } from "@src/live/looks";
import type { LiveSession } from "@src/live/session";
import s from "./LivePanel.module.css";

export function ShaderAlert({ media, message }: { media: boolean; message: string }) {
  useLiveWarning(media ? "Media" : "Play", message);
  return <p role="alert">{tMessage(message)}</p>;
}
export const effectLabels = {
  fade: "Fade",
  wipe: "Wipe",
  bayer: "Bayer dissolve",
  luma: "Luma",
  slide: "Slide",
  glitch: "Glitch blocks",
  custom: "Custom transition",
};
export function EffectPicker({
  effect,
  change,
  pad = false,
  section = false,
}: {
  effect: Effect | undefined;
  change: (effect: Effect | undefined) => void;
  pad?: boolean;
  section?: boolean;
}) {
  const label = section
    ? t("Section transition")
    : pad
      ? t("Pad transition")
      : t("Show transition");
  return (
    <>
      <Field label={label}>
        <Select
          label={label}
          value={effect?.type ?? (pad ? "default" : "fade")}
          options={[
            ...(pad ? [{ value: "default", label: t("Show default") }] : []),
            ...effects.map((type) => ({ value: type, label: effectLabels[type] })),
          ]}
          onChange={(v) => {
            const type = effects.find((e) => e === v);
            change(
              type
                ? { type, ...(type === "custom" && { shader: transitionExamples.Iris }) }
                : undefined,
            );
          }}
        />
      </Field>
      {effect?.type === "wipe" && (
        <>
          <Field label={t("Angle {angle}°", { angle: effect.angle ?? 0 })}>
            <Slider
              label={t("Wipe angle")}
              min={-360}
              max={360}
              step={1}
              value={effect.angle ?? 0}
              onChange={(angle) => change({ ...effect, angle })}
            />
          </Field>
          <Field label={t("Softness")}>
            <Slider
              label={t("Wipe softness")}
              min={0}
              max={1}
              step={0.01}
              value={effect.softness ?? 0.08}
              onChange={(softness) => change({ ...effect, softness })}
            />
          </Field>
        </>
      )}
      {effect?.type === "custom" && (
        <CodeEditor
          transition
          renderError={(message) => <ShaderAlert media={pad && !section} message={message} />}
          code={{ kind: "Custom shader", text: effect.shader! }}
          origin="Live transition"
          apply={(shader) => change({ ...effect, shader })}
        />
      )}
    </>
  );
}
export const outputLabel = (live: LiveSession) =>
  live.output?.where === "window" ? t("On air") : t("Preview");

// Match the order in Output when more than one safety control is active.
export function outputOverride({ show, output }: LiveSession) {
  if (show.blackout) return t("Blackout");
  if (show.freeze) return t("Frozen");
  if (show.safe) return t("Safe look");
  if (output?.mapping?.active && output.mapping.pattern) return t("Calibration");
  return null;
}

function Monitor({
  live,
  deck,
  visible,
  mediaName,
}: {
  live: LiveSession;
  deck: Deck;
  visible: boolean;
  mediaName: (id: string) => string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const state = live.decks.state();
  const side = state[deck];
  const contributing =
    !outputOverride(live) &&
    live.decks.ready(deck) &&
    (state.onAir === deck || state.onAir === "mix" || live.output?.projects(deck));
  useLayoutEffect(() => {
    if (!visible) return;
    const image = live.decks.picture(deck),
      canvas = ref.current;
    if (!canvas || !image.width) return;
    const scale = 200 / Math.max(image.width, image.height);
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  });
  return (
    <div
      className={s.previewDeck}
      data-on-air={(contributing && live.output?.where === "window") || undefined}
    >
      <canvas
        ref={ref}
        width={200}
        role="img"
        className={s.monitor}
        aria-label={t("Deck {deck} preview", { deck })}
      />
      <strong>
        {deck} ·{" "}
        {side.ready ? side.look : live.decks.picture(deck).width ? t("Loading…") : t("Empty")}{" "}
        {contributing && <span className={s.air}>{outputLabel(live)}</span>}
      </strong>
      {side.ready && (
        <p>
          {side.media && mediaName(side.media)} · {side.ms} ms{" "}
          {side.interval === "held" ? t("· held") : side.interval ? t("· reduced rate") : ""}
        </p>
      )}
    </div>
  );
}
function Settings({ live, deck }: { live: LiveSession; deck: Deck }) {
  const look = live.decks.get(deck).look;
  return (
    <>
      {atBeat(look, live.show.beats).map(({ filter, name, id }, index) => {
        const options = Object.fromEntries(
          Object.entries(filter.optionTypes ?? {}).filter(([, v]) =>
            ["RANGE", "BOOL", "COLOR", "ENUM"].includes(v.type),
          ),
        );
        if (!Object.keys(options).length) return null;
        return (
          <Disclosure key={id + name} label={name}>
            <FilterControls
              optionTypes={options}
              options={filter.options ?? {}}
              onSetFilterOption={(option, target) =>
                live.cue({ action: "parameter", deck, index, option, target, transition: 0 })
              }
            />
          </Disclosure>
        );
      })}
    </>
  );
}
// Keep the chosen slot even if it is cleared. An empty set unmounts the
// selector, so the next set starts on its first assigned pad.
function CuePad({
  live,
  first,
  padLabel,
}: {
  live: LiveSession;
  first: number;
  padLabel: (slot: number) => string;
}) {
  const [pad, setPad] = useState(String(first));
  const { waiting, cueBlock } = live.decks;
  const blocked =
    cueBlock &&
    {
      mixing: t("Finish mix first"),
      queued: t("Mix queued"),
      projected: t("Deck {waiting} projected", { waiting }),
    }[cueBlock];
  return (
    <div className={s.padHead}>
      <Field
        label={t("Cue pad")}
        hint={t(
          "Prepare this pad on the waiting deck now. Cut to switch immediately, use the fader to blend, or choose Auto for the next beat. A deck sent to a projector surface cannot be cued privately.",
        )}
      >
        <Select
          label={t("Cue pad")}
          value={pad}
          options={slots.map((n) => ({
            value: String(n),
            label: n + " · " + padLabel(n),
            named: true,
            disabled: !live.pads[n - 1],
          }))}
          onChange={setPad}
        />
      </Field>
      <Button
        data-tip={blocked ?? withKey(t("Cue to waiting deck"), "live-cue-" + pad)}
        disabled={!!blocked || !live.pads[Number(pad) - 1]}
        onClick={() => live.cueWaiting(Number(pad))}
      >
        {blocked ?? t("Cue to {waiting}", { waiting })}
      </Button>
    </div>
  );
}

export function LiveDecks({
  live,
  visible,
  openMedia,
  mediaName,
  padLabel,
}: {
  live: LiveSession;
  visible: boolean;
  openMedia: () => void;
  mediaName: (id: string) => string;
  padLabel: (slot: number) => string;
}) {
  const first = slots.find((n) => live.pads[n - 1]);
  const [length, editLength] = useState<string | null>(null);
  const decks = live.decks;
  const state = decks.state();
  const ready = state.A.ready && state.B.ready;
  const auto = decks.auto();
  const pending = decks.queuedMix;
  const motion = state.move;
  const destination = motion && (motion.to === 0 ? "A" : motion.to === 1 ? "B" : null);
  const bin = live.bin;
  return (
    <div className={s.section}>
      <div className={s.decks}>
        <Monitor live={live} deck="A" visible={visible} mediaName={mediaName} />
        <Monitor live={live} deck="B" visible={visible} mediaName={mediaName} />
      </div>
      {first ? (
        <CuePad live={live} first={first} padLabel={padLabel} />
      ) : (
        <div className={s.padHead}>
          <p>{t("No pads assigned")}</p>
          <Button onClick={openMedia}>{t("Assign pads")}</Button>
        </div>
      )}
      <div className={s.fader}>
        <strong>{t("Crossfader · {value}% B", { value: Math.round(state.value * 100) })}</strong>
        <Slider
          label={t("Crossfader")}
          value={state.value}
          min={0}
          max={1}
          step={0.01}
          disabled={!ready}
          onChange={(v) => live.move(v)}
        />
      </div>
      <div className={s.performance}>
        {(["A", "B"] as const).map((d, i) => (
          <Button
            key={d}
            data-tip={withKey(t("Cut to {d}", { d }), "live-cut-" + d)}
            disabled={!state[d].ready}
            onClick={() => live.move(i)}
          >
            {t("Cut to {d}", { d })}
          </Button>
        ))}
        {pending?.driver === "person" ? (
          <Button variant="outline" onClick={() => live.cancel(pending.id, "person")}>
            {t("Cancel auto")}
          </Button>
        ) : (
          <Button
            disabled={!ready || !!motion || !!pending}
            data-tip={withKey(t("Mix on the next beat"), "live-mix")}
            onClick={() => live.autoMix()}
          >
            {motion
              ? destination
                ? t("Mixing to {destination}", { destination })
                : t("Mixing##going on now")
              : pending
                ? t("Mix queued")
                : t("Auto to {waiting}", { waiting: decks.waiting })}
          </Button>
        )}
      </div>
      <Disclosure
        label={t("Decks and transitions")}
        summary={
          t(effectLabels[live.show.effect?.type ?? "fade"]) +
          " · " +
          plural(auto.beats, "{count} beat", "{count} beats")
        }
      >
        <Field
          label={t("Transition beats")}
          hint={t(
            "Auto starts on the next beat. Each pad can override the show’s transition and duration.",
          )}
        >
          <TextField
            type="number"
            min={0}
            max={16}
            step={0.25}
            label={t("Transition beats")}
            value={length ?? String(live.show.transition)}
            onBlur={() => editLength(null)}
            onChange={(e) => {
              editLength(e.currentTarget.value);
              if (e.currentTarget.validity.valid && e.currentTarget.value)
                live.cue({ action: "transition", beats: e.currentTarget.valueAsNumber });
            }}
          />
        </Field>
        <EffectPicker
          effect={live.show.effect}
          change={(effect) => {
            if (live.output && live.bin === bin && effect)
              live.cue({ action: "transition", beats: live.show.transition, effect });
          }}
        />
        <Button
          disabled={getMidiStatus() === "unsupported"}
          data-tip={withKey(t("Learn crossfader"), "live-learn-fader")}
          onClick={() => live.learnFader()}
        >
          {live.learning === "fader" ? t("Cancel crossfader learn") : t("Learn crossfader on MIDI")}
        </Button>
        {live.faderControl && (
          <p>
            {describeMidiControl(live.faderControl)} ·{" "}
            {live.faderPicked ? t("following") : t("waiting for pickup")}
          </p>
        )}
        {getMidiStatus() === "unsupported" || getMidiStatus() === "blocked" ? (
          <p>{t("MIDI unavailable. Use the slider or keys.")}</p>
        ) : live.learning === "fader" || (live.faderControl && !live.faderPicked) ? (
          <p>{t("Move the knob through the current fader position to take control.")}</p>
        ) : null}
        {(["A", "B"] as const).map(
          (deck) =>
            decks.ready(deck) && (
              <Disclosure key={deck} label={t("Deck {deck} settings", { deck })}>
                <Settings live={live} deck={deck} />
                <Button onClick={() => live.cue({ action: "editor", deck })}>
                  {t("Use editor on {deck}", { deck })}
                </Button>
              </Disclosure>
            ),
        )}
      </Disclosure>
    </div>
  );
}
