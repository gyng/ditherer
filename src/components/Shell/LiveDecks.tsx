import { useLiveWarning } from "./liveWarnings";
import { useLayoutEffect, useRef, useState } from "react";
import { Button, Disclosure, Field, Select, Slider, TextField } from "@src/ui";
import { CodeEditor } from "@src/ui/controls/CodeEditor";
import { FilterControls } from "@src/ui/controls";
import { describeMidiControl, getMidiStatus } from "utils/midi";
import { withKey } from "utils/shortcuts";
import { effects, type Deck, type Effect } from "@src/live/fader";
import { transitionExamples } from "@src/live/transitions";
import { atBeat, slots, padName } from "@src/live/looks";
import type { LiveSession } from "@src/live/session";
import s from "./LivePanel.module.css";

export function ShaderAlert({ media, message }: { media: boolean; message: string }) {
  useLiveWarning(media ? "Media" : "Play", message);
  return <p role="alert">{message}</p>;
}
const labels = {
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
  const label = section ? "Section transition" : pad ? "Pad transition" : "Show transition";
  return (
    <>
      <Field label={label}>
        <Select
          label={label}
          value={effect?.type ?? (pad ? "default" : "fade")}
          options={[
            ...(pad ? [{ value: "default", label: "Show default" }] : []),
            ...effects.map((type) => ({ value: type, label: labels[type] })),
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
          <Field label={"Angle " + (effect.angle ?? 0) + "°"}>
            <Slider
              label="Wipe angle"
              min={-360}
              max={360}
              step={1}
              value={effect.angle ?? 0}
              onChange={(angle) => change({ ...effect, angle })}
            />
          </Field>
          <Field label="Softness">
            <Slider
              label="Wipe softness"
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
function Monitor({ live, deck, visible }: { live: LiveSession; deck: Deck; visible: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const state = live.decks.state(),
    side = state[deck];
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
    <div className={s.previewDeck}>
      <canvas
        ref={ref}
        width={200}
        role="img"
        className={s.monitor}
        aria-label={"Deck " + deck + " preview"}
      />
      <strong>
        {deck} · {side.ready ? side.look : live.decks.picture(deck).width ? "Loading…" : "Empty"}{" "}
        {live.decks.ready(deck) && (state.onAir === deck || state.onAir === "mix") && (
          <span className={s.air}>On air</span>
        )}
      </strong>
      {side.ready && (
        <p>
          {side.media} · {side.ms} ms{" "}
          {side.interval === "held" ? "· held" : side.interval ? "· reduced rate" : ""}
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
export function LiveDecks({ live, visible }: { live: LiveSession; visible: boolean }) {
  const [pad, setPad] = useState("1");
  const [length, editLength] = useState<string | null>(null);
  const decks = live.decks;
  const state = decks.state();
  const ready = state.A.ready && state.B.ready;
  const auto = decks.auto();
  const bin = live.bin;
  return (
    <div className={s.section}>
      <div className={s.decks}>
        <Monitor live={live} deck="A" visible={visible} />
        <Monitor live={live} deck="B" visible={visible} />
      </div>
      <div className={s.padHead}>
        <Field label="Cue pad">
          <Select
            label="Cue pad"
            value={pad}
            options={slots.map((n) => {
              const p = live.pads[n - 1];
              return { value: String(n), label: n + " · " + (p ? padName(p) : "Empty") };
            })}
            onChange={setPad}
          />
        </Field>
        <Button
          data-tip={withKey("Cue to waiting deck", "live-cue-" + pad)}
          disabled={state.onAir === "mix" || !live.pads[Number(pad) - 1]}
          onClick={() => live.cueWaiting(Number(pad))}
        >
          {state.onAir === "mix" ? "Finish mix to cue privately" : "Cue to " + decks.waiting}
        </Button>
      </div>
      <div className={s.fader}>
        <strong>Crossfader · {Math.round(state.value * 100)}% B</strong>
        <Slider
          label="Crossfader"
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
            data-tip={withKey("Cut to " + d, "live-cut-" + d)}
            disabled={!state[d].ready}
            onClick={() => live.move(i)}
          >
            Cut to {d}
          </Button>
        ))}
        <Button
          disabled={!ready}
          data-tip={withKey("Auto mix", "live-mix")}
          onClick={() => live.autoMix()}
        >
          Auto to {decks.waiting}
        </Button>
      </div>
      <Disclosure
        label="Decks and transitions"
        summary={
          labels[live.show.effect?.type ?? "fade"] +
          " · " +
          auto.beats +
          (auto.beats === 1 ? " beat" : " beats")
        }
      >
        <p>
          Auto starts on the next beat and takes {auto.beats} {auto.beats === 1 ? "beat" : "beats"}.
          A pad can override the show transition.
        </p>
        <Field label="Transition beats">
          <TextField
            type="number"
            min={0}
            max={16}
            step={0.25}
            label="Transition beats"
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
          data-tip={withKey("Learn crossfader", "live-learn-fader")}
          onClick={() => live.learnFader()}
        >
          {live.learning === "fader" ? "Cancel crossfader learn" : "Learn crossfader on MIDI"}
        </Button>
        {live.faderControl && (
          <p>
            {describeMidiControl(live.faderControl)} ·{" "}
            {live.faderPicked ? "following" : "waiting for pickup"}
          </p>
        )}
        {getMidiStatus() === "unsupported" || getMidiStatus() === "blocked" ? (
          <p>MIDI unavailable. Use the slider or keys.</p>
        ) : (
          <p>
            Move the knob through the current position to pick up the fader. You can always use the
            slider.
          </p>
        )}
        {(["A", "B"] as const).map(
          (deck) =>
            decks.ready(deck) && (
              <Disclosure key={deck} label={"Deck " + deck + " settings"}>
                <Settings live={live} deck={deck} />
                <Button onClick={() => live.cue({ action: "editor", deck })}>
                  Use editor on {deck}
                </Button>
              </Disclosure>
            ),
        )}
      </Disclosure>
    </div>
  );
}
