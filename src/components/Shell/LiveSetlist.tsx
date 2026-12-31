import { t, tMessage } from "@src/i18n";
import { useLiveWarning } from "./liveWarnings";
import { useState } from "react";
import { Button, Disclosure, Field, Select, TextField } from "@src/ui";
import { withKey } from "utils/shortcuts";
import { slots, padName, readPad, type Pad } from "@src/live/looks";
import { message } from "@src/live/program";
import type { Section } from "@src/live/setlist";
import type { LiveSession } from "@src/live/session";
import { EffectPicker } from "./LiveDecks";
import s from "./LivePanel.module.css";

function Editor({ live, content }: { live: LiveSession; content: () => Pad }) {
  const list = live.sections;
  const [draft, set] = useState<Section>({ name: "", cues: [] });
  const [editing, edit] = useState(-2);
  const [pad, select] = useState("1");
  const [error, report] = useState("");
  useLiveWarning("Play", error);
  const begin = (index: number) => {
    edit(index);
    set(list[index] ?? { name: "", cues: [] });
    report("");
  };
  const save = (next: Section[]) => {
    try {
      live.editSections(next);
      begin(-2);
    } catch (e) {
      report(message(e));
    }
  };
  const move = (i: number, to: number) => {
    const copy = list.slice();
    copy.splice(to, 0, ...copy.splice(i, 1));
    save(copy);
  };
  const field = (label: string, key: "transition" | "bars" | "bpm", min: number, max: number) => (
    <Field label={label}>
      <TextField
        label={label}
        type="number"
        value={draft[key] ?? ""}
        min={min}
        max={max}
        step={key === "bars" ? 1 : 0.1}
        onChange={(event) => {
          const next = { ...draft };
          if (event.currentTarget.value === "") delete next[key];
          else next[key] = event.currentTarget.valueAsNumber;
          set(next);
        }}
      />
    </Field>
  );
  return (
    <div className={s.section}>
      {list.map((item, i) => (
        <div key={i} className={s.section}>
          <strong>
            {i + 1}. {item.name} ·{" "}
            {item.bars ? item.bars + (item.bars === 1 ? " bar" : " bars") : "manual"}
            {item.bpm ? " · " + item.bpm + " BPM" : ""}
          </strong>
          <div className={s.buttons}>
            <Button
              onClick={() => begin(i)}
              aria-label={t("Edit section {value}", { value: i + 1 })}
            >
              {t("Edit")}
            </Button>
            <Button
              disabled={!i}
              onClick={() => move(i, i - 1)}
              aria-label={t("Move section {value} up", { value: i + 1 })}
            >
              {t("Up")}
            </Button>
            <Button
              disabled={i === list.length - 1}
              onClick={() => move(i, i + 1)}
              aria-label={t("Move section {value} down", { value: i + 1 })}
            >
              {t("Down")}
            </Button>
            <Button
              disabled={list.length >= 32}
              onClick={() =>
                save([
                  ...list.slice(0, i + 1),
                  { ...item, name: item.name.slice(0, 59) + " copy" },
                  ...list.slice(i + 1),
                ])
              }
              aria-label={t("Duplicate section {value}", { value: i + 1 })}
            >
              {t("Duplicate")}
            </Button>
            <Button
              onClick={() => save(list.filter((_, j) => j !== i))}
              aria-label={t("Remove section {value}", { value: i + 1 })}
            >
              {t("Remove")}
            </Button>
          </div>
        </div>
      ))}
      {editing === -2 ? (
        <div className={s.buttons}>
          {!list.length && <span>{t("Queue pads or looks by bar.")}</span>}
          <Button onClick={() => begin(-1)}>{t("Add section")}</Button>
        </div>
      ) : (
        <>
          <Field
            label={t("Section name")}
            hint={t(
              "Each cue starts on a new bar. Leave length blank to wait for Next. Blank tempo and transition fields keep the current settings.",
            )}
          >
            <TextField
              label={t("Section name")}
              maxLength={64}
              value={draft.name}
              onChange={(e) => set({ ...draft, name: e.currentTarget.value })}
            />
          </Field>
          <div className={s.decks}>
            {field(t("Section BPM"), "bpm", 20, 300)}
            {field(t("Length in bars"), "bars", 1, 1024)}
            {field(t("Fade beats"), "transition", 0, 16)}
          </div>
          <EffectPicker
            key={editing}
            pad
            section
            effect={draft.effect}
            change={(effect) => {
              const next = { ...draft };
              if (effect) next.effect = effect;
              else delete next.effect;
              set(next);
            }}
          />
          {draft.cues.map((c, i) => (
            <div className={s.reading} key={i}>
              <span>
                {t("Bar {number}", { number: i + 1 })} ·{" "}
                {c.action === "pad" ? t("Pad {pad}", { pad: c.pad }) : padName(c)}
              </span>
              <Button
                aria-label={t("Remove cue {value}", { value: i + 1 })}
                onClick={() => set({ ...draft, cues: draft.cues.filter((_, j) => i !== j) })}
              >
                {t("Remove")}
              </Button>
            </div>
          ))}
          <Field label={t("Section pad")}>
            <Select
              label={t("Section pad")}
              value={pad}
              onChange={select}
              options={slots.map((n) => ({ value: String(n), label: t("Pad {n}", { n }) }))}
            />
          </Field>
          <div className={s.buttons}>
            <Button
              disabled={draft.cues.length >= 16}
              onClick={() =>
                set({ ...draft, cues: [...draft.cues, { action: "pad", pad: Number(pad) }] })
              }
            >
              {t("Append pad")}
            </Button>
            <Button
              disabled={draft.cues.length >= 16}
              onClick={() => {
                try {
                  set({ ...draft, cues: [...draft.cues, readPad(content())] });
                  report("");
                } catch (e) {
                  report(message(e));
                }
              }}
            >
              {t("Append choice from Media")}
            </Button>
          </div>
          <p>{t("Saving edits stops pending sections.")}</p>
          <div className={s.buttons}>
            <Button
              disabled={!draft.name.trim() || !draft.cues.length}
              onClick={() =>
                save(
                  editing < 0
                    ? [...list, draft]
                    : list.map((old, i) => (i === editing ? draft : old)),
                )
              }
            >
              {editing < 0 ? t("Add section") : t("Save section")}
            </Button>
            <Button onClick={() => begin(-2)}>{t("Cancel edit")}</Button>
          </div>
        </>
      )}
      {error && <p role="status">{tMessage(error)}</p>}
    </div>
  );
}

export function SectionTransport({ live }: { live: LiveSession }) {
  if (!live.sections.length) return null;
  const { current, next, bar, section } = live.setlist;
  return (
    <>
      <div className={s.reading}>
        <strong>{current ?? t("Setlist ready")}</strong>
        <span>
          {t("Next · {next}", { next: next ?? t("End") })}
          {bar ? t(" · bar {bar}", { bar }) : ""}
        </span>
      </div>
      <div className={s.performance}>
        <Button
          data-tip={withKey(t("Previous section"), "live-section-previous")}
          disabled={section < 2}
          onClick={() => live.section("previous")}
        >
          {t("Previous section")}
        </Button>
        <Button
          data-tip={withKey(t("Next section"), "live-section-next")}
          disabled={section >= live.sections.length}
          onClick={() => live.section("next")}
        >
          {t("Next section")}
        </Button>
        <Button
          data-tip={withKey(t("Stop setlist"), "live-section-stop")}
          onClick={() => live.section("stop")}
        >
          {t("Stop setlist")}
        </Button>
      </div>
    </>
  );
}

export function LiveSetlist({ live, content }: { live: LiveSession; content: () => Pad }) {
  const jump = () => live.section(live.sectionTarget);
  return (
    <>
      {live.listReport && <p role="status">{live.listReport}</p>}
      <Disclosure label={t("Setlist")}>
        {!!live.sections.length && (
          <>
            <Field label={t("Jump destination")}>
              <Select
                label={t("Jump destination")}
                value={String(live.sectionTarget)}
                options={live.sections.map((item, i) => ({
                  value: String(i + 1),
                  label: i + 1 + " · " + item.name,
                  named: true,
                }))}
                onChange={(v) => live.selectSection(Number(v))}
              />
            </Field>
            <div className={s.buttons}>
              <Button data-tip={withKey(t("Jump to section"), "live-section-jump")} onClick={jump}>
                {t("Jump to section")}
              </Button>
              <Button
                data-tip={withKey(t("Check setlist"), "live-section-check")}
                onClick={() => live.inspectList()}
              >
                {t("Check setlist")}
              </Button>
            </div>
            <div className={s.pads}>
              {live.sections.map((entry, i) => (
                <Button
                  key={i}
                  variant="outline"
                  aria-label={t("Play section {value} {name}", { value: i + 1, name: entry.name })}
                  onClick={() => live.section(i + 1)}
                >
                  <strong>{i + 1}</strong>
                  <span>{entry.name}</span>
                </Button>
              ))}
            </div>
          </>
        )}

        <Editor key={live.listRevision} live={live} content={content} />
      </Disclosure>
      {live.temporaryList && (
        <div className={s.buttons}>
          <p>{t("This setlist is temporary. Keeping it replaces the setlist on this device.")}</p>
          <Button onClick={() => live.restoreList()}>{t("Restore my setlist")}</Button>
          <Button onClick={() => live.keepList()}>{t("Keep this setlist")}</Button>
        </div>
      )}
    </>
  );
}
