import { t } from "@src/i18n";
import { filterIdOf, keptFilter } from "utils/filterIds";
import { useState, useRef, useLayoutEffect } from "react";
import { ACTION, TEXT, THRESHOLD_MAP_PREVIEW, knobLabels } from "@gyng/ditherer-filters";
import { Icon } from "@src/ui/Icon";
import { Button, Field, Popover, Switch } from "@src/ui";
import { rowLabel } from "@src/ui/controls/labels";
import { visibleOptionEntries } from "@src/ui/controls/helpers";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import type { ChainEntry } from "reducers/filters";
import { EntrySettings } from "./EntrySettings";
import { BranchControls } from "./BranchControls";
import { StepPreview } from "./StepPreview";
import { rememberScroll } from "./workspace";
import s from "./styles.module.css";

const PIN_KEY = "ditherer-pins";
type Pin = { id: string; filter: string; name: string };
function readPins(): Pin[] {
  try {
    const pins = JSON.parse(localStorage.getItem(PIN_KEY) ?? "[]");
    return Array.isArray(pins)
      ? pins
          .filter(
            (pin) =>
              typeof pin?.id === "string" &&
              typeof pin.filter === "string" &&
              typeof pin.name === "string",
          )
          .map((pin) => ({ ...pin, filter: keptFilter(pin.filter)?.id ?? pin.filter }))
      : [];
  } catch {
    return [];
  }
}
const settingsOf = ({ filter }: ChainEntry) =>
  visibleOptionEntries(filter.optionTypes ?? {}, filter.options ?? {}).filter(
    ([, option]) =>
      option.type !== TEXT && option.type !== ACTION && option.type !== THRESHOLD_MAP_PREVIEW,
  );

export function Inspector({
  entry,
  editor,
  onSelect,
}: {
  entry: ChainEntry;
  editor: ChainEditor;
  onSelect: (index: number) => void;
}) {
  const { id, displayName, branch, filter } = entry;
  const filterId = filterIdOf(displayName);
  const [pins, setPins] = useState(readPins);
  const save = (next: Pin[]) => {
    const recent = next.slice(-256);
    setPins(recent);
    try {
      localStorage.setItem(PIN_KEY, JSON.stringify(recent));
    } catch {
      /* Session only. */
    }
  };
  const first = pins
    .filter((pin) => pin.id === id && pin.filter === filterId)
    .map((pin) => pin.name);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => rememberScroll(body.current, "settings-" + filterId), [id, filterId]);
  const settings = settingsOf(entry);
  const shader = filter.options?.shader;
  const labels = typeof shader === "string" ? knobLabels(shader) : {};
  const { preview } = editor;
  return (
    <>
      <div className={s.pins}>
        {editor.chain.map((other, index) => {
          if (other.id === id) return null;
          const selected = pins.filter(
            (pin) => pin.id === other.id && pin.filter === filterIdOf(other.displayName),
          );
          if (!selected.length) return null;
          const names = settingsOf(other)
            .map(([key]) => key)
            .filter((key) => selected.some((pin) => pin.name === key));
          if (!names.length) return null;
          return (
            <div
              key={other.id}
              role="group"
              aria-label={t("Pinned settings for {displayName}", {
                displayName: other.displayName,
              })}
            >
              <div className={s.heading}>
                <Button
                  className={s.pinSource}
                  aria-label={t("Edit {displayName}", { displayName: other.displayName })}
                  data-tip={t("Go to filter")}
                  onClick={() => onSelect(index)}
                >
                  <Icon name="pin" />
                  <strong>
                    {index + 1} · {other.displayName}
                  </strong>
                </Button>
                <Button
                  aria-label={t("Unpin settings for {displayName}", {
                    displayName: other.displayName,
                  })}
                  onClick={() => save(pins.filter((pin) => !selected.includes(pin)))}
                >
                  {t("Unpin")}
                </Button>
              </div>
              <EntrySettings entry={other} editor={editor} pins={names} />
            </div>
          );
        })}
      </div>
      <div ref={body} className={s.inspector} role="group" aria-label={displayName + " settings"}>
        <EntrySettings
          preview={
            preview.pinned.has(id) ? (
              <StepPreview
                name={displayName}
                like={editor.inputCanvas}
                getCanvas={(size) => preview.getCanvas(id, size)}
              />
            ) : null
          }
          key={id + displayName}
          entry={entry}
          editor={editor}
          first={first}
          inspector={body}
          pinButton={
            settings.length ? (
              <Popover
                label={t("Pin settings")}
                trigger={
                  <Button
                    className={s.pinButton}
                    aria-label={t("Pin settings")}
                    data-tip={t("Keep settings visible while editing other filters")}
                    data-pinned={first.length > 0 || undefined}
                  >
                    <Icon name="pin" />
                    {t("Pin")}
                    {first.length ? <span>{first.length}</span> : null}
                  </Button>
                }
              >
                {settings.map(([name, option]) => {
                  const label = labels[name] || rowLabel(option.label || name);
                  const current = pins.find(
                    (pin) => pin.id === id && pin.filter === filterId && pin.name === name,
                  );
                  return (
                    <Field key={name} label={label}>
                      <Switch
                        label={t("Pin {label}", { label })}
                        checked={!!current}
                        onChange={(on) =>
                          save(
                            on
                              ? [...pins, { id, filter: filterId, name }]
                              : pins.filter((pin) => pin !== current),
                          )
                        }
                      />
                    </Field>
                  );
                })}
              </Popover>
            ) : null
          }
        />
        {branch ? (
          <BranchControls
            key={branch.id}
            remember="ditherer-join"
            branch={branch}
            onChange={(change) => editor.setBranch(id, change)}
          />
        ) : null}
      </div>
    </>
  );
}
