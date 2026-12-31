import { t } from "@src/i18n";
import { useState } from "react";
import { Button, Disclosure, Field, Select, TextField } from "@src/ui";
import { METRIC_KEYS } from "utils/audioVizBridge";
import { midiPorts } from "utils/midi";
import { states, validLights, type Lights } from "@src/live/lights";
import type { LiveSession } from "@src/live/session";
import s from "./LivePanel.module.css";

const ports = (devices: { id: string; name: string }[], selected: string) => [
  { value: "", label: t("Off") },
  ...devices.map(({ id, name }) => ({ value: id, label: name, named: true })),
  ...(selected && !devices.some((p) => p.id === selected)
    ? [{ value: selected, label: t("Disconnected") }]
    : []),
];
export function ClockInput({ live }: { live: LiveSession }) {
  const id = live.show.clockInput?.id ?? "";

  return (
    <Field label={t("MIDI clock input")} hint={t("Tap or type a tempo to leave MIDI sync.")}>
      <Select
        label={t("MIDI clock input")}
        value={id}
        options={ports(midiPorts().inputs, id)}
        onChange={(device) =>
          live.cue(
            device ? { action: "midiClock", device } : { action: "tempo", bpm: live.show.bpm },
          )
        }
      />
    </Field>
  );
}

export function LiveLights({ live }: { live: LiveSession }) {
  const [draft, setDraft] = useState<Lights>(live.lightConfig);
  const outputs = midiPorts().outputs;
  const selected = live.lightPort;
  const field = (key: Exclude<keyof Lights, "kind" | "ringSource">, label: string, max: number) => {
    const min = key === "channel" ? 1 : 0;
    return (
      <Field key={key} label={label}>
        <TextField
          label={label}
          type="number"
          min={min}
          max={max}
          value={draft[key] ?? ""}
          onChange={(e) =>
            setDraft({
              ...draft,
              [key]: e.currentTarget.value === "" ? null : e.currentTarget.valueAsNumber,
            })
          }
        />
      </Field>
    );
  };
  return (
    <Disclosure
      label={t("Controller lights")}
      summary={
        selected ? (outputs.find((p) => p.id === selected)?.name ?? t("Disconnected")) : t("Off")
      }
    >
      <div className={s.section}>
        <Field label={t("Light output")}>
          <Select
            label={t("Light output")}
            value={selected}
            options={ports(outputs, selected)}
            onChange={(id) => live.setLights(id)}
          />
        </Field>
        {!outputs.length && <p>{t("No MIDI output. Use the on-screen pads.")}</p>}
        {live.lightError && <p role="status">{live.lightError}</p>}
        <Field
          label={t("Messages")}
          hint={t(
            "Pads 1–8 send eight consecutive notes or CCs. Values depend on the controller. Leave the ring CC blank to disable it.",
          )}
        >
          <Select
            label={t("Messages")}
            value={draft.kind}
            options={[
              { value: "note", label: t("Note velocity") },
              { value: "cc", label: t("Control change") },
            ]}
            onChange={(kind) => setDraft({ ...draft, kind: kind === "cc" ? "cc" : "note" })}
          />
        </Field>
        <div className={s.decks}>
          {field("channel", t("Channel"), 16)}
          {field(
            "first",
            draft.kind === "cc" ? t("First CC") : t("First note"),
            draft.kind === "cc" ? 112 : 120,
          )}
          {states.map((key) => field(key, key[0].toUpperCase() + key.slice(1) + " value", 127))}
          {field("ring", t("Ring CC"), 119)}
        </div>
        {draft.ring !== null && (
          <Field label={t("Ring follows")}>
            <Select
              label={t("Ring follows")}
              value={draft.ringSource}
              options={[
                { value: "fader", label: t("Crossfader") },
                ...METRIC_KEYS.map((value) => ({ value, label: value })),
              ]}
              onChange={(value) =>
                setDraft({
                  ...draft,
                  ringSource: METRIC_KEYS.find((key) => key === value) ?? "fader",
                })
              }
            />
          </Field>
        )}
        {!validLights(draft) && (
          <p>{t("Use whole numbers in range and a separate CC for the ring.")}</p>
        )}
        <Button disabled={!validLights(draft)} onClick={() => live.setLights(selected, draft)}>
          {t("Apply lights")}
        </Button>
      </div>
    </Disclosure>
  );
}
