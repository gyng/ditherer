import { findPreset } from "components/ChainList/presets";
import { askedFilter } from "utils/filterIds";
import { validateEffect, type Effect, type Deck } from "./fader";
import type { Mapping, MixEdit } from "./mappings";
import { getGlobalAudioVizModulation, getActiveAudioVizChannel } from "utils/audioVizBridge";
import { restoreMix } from "context/serializeState";
import { STRENGTH } from "utils/keyframes";
import { filterList, validMix } from "@gyng/ditherer-filters";
import { loadUserChains } from "components/ChainList/saved";
import type { SerializedFilterState } from "context/shareStateTypes";
import filterReducer, { initialState, type ChainEntry } from "reducers/filters";
import { readSteps, type Step } from "@src/webmcp/chain";
import { readOptionValue } from "@src/webmcp/options";
import { clipRange, type Clip } from "./media";

export const slots = [1, 2, 3, 4, 5, 6, 7, 8];
export type LookSpec = { preset?: string; saved?: string; filters?: unknown[] };
export type Pad = (
  | ({ action: "look" } & LookSpec)
  | ({ action: "media"; media: string } & Clip)
) & { transition?: number; effect?: Effect };
export type Parameter = { index: number; option: string; target: unknown; beats?: number };
export type Visual = { deck?: Deck } & (
  | Pad
  | ((
      | Mapping
      | MixEdit
      | ({ action: "parameter" } & Parameter)
      | { action: "pad"; pad: number }
      | { action: "editor" }
    ) & { transition?: number; effect?: Effect })
);
type Ramp = Parameter & {
  agent: boolean;
  from: number;
  target: number;
  start: number;
  beats: number;
};
export type Look = {
  name: string;
  global: ChainEntry["audioMod"];
  steps: (Step & { id: string; audioMod?: ChainEntry["audioMod"] })[];
  ramps: Ramp[];
};

export const savedLooks = loadUserChains;

export function editorLook(chain: ChainEntry[]): Look {
  return {
    name: "Editor chain",
    global: getGlobalAudioVizModulation(getActiveAudioVizChannel()),
    steps: chain.map((entry) => ({
      name: entry.displayName,
      id: entry.id,
      mix: entry.mix ?? null,
      filter: entry.filter,
      enabled: entry.enabled,
      audioMod: entry.audioMod,
      branch: entry.branch,
    })),
    ramps: [],
  };
}
export function cueLook(spec: LookSpec): Look {
  if ([spec.preset, spec.saved, spec.filters].filter((x) => x !== undefined).length !== 1)
    throw new Error("Choose exactly one preset, saved look or filters.");
  if (spec.saved !== undefined) {
    const saved = savedLooks().find((x) => x.name === spec.saved);
    if (!saved) throw new Error("Saved look unavailable. List saved looks in liveBin.");
    const data = JSON.parse(saved.stateJson) as SerializedFilterState;
    const { chain } = filterReducer({ ...initialState, chain: [] }, { type: "LOAD_STATE", data });
    if (!chain.length) throw new Error("Empty saved look");
    return { ...editorLook(chain), global: restoreMix(data, "chain"), name: saved.name };
  }
  if (spec.filters !== undefined) {
    if (!Array.isArray(spec.filters)) throw new Error("Expected filters");
    for (const raw of spec.filters) {
      const step = fields(raw, ["name", "enabled", "strength", "linearLight", "options", "branch"]);
      if (typeof step.name !== "string" || ("enabled" in step && typeof step.enabled !== "boolean"))
        throw new Error("Invalid filter step");
      if (step.options && typeof step.options === "object") {
        for (const k of Object.keys(step.options))
          if (["__proto__", "constructor", "prototype"].includes(k))
            throw new Error("Invalid option name");
      }
      if ("branch" in step)
        fields(step.branch, ["name", "beside", "from", "blend", "strength", "linearLight"]);
    }
  }
  return {
    global: null,
    steps: readSteps(filterList, spec).map((step, index) => ({ ...step, id: "show-" + index })),
    name: spec.preset === undefined ? "Custom" : presetName(spec.preset),
    ramps: [],
  };
}

export function fields(raw: unknown, allowed: string[]) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Expected an object");
  for (const key of Object.keys(raw))
    if (!allowed.includes(key)) throw new Error("Unexpected " + key);
  return raw as Record<string, unknown>;
}
export function readPad(raw: unknown, restoring = false): Pad {
  const pad = raw as Pad;
  fields(raw, [
    "action",
    "transition",
    "effect",
    ...(pad?.action === "media"
      ? ["media", "in", "out", "loop", "start", "speed"]
      : ["filters", "preset", "saved"]),
  ]);
  if (pad.effect !== undefined) validateEffect(pad.effect);
  if (JSON.stringify(raw).length > 65536) throw new Error("Pad exceeds 64 KiB");
  if (
    pad.transition !== undefined &&
    (!Number.isFinite(pad.transition) || pad.transition < 0 || pad.transition > 16)
  )
    throw new Error("Invalid transition");
  if (pad.action === "look") {
    if (pad.preset !== undefined && typeof pad.preset !== "string")
      throw new Error("Expected preset name");
    // A missing local look must not prevent restoring the other seven pads.
    if (restoring && pad.saved !== undefined) {
      if (
        typeof pad.saved !== "string" ||
        !pad.saved ||
        pad.preset !== undefined ||
        pad.filters !== undefined
      )
        throw new Error("Invalid saved look");
    } else cueLook(pad);
    return withIds(pad);
  } else if (pad.action === "media") {
    if (typeof pad.media !== "string" || !pad.media || pad.media.length > 256)
      throw new Error("Expected media id");
    clipRange(pad, 86400);
  } else throw new Error("Choose look or media");
  return pad;
}
const presetName = (asked: string) => findPreset(asked)?.name ?? asked;
/** A pad keeps ids, whatever it was set with, so that a new name for a look or filter leaves it. */
export const withIds = (pad: Extract<Pad, { action: "look" }>) => ({
  ...pad,
  ...(pad.preset !== undefined && { preset: findPreset(pad.preset.trim())?.id ?? pad.preset }),
  ...(pad.filters && {
    filters: pad.filters.map((raw) => {
      const step = raw as { name: string };
      return { ...step, name: askedFilter(step.name)?.id ?? step.name };
    }),
  }),
});
export const padName = (p: Pad) =>
  p.action === "media"
    ? p.media
    : p.preset === undefined
      ? (p.saved ?? "Custom")
      : presetName(p.preset);

function setOption(step: Look["steps"][number], option: string, value: unknown) {
  if (option === STRENGTH)
    return { ...step, mix: validMix({ ...step.mix, strength: Number(value) / 100 }) };
  return {
    ...step,
    filter: { ...step.filter, options: { ...step.filter.options, [option]: value } },
  };
}

export function atBeat(look: Look, beat: number) {
  if (!look.ramps.length) return look.steps;
  const steps = look.steps.slice();
  for (const r of look.ramps) {
    const fraction = Math.min(1, Math.max(0, (beat - r.start) / r.beats));
    steps[r.index] = setOption(steps[r.index], r.option, r.from + (r.target - r.from) * fraction);
  }
  return steps;
}

export function parameter(look: Look, p: Parameter, beat: number, agent = false): Look {
  const { index, option, target, beats } = p;
  const step = atBeat(look, beat)[index];
  if (!step) throw new Error("No such filter index in the live chain");
  const strength = option === STRENGTH;
  const definition = step.filter.optionTypes?.[option];
  if (
    !strength &&
    (!definition || !Object.prototype.hasOwnProperty.call(step.filter.optionTypes!, option))
  )
    throw new Error("Unknown option " + option);
  if (strength && (typeof target !== "number" || !(target >= 0 && target <= 100)))
    throw new Error("Strength must be 0 to 100");
  const value = strength
    ? target
    : readOptionValue({ displayName: step.name, filter: step.filter }, option, target);
  const ramps = look.ramps.filter((r) => r.index !== index || r.option !== option);
  const steps = look.steps.slice();
  if (beats) {
    const from = strength ? (step.mix?.strength ?? 1) * 100 : step.filter.options?.[option];
    if (
      (!strength && definition?.type !== "RANGE") ||
      typeof from !== "number" ||
      typeof value !== "number"
    )
      throw new Error("Only numeric ranges and strength can ramp");
    ramps.push({ agent, index, option, from, target: value, start: beat, beats });
  }
  steps[index] = setOption(steps[index], option, value);
  return { ...look, steps, ramps };
}

export function stopAgentRamps(look: Look, beat: number): Look {
  if (!look.ramps.some((r) => r.agent)) return look;
  const steps = atBeat({ ...look, ramps: look.ramps.filter((r) => r.agent) }, beat);
  return { ...look, steps, ramps: look.ramps.filter((r) => !r.agent) };
}

type RenderChange = Exclude<Visual, { action: "pad" }>;
export function supersedes(r: RenderChange, change: RenderChange) {
  if (r.action === "mix" && change.action === "mix") return r.entry === change.entry;
  if (r.action === "editor" || change.action === "editor") return true;
  return r.action === "look"
    ? change.action !== "media"
    : r.action === "media"
      ? change.action === "media"
      : r.action === "mapping" && change.action === "mapping"
        ? r.index === change.index &&
          r.option === change.option &&
          r.signal === change.signal &&
          (r.scope ?? "chain") === (change.scope ?? "chain")
        : r.action === "parameter" &&
          change.action === "parameter" &&
          change.index === r.index &&
          change.option === r.option;
}
