import { t } from "@src/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Dialog, Disclosure, Field, Select, Switch, TextField } from "@src/ui";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { humanizeControlName } from "@src/ui/controls/labels";
import { seeded } from "utils/brushes";
import { withoutOff, createPalette, PALETTE, THEMES, RANGE } from "@gyng/ditherer-filters";
import type { ChainEntry } from "reducers/filters";
import { useFilter } from "context/useFilter";
import { previewColors, type PreviewColors } from "utils/previewColors";
import { renderPreview } from "utils/renderPreview";
import { compareValues, vary } from "utils/variations";
import { changeLibrary } from "utils/drawings";
import { readItem } from "utils/projectLibrary";
import s from "./Creative.module.css";

type Take = { colors: PreviewColors; chain: ChainEntry[]; json: string };
const saved = new Map<string, Take>();
const modes = [
  { value: "vary", label: "Variations" },
  { value: "compare", label: "Compare a setting" },
  { value: "ab", label: "A/B snapshots" },
];
function copy(input: HTMLCanvasElement | OffscreenCanvas, limit: number) {
  const scale = Math.min(1, limit / Math.max(input.width, input.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(input.width * scale));
  canvas.height = Math.max(1, Math.round(input.height * scale));
  canvas.getContext("2d")!.drawImage(input, 0, 0, canvas.width, canvas.height);
  return canvas;
}
function Preview({
  input,
  chain,
  colors,
}: {
  colors: PreviewColors;
  input: HTMLCanvasElement;
  chain: ChainEntry[];
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setError(false);
    const ctx = ref.current!.getContext("2d")!;
    ctx.clearRect(0, 0, input.width, input.height);
    const run = async () => {
      const result = await renderPreview(
        {
          input: copy(input, Infinity),
          colors,
          steps: withoutOff(chain, (e) => e.enabled).map(
            ({ displayName, filter, mix, branch }) => ({
              name: displayName,
              filter,
              options: filter.options ?? {},
              mix: mix ?? null,
              branch,
            }),
          ),
          history: new Map(),
          frameIndex: 0,
          isAnimating: false,
          hasVideoInput: false,
        },
        abort.signal,
      );
      if (!abort.signal.aborted) ctx.drawImage(result, 0, 0, input.width, input.height);
    };
    const ticket = window.requestAnimationFrame(
      () =>
        void run().catch(() => {
          if (!abort.signal.aborted) setError(true);
        }),
    );
    return () => {
      window.cancelAnimationFrame(ticket);
      abort.abort();
    };
  }, [chain, input, colors]);
  return (
    <>
      {error && <span>{t("Preview unavailable")}</span>}
      <canvas ref={ref} width={input.width} height={input.height} />
    </>
  );
}

export default function ExploreDialog({
  onClose,
  projectKey,
}: {
  onClose: () => void;
  projectKey: string | null;
}) {
  const { state, actions } = useFilter();
  const [original] = useState(() => state);
  const [colors] = useState(() => previewColors(original));
  const area = original.chain[original.activeIndex]?.area;
  const [input] = useState(() => copy(original.inputCanvas!, Infinity));
  const [small] = useState(() => copy(input, 240));
  const [mode, setMode] = useState("vary");
  const [seed, next] = useState(1);
  const [strength, adjust] = useState(8);
  const [palette, varyPalette] = useState(false);
  const [ranges, varyRanges] = useState(true);
  const [mix, varyMix] = useState(true);
  const [locked, lock] = useState(new Set<string>());
  const [selected, select] = useState(0);
  const [zoom, enlarge] = useState(false);
  const [name, rename] = useState("");
  const [message, report] = useState("");
  const [base, change] = useState(() => original.chain.filter((e) => e.area === area));
  const [slots, store] = useState(() => new Map(saved));
  const take = (chain: ChainEntry[]): Take => ({
    chain,
    colors,
    json: actions.exportState({ ...original, chain }, { area }),
  });
  const knobs = useMemo(
    () =>
      base.flatMap((e, index) =>
        e.enabled && e.filter.name !== "None"
          ? [
              ...Object.entries(e.filter.optionTypes ?? {}).flatMap(([key, spec]) => {
                const value = e.filter.options?.[key];
                if (
                  spec.type !== RANGE ||
                  !("range" in spec) ||
                  typeof value !== "number" ||
                  key.startsWith("_") ||
                  spec.visibleWhen?.(e.filter.options ?? {}) === false
                )
                  return [];
                return [
                  {
                    key: index + ":" + key,
                    option: key,
                    index,
                    label:
                      index +
                      1 +
                      " · " +
                      e.displayName +
                      " / " +
                      (spec.label ?? humanizeControlName(key)),
                    range: spec.range,
                    step: spec.step ?? 0,
                    value,
                  },
                ];
              }),
              {
                key: index + ":$mix",
                option: "$mix",
                index,
                label: index + 1 + " · " + e.displayName + " / Strength",
                range: [0, 100],
                step: 1,
                value: Math.round(100 * (e.mix?.strength ?? 1)),
              },
            ]
          : [],
      ),
    [base],
  );
  const [param, pick] = useState("");
  const knob = knobs.find((k) => k.key === param) ?? knobs[0];
  const cards = useMemo(() => {
    if (mode === "ab")
      return ["A", "B"].flatMap((label) => {
        const slot = slots.get(label);
        return slot ? [{ label, ...slot }] : [];
      });
    if (!knob) return [];
    const themes = Object.keys(THEMES)
      .filter((k) => THEMES[k].length && THEMES[k].length <= 256 && !k.startsWith("_"))
      .sort();
    const random = seeded(seed);
    const build = (values: Record<string, number>, label: string) => {
      const chain: ChainEntry[] = base.map((e, i) => {
        const options = { ...e.filter.options };
        let blend = e.mix;
        for (const k of knobs) {
          if (k.index !== i || !(k.key in values)) continue;
          if (k.option === "$mix") blend = { ...blend, strength: values[k.key] / 100 };
          else options[k.option] = values[k.key];
        }
        if (
          mode === "vary" &&
          palette &&
          e.enabled &&
          e.filter.optionTypes?.palette?.type === PALETTE &&
          !locked.has(i + ":palette") &&
          themes.length
        ) {
          options.palette = createPalette(THEMES[themes[Math.floor(random() * themes.length)]]);
        }
        return { ...e, ...(blend && { mix: blend }), filter: { ...e.filter, options } };
      });
      return { chain, label, colors, json: "" };
    };
    if (mode === "compare")
      return compareValues(knob).map((v) => build({ [knob.key]: v }, String(v)));
    const result = vary(
      knobs.filter((k) => (k.option === "$mix" ? mix : ranges)),
      seed,
      strength,
      locked,
    ).map((values, i) => build(values, t("Variation {value}", { value: i + 1 })));
    result.unshift({ chain: base, label: t("Base"), colors, json: "" });
    return result;
  }, [mode, slots, knob, base, knobs, seed, strength, locked, mix, ranges, palette, colors]);
  const card = cards[selected];
  const json = () => card.json || take(card.chain).json;
  const save = async () => {
    if (!projectKey || !card) return;
    try {
      const item = await readItem({ kind: "filters", name: name.trim(), json: json() });
      await changeLibrary(projectKey, (items) => {
        if (items.some((i) => i.name === item.name)) throw new Error("Choose a different name.");
        return [...items, item];
      });
      report(t("Saved to project."));
      rename("");
    } catch (e) {
      report(e instanceof Error ? e.message : t("Could not save."));
    }
  };
  const choose = (i: number) => {
    select(i);
    report("");
  };
  const apply = () => {
    if (!card) return;
    if (mode === "ab") actions.importState(json(), "snapshot");
    else
      for (const entry of card.chain) {
        const index = state.chain.findIndex((e) => e.id === entry.id);
        if (index < 0) continue;
        const before = state.chain[index];
        if (entry.mix !== before.mix) actions.chainSetMix(entry.id, entry.mix ?? null);
        for (const [key, value] of Object.entries(entry.filter.options ?? {})) {
          if (before.filter.options?.[key] !== value) actions.setFilterOption(key, value, index);
        }
      }
    onClose();
  };
  return (
    <Dialog
      title={t("Explore filters")}
      size="large"
      onClose={onClose}
      footer={
        <>
          {card && (
            <Button onClick={() => enlarge(!zoom)}>{zoom ? t("Grid") : t("Full size")}</Button>
          )}
          {mode === "vary" && (
            <Button
              disabled={!card}
              onClick={() => {
                change(card.chain);
                next((seed % 99999) + 1);
                choose(0);
                enlarge(false);
              }}
            >
              {t("Vary selection")}
            </Button>
          )}
          <Button variant="solid" disabled={!card} onClick={apply}>
            {t("Apply")}
          </Button>
        </>
      }
    >
      <Field label={t("Mode")}>
        <Select
          label={t("Mode")}
          value={mode}
          options={modes}
          onChange={(v) => {
            setMode(v);
            choose(0);
            enlarge(false);
          }}
        />
      </Field>
      {mode === "ab" ? (
        <div className={s.actions}>
          {["A", "B"].map((label) => (
            <Button
              key={label}
              variant="outline"
              onClick={() => {
                saved.set(label, take(base));
                store(new Map(saved));
                choose(label === "B" && saved.has("A") ? 1 : 0);
              }}
            >
              {slots.has(label) ? t("Replace") : t("Capture##to keep a snapshot")} {label}
            </Button>
          ))}
          <span>{t("Snapshots last until reload.")}</span>
        </div>
      ) : !knob ? (
        <p>{t("Add a filter with a numeric setting to explore it.")}</p>
      ) : mode === "compare" ? (
        <Field label={t("Setting")}>
          <Select
            label={t("Setting")}
            value={knob.key}
            options={knobs.map((k) => ({ label: k.label, value: k.key }))}
            onChange={(v) => {
              pick(v);
              choose(0);
            }}
          />
        </Field>
      ) : (
        <>
          <Field label={t("Variation")}>
            <RangeControl
              label={t("Variation")}
              min={1}
              max={100}
              step={1}
              value={strength}
              onChange={adjust}
            />
          </Field>
          <Disclosure
            label={t("Variation settings")}
            summary={locked.size ? locked.size + " locked" : undefined}
          >
            <Field label={t("Parameters")}>
              <Switch label={t("Vary parameters")} checked={ranges} onChange={varyRanges} />
            </Field>
            <Field label={t("Filter strength")}>
              <Switch label={t("Vary filter strength")} checked={mix} onChange={varyMix} />
            </Field>
            {base.some((e) => e.filter.optionTypes?.palette?.type === PALETTE) && (
              <Field label={t("Palette")}>
                <Switch label={t("Vary palette")} checked={palette} onChange={varyPalette} />
              </Field>
            )}
            <Field label={t("Seed")}>
              <RangeControl
                label={t("Seed")}
                min={1}
                max={99999}
                step={1}
                value={seed}
                onChange={next}
              />
            </Field>
            {base.map((e, i) => {
              const group = knobs
                .filter((k) => k.index === i)
                .map((k) => ({
                  key: k.key,
                  label: k.label,
                  option: k.option === "$mix" ? "Strength" : k.option,
                }));
              if (group.length && e.filter.optionTypes?.palette?.type === PALETTE)
                group.push({
                  key: i + ":palette",
                  option: "Palette",
                  label: e.displayName + " palette",
                });
              if (!group.length) return null;
              return (
                <Disclosure key={e.id} label={i + 1 + " · " + e.displayName}>
                  <Field label={t("Lock filter")}>
                    <Switch
                      label={t("Lock {displayName}", { displayName: e.displayName })}
                      checked={group.every((k) => locked.has(k.key))}
                      onChange={(on) => {
                        const set = new Set(locked);
                        for (const k of group)
                          if (on) set.add(k.key);
                          else set.delete(k.key);
                        lock(set);
                      }}
                    />
                  </Field>
                  {group.map((k) => (
                    <Field key={k.key} label={humanizeControlName(k.option)}>
                      <Switch
                        label={t("Lock {label}", { label: k.label })}
                        checked={locked.has(k.key)}
                        onChange={(on) => {
                          const set = new Set(locked);
                          if (on) set.add(k.key);
                          else set.delete(k.key);
                          lock(set);
                        }}
                      />
                    </Field>
                  ))}
                </Disclosure>
              );
            })}
          </Disclosure>
        </>
      )}
      <div className={s.cards} data-pair={mode === "ab"}>
        {cards.map(({ label, chain, colors }, i) => (
          <Button key={i} aria-pressed={i === selected} onClick={() => choose(i)}>
            {!zoom && <Preview colors={colors} input={small} chain={chain} />}
            {label}
          </Button>
        ))}
      </div>
      {zoom && card && (
        <div className={s.full}>
          <Preview colors={card.colors} input={input} chain={card.chain} />
        </div>
      )}
      {card && (
        <div className={s.actions}>
          {mode === "vary" && (
            <Button
              variant="outline"
              onClick={() => {
                next((seed % 99999) + 1);
                choose(1);
              }}
            >
              {t("Regenerate")}
            </Button>
          )}
          {projectKey && (
            <>
              <TextField
                label={t("Configuration name")}
                placeholder={t("Configuration name")}
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
              <Button disabled={!name.trim()} onClick={() => void save()}>
                {t("Save to project")}
              </Button>
            </>
          )}
        </div>
      )}
      <p role="status">
        {message ||
          t("One frame, with base settings. Motion, sound and masks can change the result.")}
      </p>
    </Dialog>
  );
}
