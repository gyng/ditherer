import { list, plural, t, tMessage } from "@src/i18n";
import { LiveSetlist, SectionTransport } from "./LiveSetlist";
import {
  LiveDecks,
  effectLabels,
  outputLabel,
  outputOverride,
  EffectPicker,
  ShaderAlert,
} from "./LiveDecks";
import type { Effect } from "@src/live/fader";
import { FilterControls } from "@src/ui/controls";
import { customShader, shaderExamples, blockedCode } from "@gyng/ditherer-filters";
import { ReviewCode, CodeEditor } from "@src/ui/controls/CodeEditor";
import { cueLook } from "@src/live/looks";
import type { Choice } from "@src/live/automation";
import { useMemo, useState } from "react";
import {
  Button,
  Disclosure,
  Field,
  Heading,
  InfoHeading,
  Select,
  Switch,
  TextField,
} from "@src/ui";
import { CHAIN_PRESETS } from "components/ChainList/presets";
import { readPad, padName, savedLooks, slots, type Pad } from "@src/live/looks";
import { message } from "@src/live/program";
import type { LiveSession } from "@src/live/session";
import { withKey } from "utils/shortcuts";
import { canCaptureScreen, canUseCamera } from "utils/liveVideo";
import s from "./LivePanel.module.css";

const shaderControls = Object.fromEntries(
  Object.entries(customShader.optionTypes).filter(([key]) => key !== "shader" && key !== "palette"),
);
const launches = [
  { value: "now", label: "Now" },
  { value: "nextBeat", label: "Next beat" },
  { value: "nextBar", label: "Next bar" },
];
const options = (names: string[]) => names.map((name) => ({ value: name, label: name }));

const named = (names: string[]) => options(names).map((one) => ({ ...one, named: true }));

function initialDraft(live: LiveSession) {
  const rotation = live.show.rotation;
  return {
    output: live.output,
    pool: rotation?.pool ?? ([] as Choice[]),
    every: String(rotation?.every ?? 4),
    slot: "1",
    kind: "Preset",
    preset: CHAIN_PRESETS[0].name,
    shader: { shader: shaderExamples.Wave } as Record<string, unknown>,
    saved: "",
    media: "test:pepper.png",
    url: "",
    clip: { in: "", out: "", start: "", speed: "" },
    loop: true,
    effect: undefined as Effect | undefined,
    fade: "",
    error: "",
    busy: false,
  };
}

// Play and Media share the selection for pad assignment, rotation and setlist cues.
export function useLivePads(live: LiveSession, visible: boolean, openMedia: () => void) {
  const [revision, refresh] = useState(0);
  const reviews = useMemo(
    () =>
      live.pads.flatMap((pad, i) => {
        const filters =
          pad?.action === "look" && pad.filters ? cueLook(pad).steps.map((s) => s.filter) : [];
        const list =
          pad?.effect?.type === "custom"
            ? [...filters, { name: "Custom shader", options: { shader: pad.effect.shader } }]
            : filters;
        return list.flatMap((filter) => {
          const code = blockedCode(filter);
          return code ? [{ code, pad: i + 1 }] : [];
        });
      }),
    [live.pads, revision],
  );
  const rotation = live.show.rotation;
  const next = live.automatic.next;
  // The selection lasts for one show. A late file picker or preload from an
  // ended show must not write into the next show's selection.
  const [draft, setDraft] = useState(() => initialDraft(live));
  if (draft.output !== live.output) {
    setDraft(initialDraft(live));
    return null;
  }
  if (!live.output) return null;
  const {
    pool,
    every,
    slot,
    kind,
    preset,
    shader,
    saved,
    media,
    url,
    clip,
    loop,
    effect,
    fade,
    error,
    busy,
  } = draft;
  const pace = Number(every);
  function update(change: Partial<typeof draft>) {
    setDraft((current) => (current.output === draft.output ? { ...current, ...change } : current));
  }
  const bin = live.bin;
  const items = bin.list(true);
  const selected = items.find((x) => x.id === media);
  const playing = live.playing;
  const name = (id: string) => items.find((x) => x.id === id)?.name ?? id;
  const padLabel = (n: number) => {
    const pad = live.pads[n - 1];
    return pad ? name(padName(pad)) : t("Empty");
  };
  const selectMedia = (id: string) => {
    update({
      kind: "Media",
      media: id,
      clip: { in: "", out: "", start: "", speed: "" },
      loop: true,
    });
  };
  const run = async (work: () => unknown) => {
    if (busy) return;
    update({ error: "", busy: true });
    try {
      await live.loading;
      if (live.bin === bin && live.output) await work();
    } catch (e) {
      update({ error: message(e) });
    } finally {
      update({ busy: false });
    }
  };
  const content = (): Pad => {
    const transition = {
      ...(effect && { effect }),
      ...(fade === "" ? {} : { transition: Number(fade) }),
    };
    if (kind === "Custom shader")
      return { action: "look", filters: [{ name: kind, options: shader }], ...transition };
    if (kind === "Media") {
      const video = selected?.duration != null;
      return {
        action: "media",
        media,
        ...transition,
        ...(video
          ? {
              loop,
              ...Object.fromEntries(
                Object.entries(clip)
                  .filter(([, v]) => v !== "")
                  .map(([k, v]) => [k, Number(v)]),
              ),
            }
          : {}),
      };
    }
    return { action: "look", ...transition, ...(kind === "Saved" ? { saved } : { preset }) };
  };
  const add = async (source: string) => {
    const id = await live.add(source, "Added media");
    update({ url: "" });
    selectMedia(id);
    await bin.preload(id);
  };
  const decks = live.decks.state();
  const describe = (deck: "A" | "B") => {
    const side = decks[deck];
    return side.look === "Editor" || !side.look
      ? t("Editor picture")
      : side.look + " · " + name(side.media ?? "editor");
  };
  const override = outputOverride(live);
  const program =
    decks.onAir === "mix"
      ? "A + B · " + describe("A") + " / " + describe("B")
      : decks.onAir + " · " + describe(live.decks.dominant);
  const transitionSummary = [
    effect ? t(effectLabels[effect.type]) : t("Show default"),
    fade && plural(Number(fade), "{count} beat", "{count} beats"),
  ]
    .filter(Boolean)
    .join(" · ");
  const clipSummary = [
    clip.in || clip.out
      ? (clip.in || "0") + "–" + (clip.out ? clip.out + " s" : t("End"))
      : t("Full clip"),
    clip.start && t("From {start} s", { start: clip.start }),
    clip.speed && clip.speed + "×",
    loop ? t("Loop") : t("Once"),
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    outputLabel: outputLabel(live),
    program: override ?? program,
    underlying: override ? t("Deck {program}", { program }) : null,
    warning: error
      ? t("{error} Try another file or preset.", { error: tMessage(error) })
      : kind === "Media"
        ? selected?.error
        : "",
    review: reviews.length > 0,
    play: (
      <div className={s.section}>
        <div className={s.padHead}>
          <Field
            label={t("Launch")}
            hint={t(
              "Pads and MIDI notes follow Launch timing. Q means queued. A and B mark decks with matching content. Cue pad prepares the waiting deck immediately.",
            )}
          >
            <Select
              label={t("Launch")}
              value={live.quantize}
              options={launches}
              onChange={(v) => {
                live.quantize = v as typeof live.quantize;
              }}
            />
          </Field>

          <Button
            data-tip={withKey(t("Return to editor picture"), "live-editor")}
            onClick={() => live.cue({ action: "editor" })}
          >
            {t("Return to editor")}
          </Button>
        </div>
        {rotation && (
          <div className={s.buttons}>
            <span>
              {t("Automatic")} · {t(rotation.driver)} ·{" "}
              {live.show.queue.length
                ? t("after queue")
                : t("bar {bar}", { bar: rotation.nextBar })}{" "}
              · {plural(rotation.every, "every {count} bar", "every {count} bars")}
              {next &&
                " · " +
                  t("next") +
                  " " +
                  (next.action === "pad"
                    ? t("pad {pad}", { pad: next.pad })
                    : next.action === "media"
                      ? name(next.media)
                      : padName(next))}
            </span>
            <Button
              data-tip={withKey(t("Stop automatic play"), "live-hold")}
              onClick={() => live.cue({ action: "play", mode: "hold" })}
            >
              {t("Hold picture")}
            </Button>
          </div>
        )}
        {reviews.map(({ code, pad }, i) => (
          <ReviewCode
            key={i}
            code={code}
            origin={"set · pad " + pad}
            done={() => refresh((n) => n + 1)}
          />
        ))}
        <div className={s.pads} role="group" aria-label={t("Pads")}>
          {slots.map((n) => {
            const pad = live.pads[n - 1];
            const label = padLabel(n);
            const queued = live.show.queue.some(
              ({ request }) => request.action === "pad" && request.pad === n,
            );
            const loaded =
              pad && visible
                ? (["A", "B"] as const).filter((deck) => live.decks.matches(deck, pad))
                : [];
            const status = queued
              ? t("Queued")
              : loaded.length
                ? t("Loaded on deck {and}", { and: list(loaded) })
                : undefined;
            return (
              <Button
                variant="outline"
                key={n}
                data-empty={!pad || undefined}
                data-queued={queued || undefined}
                aria-description={status || undefined}
                disabled={!pad || reviews.some((r) => r.pad === n)}
                aria-label={t("Pad {n} · {label}", { n, label })}
                data-tip={withKey(t("Play {label}", { label }), "live-pad-" + n)}
                onClick={() => live.trigger(n)}
              >
                <strong>
                  {n}
                  {queued ? " · Q" : loaded.length ? " · " + loaded.join("+") : ""}
                </strong>
                <span className={s.padLabel}>{label}</span>
                {pad?.action === "media" && !loaded.length && (
                  <span>{items.find((i) => i.id === pad.media)?.state ?? "missing"}</span>
                )}
              </Button>
            );
          })}
        </div>
        <SectionTransport live={live} />
        <LiveDecks
          live={live}
          visible={visible}
          openMedia={openMedia}
          padLabel={padLabel}
          mediaName={name}
        />
        <LiveSetlist live={live} content={content} />
        <Disclosure label={t("Automatic play")}>
          <div className={s.section}>
            {pool.map((item, i) => (
              <div key={i} className={s.reading}>
                <span>
                  {i + 1}.{" "}
                  {item.action === "pad"
                    ? t("Pad {pad}", { pad: item.pad })
                    : item.action === "media"
                      ? name(item.media)
                      : padName(item)}
                </span>
                <Button
                  aria-label={t("Remove choice {value}", { value: i + 1 })}
                  onClick={() => update({ pool: pool.filter((_, j) => i !== j) })}
                >
                  {t("Remove")}
                </Button>
              </div>
            ))}
            <div className={s.buttons}>
              <Button
                disabled={pool.length >= 32 || !live.pads[Number(slot) - 1]}
                onClick={() => update({ pool: [...pool, { action: "pad", pad: Number(slot) }] })}
              >
                {t("Add pad {slot}", { slot })}
              </Button>
              <Button
                disabled={busy || pool.length >= 32 || (kind === "Saved" && !saved)}
                onClick={() => run(() => update({ pool: [...pool, readPad(content())] }))}
              >
                {t("Add selected content")}
              </Button>
            </div>
            <Field
              label={t("Every (bars)")}
              hint={t(
                "After queued cues finish, play these choices in order. Add a pad or the content selected in Media. Missing or slow items are skipped.",
              )}
            >
              <TextField
                label={t("Every (bars)")}
                type="number"
                min={1}
                max={256}
                step={1}
                value={every}
                onChange={(e) => update({ every: e.currentTarget.value })}
              />
            </Field>
            <Button
              variant="outline"
              disabled={!pool.length || !Number.isInteger(pace) || pace < 1 || pace > 256}
              onClick={() => live.cue({ action: "play", mode: "rotate", every: pace, pool })}
            >
              {t("Play in order")}
            </Button>
          </div>
        </Disclosure>
      </div>
    ),
    media: (
      <div className={s.section}>
        {live.temporary && (
          <div className={s.buttons}>
            <p>
              {t(
                "Agent changes last for this show. Keeping them replaces your stored pads and saves added media.",
              )}
            </p>
            <Button
              data-tip={withKey(t("Restore my pads"), "live-restore-pads")}
              onClick={() => live.restorePads()}
            >
              {t("Restore my pads")}
            </Button>
            <Button
              data-tip={withKey(t("Keep this set"), "live-keep-set")}
              onClick={() => void live.keepSet()}
            >
              {t("Keep this set")}
            </Button>
          </div>
        )}
        <div className={s.assignment}>
          <Heading>{t("Assign a pad")}</Heading>
          <span role="status" data-tip={padLabel(Number(slot))}>
            {t("Pad {slot} · {padLabel}", { slot, padLabel: padLabel(Number(slot)) })}
          </span>
        </div>
        <div className={s.section}>
          <Field label={t("Assign to")}>
            <Select
              label={t("Assign to")}
              value={slot}
              options={slots.map((n) => ({ value: String(n), label: t("Pad {n}", { n }) }))}
              onChange={(slot) => update({ slot })}
            />
          </Field>
          <Field label={t("Content")}>
            <Select
              label={t("Content")}
              value={kind}
              options={options(["Preset", "Saved", "Media", "Custom shader"])}
              onChange={(kind) => update({ kind })}
            />
          </Field>
          {kind === "Custom shader" ? (
            <>
              <CodeEditor
                code={{ kind: "Custom shader", text: String(shader.shader) }}
                renderError={(message) => <ShaderAlert media message={message} />}
                origin="Live editor"
                apply={(text) => {
                  if (!live.output || bin !== live.bin) return;
                  const next = { ...shader, shader: text };
                  update({ shader: next });
                  live.cue({
                    action: "look",
                    filters: [{ name: kind, options: next }],
                    when: live.quantize,
                  });
                }}
              />
              <FilterControls
                optionTypes={shaderControls}
                options={{ ...customShader.defaults, ...shader }}
                onSetFilterOption={(option, target) => {
                  update({ shader: { ...shader, [option]: target } });
                  const current = playing?.filters[0];
                  if (current?.name === kind && current.options.shader === shader.shader)
                    live.cue({ action: "parameter", index: 0, option, target });
                }}
              />
              <p>{t("Run code changes the output. Assign pad saves the last applied version.")}</p>
            </>
          ) : kind === "Preset" ? (
            <Field label={t("Preset")}>
              <Select
                label={t("Preset")}
                value={preset}
                options={named(CHAIN_PRESETS.map((p) => p.name))}
                onChange={(preset) => update({ preset })}
              />
            </Field>
          ) : kind === "Saved" ? (
            <Field label={t("Saved look")}>
              <Select
                label={t("Saved look")}
                value={saved}
                options={[
                  { label: t("Choose a saved look"), value: "" },
                  ...named(savedLooks().map((p) => p.name)),
                ]}
                onChange={(saved) => update({ saved })}
              />
            </Field>
          ) : (
            <>
              <Field
                label={t("Media bin")}
                hint={t(
                  "Preload prepares media for playback. The counter includes loading, ready and playing items. When all three slots are full, loading another item can replace an unused one.",
                )}
              >
                <Select
                  label={t("Media bin")}
                  value={media}
                  options={items.map((i) => ({
                    value: i.id,
                    label: i.name,
                    hint: i.state,
                    named: true,
                  }))}
                  onChange={selectMedia}
                />
              </Field>
              <div className={s.mediaPreview}>
                {selected?.thumbnail && (
                  <img className={s.monitor} alt={selected.name} src={selected.thumbnail} />
                )}
                <div>
                  <strong>
                    {selected
                      ? selected.state[0].toUpperCase() + selected.state.slice(1)
                      : t("Unavailable")}
                  </strong>
                  {selected?.duration != null && (
                    <>{t(" · {duration} s", { duration: selected.duration.toFixed(2) })}</>
                  )}
                  <p>
                    {[
                      selected?.width && selected.width + " × " + selected.height,
                      selected?.bytes && Math.ceil(selected.bytes / 1024) + " KiB",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <Button
                  variant="outline"
                  disabled={!selected || busy}
                  aria-label={t("Preload")}
                  aria-description={t("{slotsUsed} of {slotLimit} media slots in use", {
                    slotsUsed: bin.slotsUsed,
                    slotLimit: bin.slotLimit,
                  })}
                  data-tip={t("Media slots in use, including playing clips")}
                  className={s.preload}
                  onClick={() => run(() => bin.preload(media, Number(clip.start || clip.in)))}
                >
                  Preload
                  <span>
                    {bin.slotsUsed}/{bin.slotLimit}
                  </span>
                </Button>
              </div>
              {/^(file:|camera|screen)/.test(media) && (
                <Button
                  onClick={() =>
                    run(async () => {
                      bin.remove(media);
                      selectMedia("test:pepper.png");
                      await live.saveBin();
                    })
                  }
                >
                  {t("Remove media")}
                </Button>
              )}
              {selected?.duration != null && (
                <Disclosure label={t("Clip timing")} summary={clipSummary}>
                  {(["in", "out", "start", "speed"] as const).map((key) => {
                    const label =
                      key === "speed"
                        ? t("Speed")
                        : key[0].toUpperCase() + key.slice(1) + " (seconds)";
                    return (
                      <Field key={key} label={label}>
                        <TextField
                          label={label}
                          type="number"
                          min={key === "speed" ? 0.25 : 0}
                          max={key === "speed" ? 4 : selected.duration!}
                          step="any"
                          placeholder={
                            key === "speed"
                              ? "1"
                              : key === "out"
                                ? t("End")
                                : key === "start"
                                  ? t("In")
                                  : "0"
                          }
                          value={clip[key]}
                          onChange={(e) =>
                            update({ clip: { ...clip, [key]: e.currentTarget.value } })
                          }
                        />
                      </Field>
                    );
                  })}
                  <Field label={t("Loop")}>
                    <Switch
                      label={t("Loop")}
                      checked={loop}
                      onChange={(loop) => update({ loop })}
                    />
                  </Field>
                </Disclosure>
              )}
            </>
          )}
          <Disclosure label={t("Transition settings")} summary={transitionSummary} keepMounted>
            <EffectPicker pad effect={effect} change={(effect) => update({ effect })} />
            <Field label={t("Pad fade (beats)")}>
              <TextField
                type="number"
                label={t("Pad fade (beats)")}
                min={0}
                max={16}
                step="any"
                placeholder={t("Show default")}
                value={fade}
                onChange={(e) => update({ fade: e.currentTarget.value })}
              />
            </Field>
          </Disclosure>
          <div className={s.buttons}>
            <Button
              variant="solid"
              disabled={busy || (kind === "Saved" && !saved)}
              onClick={() => run(() => live.assign(Number(slot), content()))}
            >
              {t("Assign pad")}
            </Button>
            <Button
              disabled={busy || !live.pads[Number(slot) - 1]}
              onClick={() => run(() => live.assign(Number(slot), null))}
            >
              {t("Clear pad")}
            </Button>
          </div>
        </div>
        {kind === "Media" && (
          <div className={s.section}>
            <div className={s.reading}>
              <InfoHeading
                label={t("Add media")}
                hint={t(
                  "Files use storage on this device. Agents can add up to 32 items totaling 64 MiB. Refresh project updates the pictures available in the media bin.",
                )}
              />
              <Button onClick={() => run(() => live.refresh())}>{t("Refresh project")}</Button>
            </div>
            <div className={s.buttons}>
              <Button
                data-tip={withKey(t("Add file"), "live-add")}
                onClick={() => live.pick("media", selectMedia)}
              >
                {t("Add file")}
              </Button>
              {(["camera", "screen"] as const).map((id) =>
                (id === "camera" ? canUseCamera() : canCaptureScreen()) ? (
                  <Button
                    key={id}
                    data-tip={withKey(t("Open {id}", { id }), "live-" + id)}
                    onClick={() => void live.capture(id, selectMedia)}
                  >
                    {t("Open {id}", { id })}
                  </Button>
                ) : (
                  <p key={id}>{t("No {id} capture. Add a file or URL.", { id })}</p>
                ),
              )}
            </div>
            <Field label={t("Media URL")}>
              <TextField
                label={t("Media URL")}
                value={url}
                onChange={(e) => update({ url: e.currentTarget.value })}
              />
              <Button disabled={!url.trim() || busy} onClick={() => run(() => add(url.trim()))}>
                {t("Add URL")}
              </Button>
            </Field>
          </div>
        )}
        <div className={s.section}>
          <div className={s.reading}>
            <InfoHeading
              label={t("Set files")}
              hint={t(
                "Sets over 64 MiB reference local files by name and ID. Project pictures, saved looks and captures must be available on this device.",
              )}
            />
            <div className={s.buttons}>
              <Button
                data-tip={withKey(t("Save set"), "live-save-set")}
                onClick={() => void live.saveSet()}
              >
                {t("Save set")}
              </Button>
              <Button
                data-tip={withKey(t("Load set"), "live-load-set")}
                onClick={() => live.pick("set")}
              >
                {t("Load set")}
              </Button>
            </div>
          </div>
          <p>{t("Loading a set replaces pads, the setlist and added files.")}</p>
        </div>

        {busy && <p role="status">{t("Preparing…")}</p>}
        {live.canResetPads && (
          <>
            <p>
              {t(
                "Start afresh with your current personal pads. This replaces the stored pads and leaves files alone.",
              )}
            </p>
            <Button
              data-tip={withKey(t("Replace stored pads"), "live-reset-pads")}
              onClick={() => live.resetPads()}
            >
              {t("Replace stored pads")}
            </Button>
          </>
        )}
      </div>
    ),
  };
}
