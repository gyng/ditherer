import { useState } from "react";
import { Button, Disclosure, Field, Select, TextField } from "@src/ui";
import { METRIC_KEYS } from "utils/audioVizBridge";
import { midiPorts } from "utils/midi";
import { states, validLights, type Lights } from "@src/live/lights";
import type { LiveSession } from "@src/live/session";
import s from "./LivePanel.module.css";

const ports = (devices: { id: string; name: string }[], selected: string) => [
  { value: "", label: "Off" },
  ...devices.map(({ id, name }) => ({ value: id, label: name })),
  ...(selected && !devices.some((p) => p.id === selected)
    ? [{ value: selected, label: "Disconnected" }]
    : []),
];
export function ClockInput({ live }: { live: LiveSession }) {
  const id = live.show.clockInput?.id ?? "";

  return (
    <>
      <Field label="MIDI clock input">
        <Select
          label="MIDI clock input"
          value={id}
          options={ports(midiPorts().inputs, id)}
          onChange={(device) =>
            live.cue(
              device ? { action: "midiClock", device } : { action: "tempo", bpm: live.show.bpm },
            )
          }
        />
      </Field>
      {id && <p>Tap or type BPM to leave MIDI sync.</p>}
    </>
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
      label="Controller lights"
      summary={selected ? (outputs.find((p) => p.id === selected)?.name ?? "Disconnected") : "Off"}
    >
      <div className={s.section}>
        <p>
          Send eight consecutive notes or CCs for pads 1–8. Values depend on the controller. Leave
          the ring CC blank to disable it.
        </p>
        <Field label="Light output">
          <Select
            label="Light output"
            value={selected}
            options={ports(outputs, selected)}
            onChange={(id) => live.setLights(id)}
          />
        </Field>
        {!outputs.length && <p>No MIDI output. Use the on-screen pads.</p>}
        {live.lightError && <p role="status">{live.lightError}</p>}
        <Field label="Messages">
          <Select
            label="Messages"
            value={draft.kind}
            options={[
              { value: "note", label: "Note velocity" },
              { value: "cc", label: "Control change" },
            ]}
            onChange={(kind) => setDraft({ ...draft, kind: kind === "cc" ? "cc" : "note" })}
          />
        </Field>
        <div className={s.decks}>
          {field("channel", "Channel", 16)}
          {field(
            "first",
            draft.kind === "cc" ? "First CC" : "First note",
            draft.kind === "cc" ? 112 : 120,
          )}
          {states.map((key) => field(key, key[0].toUpperCase() + key.slice(1) + " value", 127))}
          {field("ring", "Ring CC", 119)}
        </div>
        {draft.ring !== null && (
          <Field label="Ring follows">
            <Select
              label="Ring follows"
              value={draft.ringSource}
              options={[
                { value: "fader", label: "Crossfader" },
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
        {!validLights(draft) && <p>Use whole numbers in range and a separate CC for the ring.</p>}
        <Button disabled={!validLights(draft)} onClick={() => live.setLights(selected, draft)}>
          Apply lights
        </Button>
      </div>
    </Disclosure>
  );
}
