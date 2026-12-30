import { readSurfaces } from "@src/live/projection";
import { midiPorts } from "utils/midi";
import { readSections } from "@src/live/setlist";
import { effects, validateEffect } from "@src/live/fader";
import { reviewEffect } from "@src/live/transitions";
import { requireReview } from "utils/codeReview";

import { CHAIN_PRESETS } from "components/ChainList/presets";
import { shapes } from "@src/live/automation";
import { changeMapping, type Mapping } from "@src/live/mappings";
import { getActiveAudioVizChannel, setGlobalAudioVizModulation } from "utils/audioVizBridge";
import { mediaURL } from "@src/live/media";
import { cueLook, editorLook, fields, readPad, savedLooks, slots } from "@src/live/looks";
import { STEPS_SCHEMA, PRESET_SCHEMA } from "./chain";
import type { LiveSession } from "@src/live/session";
import type { Request } from "@src/live/show";
import { METRIC_KEYS } from "utils/audioVizBridge";
import type { WebMCPTool, WebMCPBindings } from "./tools";

const actions = {
  lfo: ["signal", "shape", "beats", "phase", "depth"],
  unlfo: ["signal"],
  play: ["mode"],
  look: [],
  media: ["media"],
  mapping: ["operation", "index", "option", "signal"],
  parameter: ["index", "option", "target"],
  pad: ["pad"],
  editor: [],
  tempo: ["bpm"],
  midiClock: ["device"],
  auto: [],
  meter: ["beatsPerBar"],
  start: [],
  stop: [],
  tap: [],
  nudge: ["beats"],
  downbeat: [],
  source: ["source"],
  hold: ["signal", "value"],
  ramp: ["signal", "value", "beats"],
  pulse: ["signal", "value", "pattern"],
  release: ["signal"],
  blackout: ["on"],
  freeze: ["on"],
  safe: ["on"],
  remember: [],
  transition: ["beats"],
  fader: ["value"],
  cancel: ["id"],
  window: [],
  fullscreen: [],
  midi: [],
  projection: ["surfaces"],
  checkProjection: ["surfaces"],
} as const;
const timings = ["now", "nextBeat", "nextBar", "inBars", "atBar"];
const integer = (minimum: number, maximum: number) => ({ type: "integer", minimum, maximum });
const id = integer(1, Number.MAX_SAFE_INTEGER);
const bar = integer(1, 1000000);
const seconds = { type: "number", minimum: 0, maximum: 86400 };
const media = {
  type: "string",
  minLength: 1,
  maxLength: 256,
  description: "ID from liveBin. Preload at start (defaults to in, then 0) before the cue.",
};
const pad = integer(1, slots.length);
const deck = { enum: ["A", "B"] };
const content = {
  effect: {
    type: "object",
    additionalProperties: false,
    required: ["type"],
    properties: {
      type: { enum: effects },
      angle: { type: "number", minimum: -360, maximum: 360 },
      softness: { type: "number", minimum: 0, maximum: 1 },
      shader: { type: "string", maxLength: 16384 },
    },
  },
  preset: PRESET_SCHEMA,
  saved: { type: "string", maxLength: 256 },
  filters: STEPS_SCHEMA,
  media,
  in: seconds,
  out: seconds,
  start: seconds,
  speed: { type: "number", minimum: 0.25, maximum: 4 },
  loop: { type: "boolean" },
  transition: {
    type: "number",
    minimum: 0,
    maximum: 16,
    description: "Override fade length in beats. Zero cuts.",
  },
};
const choice = {
  type: "object",
  additionalProperties: false,
  required: ["action"],
  properties: { action: { enum: ["look", "media", "pad"] }, ...content, pad },
};
const vector = (n: number, max = 1) => ({
  type: "array",
  minItems: n,
  maxItems: n,
  items: { type: "number", minimum: 0, maximum: max },
});
const properties = {
  surfaces: {
    type: "array",
    maxItems: 6,
    items: {
      type: "object",
      additionalProperties: false,
      required: ["on", "source", "corners", "crop", "edges", "mask"],
      properties: {
        on: { type: "boolean" },
        source: { enum: ["program", "A", "B"] },
        corners: { type: "array", minItems: 4, maxItems: 4, items: vector(2) },
        crop: vector(4),
        edges: vector(4, 0.5),
        mask: { type: "array", maxItems: 12, items: vector(2) },
      },
    },
  },
  mode: { enum: ["hold", "rotate"] },
  every: integer(1, 256),
  pool: { type: "array", minItems: 1, maxItems: 32, items: choice },
  shape: { enum: shapes },
  phase: { type: "number", minimum: 0, maximum: 1, description: "Initial cycle fraction." },
  depth: { type: "number", minimum: 0, maximum: 1, description: "Peak of the 0 to depth wave." },
  ...content,
  deck,
  pad,
  index: { ...integer(0, 15), description: "Zero-based step in the chain at cue time." },
  operation: { enum: ["add", "change", "remove"] },
  scope: { enum: ["chain", "filter"] },
  weight: { type: "number", minimum: -2, maximum: 2 },
  muted: { type: "boolean" },
  normalized: { type: "boolean", description: "Normalize this signal across the chosen scope." },
  project: {
    type: "boolean",
    description: "Only for mapping. Persist in the project outside a show, now only.",
  },
  option: { type: "string", minLength: 1, maxLength: 128 },
  target: {
    anyOf: [
      { type: "boolean" },
      { type: "number" },
      { type: "string", maxLength: 16384 },
      { type: "object" },
      { type: "array", maxItems: 4096 },
    ],
    description:
      "Option value from describeFilter, or @strength for mix in percent. Only ranges or @strength can ramp.",
  },
  action: { enum: Object.keys(actions) },
  id: { ...id, description: "Replace your pending cue by id, or cancel it with action cancel." },
  when: { enum: timings },
  bar: { ...bar, description: "One-based bar for atBar." },
  bars: { ...bar, description: "Number of bars for inBars." },
  signal: { enum: METRIC_KEYS },
  value: { type: "number", minimum: 0, maximum: 1 },
  beats: {
    type: "number",
    minimum: -1,
    maximum: 256,
    description:
      "LFO period 0.25–256 beats. Nudge by −1 to 1, ramp over >0 to 256 or set transition from 0 (cut) to 16.",
  },
  device: {
    type: "string",
    minLength: 1,
    maxLength: 256,
    description: "Input id from action midi. Explicitly select one source of clock and transport.",
  },
  bpm: { type: "number", minimum: 20, maximum: 300 },
  beatsPerBar: integer(1, 16),
  pattern: {
    type: "string",
    pattern: "^[01]{1,64}$",
    description: "Repeating beat mask, e.g. 1010. A 1 pulses for a quarter beat.",
  },
  source: { enum: ["none", "clock", "audio"] },
  on: { type: "boolean" },
};
const passageProperties = Object.fromEntries(
  Object.entries(properties).filter(([key]) => key !== "id" && key !== "project"),
);
const setupActions = ["window", "fullscreen", "midi", "cancel", "checkProjection"];
passageProperties.action = { enum: Object.keys(actions).filter((k) => !setupActions.includes(k)) };
const record = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected an object");
  return value as Record<string, unknown>;
};
const checkId = (value: unknown) => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    throw new Error("Invalid cue id");
  return value;
};

const parseCue = (raw: unknown) => {
  const input = record(raw);
  if (
    typeof input.action !== "string" ||
    !Object.prototype.hasOwnProperty.call(actions, input.action)
  )
    throw new Error("Unknown live action");
  const action = input.action as keyof typeof actions;
  const when = input.when === undefined ? "now" : input.when;
  if (typeof when !== "string" || !timings.includes(when)) throw new Error("Unknown cue time");
  const required: string[] = [...actions[action]];
  if (when === "atBar") required.push("bar");
  if (when === "inBars") required.push("bars");
  if (action === "play" && input.mode === "rotate") required.push("every", "pool");
  for (const key of required)
    if (!Object.prototype.hasOwnProperty.call(input, key)) throw new Error(`Missing ${key}`);
  const setup = setupActions.includes(action);
  const allowed = setup ? ["action", ...actions[action]] : ["action", "when", "id", ...required];
  if (action === "look" || action === "media") allowed.push(...Object.keys(content));
  if (["look", "media", "parameter", "mapping", "pad", "editor"].includes(action))
    allowed.push("deck", "effect");
  if (action === "transition" || action === "fader") allowed.push("effect", "beats");
  if (action === "mapping") {
    allowed.push("scope", "project", "transition");
    if (input.operation !== "remove") allowed.push("weight", "muted", "normalized");
    if (input.operation === "change" && !["weight", "muted", "normalized"].some((k) => k in input))
      throw new Error("Specify weight, muted or normalized");
  }
  if (action === "parameter") allowed.push("beats", "transition");
  if (action === "pad" || action === "editor") allowed.push("transition");
  for (const [key, value] of Object.entries(input)) {
    if (!allowed.includes(key)) throw new Error(`Unexpected ${key}`);
    if (key === "surfaces") {
      readSurfaces(value);
      continue;
    }
    if (key === "effect") {
      validateEffect(value);
      continue;
    }
    if (key === "pool") {
      if (
        !Array.isArray(value) ||
        !value.length ||
        value.length > 32 ||
        JSON.stringify(value).length > 65536
      )
        throw new Error("Choose 1–32 pool entries within 64 KiB");
      value.forEach(readChoice);
      continue;
    }
    if (key === "target") {
      if (
        value === undefined ||
        value === null ||
        (typeof value === "number" && !Number.isFinite(value)) ||
        JSON.stringify(value).length > 16384
      )
        throw new Error("Invalid target");
      continue;
    }
    const spec = properties[key as keyof typeof properties];
    if (!("type" in spec || "enum" in spec)) continue;
    if ("type" in spec && spec.type === "string" && !("pattern" in spec)) {
      if (
        typeof value !== "string" ||
        !value.length ||
        value.length > (key === "option" ? 128 : 256)
      )
        throw new Error("Invalid " + key);
    } else if (key === "filters") {
      if (!Array.isArray(value)) throw new Error("Invalid filters");
    } else if ("enum" in spec) {
      if (typeof value !== "string" || !spec.enum.includes(value as never))
        throw new Error(`Invalid ${key}`);
    } else if ("minimum" in spec) {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < spec.minimum ||
        value > spec.maximum ||
        (spec.type === "integer" && !Number.isInteger(value))
      )
        throw new Error(`Invalid ${key}`);
    } else if ("pattern" in spec) {
      if (typeof value !== "string" || !/^[01]{1,64}$/.test(value))
        throw new Error("Invalid pulse pattern");
    } else if (typeof value !== "boolean") throw new Error("Expected on to be true or false");
  }
  if (action === "look" || action === "media") {
    const data = Object.fromEntries(
      Object.entries(input).filter(([k]) => k === "action" || Object.keys(content).includes(k)),
    );
    readPad(data);
  }
  if (
    action === "parameter" &&
    ((input.beats as number) < 0 || (input.option as string).length > 128)
  )
    throw new Error("Invalid parameter ramp");
  const beats = input.beats as number;
  if (
    (action === "lfo" && beats < 0.25) ||
    (action === "ramp" && beats <= 0) ||
    (action === "nudge" && Math.abs(beats) > 1) ||
    ((action === "transition" || action === "fader") && (beats < 0 || beats > 16))
  )
    throw new Error("Invalid beat count for this action");
  return { action, input, when, setup };
};

function readChoice(raw: unknown) {
  const item = record(raw);
  if (item.action !== "pad") return readPad(item);
  fields(item, ["action", "pad"]);
  if (!slots.includes(item.pad as number)) throw new Error("Invalid pad");
  return { action: "pad" as const, pad: item.pad as number };
}

const send = async (live: LiveSession, raw: unknown, bindings: WebMCPBindings) => {
  const { action, input, when } = parseCue(raw);
  if (action === "media" && (input.media === "camera" || input.media === "screen")) {
    if (!live.active())
      throw new Error("Ask the person to open " + input.media + " in Live first.");
    live.bin.require(input.media);
  }
  if (action === "checkProjection") {
    const issues = readSurfaces(input.surfaces)
      .filter(
        (s) => s.on && s.source !== "program" && (!live.active() || !live.decks.ready(s.source)),
      )
      .map((s) => "Cue deck " + s.source + " first.");
    return { valid: !issues.length, issues };
  }
  if (action === "cancel") return live.cancel(checkId(input.id), "agent");
  if (action === "window" || action === "fullscreen" || action === "midi") {
    const state = live.read();
    if (action === "window" && state.output.where !== "window")
      throw new Error("Ask the person to click Open output in Live.");
    if (action === "fullscreen" && !state.output.fullscreen)
      throw new Error(
        "Ask the person to open output in Live and click the output picture for fullscreen.",
      );
    if (action === "midi" && state.midi !== "ready")
      throw new Error("Ask the person to click Connect MIDI in Live and allow access.");
    if (action === "midi")
      return { ready: true, inputs: midiPorts().inputs, device: live.show.clockInput?.id ?? null };
    return { ready: true };
  }
  const { id: replace, project, ...request } = input;
  if (project) {
    if (live.show.agent === "blocked") throw new Error("Ask the person to allow agents in Live.");
    if (
      live.active() ||
      when !== "now" ||
      replace !== undefined ||
      "transition" in input ||
      "deck" in input ||
      "effect" in input
    )
      throw new Error("Project mappings can only be edited now, outside a show.");
    const mapping = request as Mapping;
    const previous = bindings.getState();
    const chain = previous.chain;
    const next = changeMapping(editorLook(chain), mapping);
    if (mapping.scope === "filter") {
      bindings
        .getActions()
        .setChainAudioModulation(
          chain[mapping.index].id,
          next.steps[mapping.index].audioMod ?? null,
        );
      await bindings.waitForResult?.(previous, bindings.signal);
    } else setGlobalAudioVizModulation(getActiveAudioVizChannel(), next.global);
    return { status: "done", project: true };
  }
  return live.cue(
    request as Request,
    "agent",
    replace === undefined ? undefined : checkId(replace),
  );
};

export const liveTools = (bindings: WebMCPBindings, prefix: string): WebMCPTool[] => {
  const session = bindings.live;
  const live = () => {
    if (!session) throw new Error("Live is unavailable here");
    return session;
  };
  return [
    {
      name: prefix + "liveBin",
      description:
        "Start Live and list preset names, project sources, test media, additions, saved looks, pads and MIDI notes. Add an image or video by HTTPS or data URL (32 files, 64 MiB total). Preload media at start in seconds, with thumbnail, dimensions and duration. Three decoded slots including live. Assign pad 1–8 a look or media with the same fields as liveCue, or clear it. For camera or screen ask the person to open it in Live. Changes last for this show unless the person keeps them. No disk access.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { enum: ["list", "add", "preload", "assign", "clear"] },
          media,
          start: seconds,
          pad,
          url: { type: "string", maxLength: 93952409 },
          name: { type: "string", maxLength: 128 },
          thumbnails: { type: "boolean" },
          content: {
            type: "object",
            additionalProperties: false,
            required: ["action"],
            properties: { action: { enum: ["look", "media"] }, ...content },
          },
        },
      },
      execute: async (raw) => {
        const input = record(raw);
        const ops = {
          list: ["thumbnails"],
          add: ["name", "url"],
          preload: ["media", "start"],
          assign: ["pad", "content"],
          clear: ["pad"],
        };
        if (
          typeof input.action !== "string" ||
          !Object.prototype.hasOwnProperty.call(ops, input.action)
        )
          throw new Error("Unknown bin action");
        const op = input.action as keyof typeof ops;
        fields(input, ["action", ...ops[op]]);
        if ("thumbnails" in input && typeof input.thumbnails !== "boolean")
          throw new Error("Expected thumbnails flag");
        if (
          op === "add" &&
          (typeof input.url !== "string" ||
            ("name" in input &&
              (typeof input.name !== "string" || !input.name || input.name.length > 128)))
        )
          throw new Error("Expected URL and optional name");
        if (op === "add") mediaURL(input.url);
        if (op === "assign" || op === "clear") {
          if (!slots.includes(input.pad as number)) throw new Error("Invalid pad");
        }
        const start = "start" in input ? input.start : 0;
        if (
          op === "preload" &&
          (typeof input.media !== "string" ||
            typeof start !== "number" ||
            !(start >= 0 && start < 86400))
        )
          throw new Error("Expected media and start seconds");
        const session = live();
        const check = () => {
          bindings.signal?.throwIfAborted();
          if (session.show.agent === "blocked" && (op !== "list" || !session.active()))
            throw new Error("Ask the person to allow agents in Live.");
        };
        check();
        if (op === "assign") {
          const item = readPad(input.content);
          reviewEffect(item.effect);
          if (item.action === "look") requireReview(cueLook(item).steps);
        }
        session.enable();
        const bin = session.bin;
        await session.loading;
        check();
        if (!session.output || bin !== session.bin) throw new Error("Show ended");
        if (op !== "list") session.show = { ...session.show, agent: "playing" };
        if (op === "list") await session.refresh(bindings.signal);
        if (op === "add")
          return {
            media: await session.add(
              input.url as string,
              (input.name as string) ?? "Added media",
              "agent",
            ),
          };
        if (op === "preload") {
          await bin.preload(input.media as string, start as number, true);
          return bin.list(true, start as number).find((i) => i.id === input.media);
        }
        if (op === "assign" || op === "clear")
          session.assign(input.pad as number, op === "clear" ? null : input.content, "agent");
        return {
          media: bin.list(input.thumbnails === true),
          presets: CHAIN_PRESETS.map(({ id, name }) => ({ id, name })),
          saved: savedLooks().map((x) => x.name),
          pads: session.pads,
          notes: session.notes,
        };
      },
    },
    {
      name: prefix + "liveSetlist",
      description:
        "Start Live and list, replace, check or run named sections. Edit or reorder by replacing the whole sections array (up to 128 cues total, 256 KiB). Temporary until kept by a person. Check issues before jump. Each cue plays one bar after the last, starting on the section bar. Use a pad number or a look or media like liveCue. Section BPM is skipped while following MIDI clock. Optional bars (at least cue count) advances to the following section, omitted waits for next. Next starts the first section. Jump takes a one-based section. Navigation defaults to nextBar, or choose inBars with bars or atBar with bar. Returns cue ids to inspect in liveState. Stop cancels remaining setlist cues, holding the picture. Edits stop the current sequence. Code needs personal review in Live.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { enum: ["list", "replace", "check", "next", "previous", "jump", "stop"] },
          section: integer(1, 32),
          when: { enum: ["nextBar", "inBars", "atBar"] },
          bar,
          bars: bar,
          sections: {
            type: "array",
            maxItems: 32,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["name", "cues"],
              properties: {
                name: { type: "string", minLength: 1, maxLength: 64 },
                bpm: properties.bpm,
                bars: integer(1, 1024),
                transition: content.transition,
                effect: content.effect,
                cues: { type: "array", minItems: 1, maxItems: 16, items: choice },
              },
            },
          },
        },
      },
      execute: async (raw) => {
        const input = record(raw);
        const op = input.action;
        if (
          op !== "list" &&
          op !== "check" &&
          op !== "replace" &&
          op !== "next" &&
          op !== "previous" &&
          op !== "jump" &&
          op !== "stop"
        )
          throw new Error("Unknown setlist action");
        const navigation = op === "next" || op === "previous" || op === "jump";
        const when = input.when === undefined ? "nextBar" : input.when;
        if (when !== "nextBar" && when !== "atBar" && when !== "inBars")
          throw new Error("Choose a bar for the section");
        fields(input, [
          "action",
          ...(op === "replace" ? ["sections"] : []),
          ...(op === "jump" ? ["section"] : []),
          ...(navigation
            ? ["when", ...(when === "atBar" ? ["bar"] : when === "inBars" ? ["bars"] : [])]
            : []),
        ]);
        const section = op === "jump" ? checkId(input.section) : 1;
        const count = when === "nextBar" ? 1 : checkId(when === "atBar" ? input.bar : input.bars);
        if (section > 32 || count > 1000000) throw new Error("Invalid section or bar");
        const list = op === "replace" ? readSections(input.sections) : null;
        const session = live();
        const check = () => {
          bindings.signal?.throwIfAborted();
          if (
            session.show.agent === "blocked" &&
            (!session.active() || (op !== "list" && op !== "check"))
          )
            throw new Error("Ask the person to allow agents in Live.");
        };
        check();
        session.enable();
        const bin = session.bin;
        await session.loading;
        check();
        if (!session.output || session.bin !== bin) throw new Error("Show ended");
        if (list) session.editSections(list, "agent");
        if (op === "list" || op === "check" || op === "replace")
          return {
            issues: session.checkSections(),
            warnings: session.sectionWarning ? [session.sectionWarning] : [],
            ...session.setlist,
            ...(op === "list" && {
              sections: session.sections,
              scheduled: session.scheduledSections,
            }),
          };
        const here = session.read().clock.bar;
        return session.section(
          op === "jump" ? section : op,
          "agent",
          when === "atBar" ? count : here + count,
        );
      },
    },
    {
      name: prefix + "livePassage",
      description:
        "Queue 1–32 liveCue changes atomically (128 KiB). Use a new key per passage. Retry identical input with the same key for the original ids (last 64 passages per show). Use liveCue for edits, cancel, project or setup. Use one look and one clip per deck per beat. Stage a destination on an earlier beat than the fader move. Times share one clock reading, equal times run in array order. Put looks before their parameters. Use nextBar then inBars with bars 2, 3 etc. Check liveState by id for runtime failures including late media. Preload first.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["key", "cues"],
        properties: {
          key: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" },
          cues: {
            type: "array",
            minItems: 1,
            maxItems: 32,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["action"],
              properties: passageProperties,
            },
          },
        },
      },
      execute: (raw) => {
        const { key, cues } = fields(raw, ["key", "cues"]);
        if (typeof key !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(key))
          throw new Error("Supply a passage key of 1–64 letters, digits, _ or -");
        if (
          !Array.isArray(cues) ||
          !cues.length ||
          cues.length > 32 ||
          JSON.stringify(cues).length > 131072
        )
          throw new Error("Expected 1–32 cues within 128 KiB");
        return live().passage(
          key,
          cues.map((cue, i) => {
            try {
              const { setup, input } = parseCue(cue);
              if (setup || "id" in input || "project" in input)
                throw new Error("Use liveCue for setup, edits or cancellation");
              return input as Request;
            } catch (error) {
              throw new Error("Cue " + (i + 1) + ": " + (error as Error).message);
            }
          }),
        );
      },
    },
    {
      name: prefix + "liveState",
      description:
        "Read the show clock (device and sync when following MIDI), setlist current and next section and bar, live signals and drivers, output, filters, frame rate, slowest and temporarily skipped filters (null ms means timeout), resource counts, pending cues and last 16 results. Give id for the full request of a queued cue or one of the last 256 results. For setlists only the first six pending cues are shown. Use liveSetlist list for all scheduled ids and bars. Polls omit source code, choice options and large targets. Request a specific cue by id for its full text. Set projection to true for projector surfaces, target size, status and warnings. Set mappings to true to list signal connections and available range targets. Read program since, automatic pool and next bar, LFOs and last four sampled bars of mean levels and peak. decks shows A and B readiness, effects, costs (ms), waiting interval, fader value and move. Set deck A or B to inspect its program. picture returns that deck or output JPEG (160px, refreshed at most 4/s). preview takes a look, pad or preloaded clip like liveCue, applied privately to the current live source or chain (160px JPEG, one at a time, once a second). Start Live with liveBin list first. Read audioAvailable before asking for source audio.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          id,
          preview: choice,
          deck,
          projection: { type: "boolean" },
          mappings: { type: "boolean" },
          picture: { type: "boolean" },
        },
      },
      execute: async (raw = {}) => {
        const input = record(raw);
        if (
          Object.keys(input).some(
            (k) =>
              k !== "projection" &&
              k !== "deck" &&
              k !== "id" &&
              k !== "preview" &&
              k !== "picture" &&
              k !== "mappings",
          ) ||
          ("deck" in input && !deck.enum.includes(input.deck as string)) ||
          ("projection" in input && typeof input.projection !== "boolean") ||
          ("mappings" in input && typeof input.mappings !== "boolean") ||
          ("picture" in input && typeof input.picture !== "boolean")
        )
          throw new Error("Expected optional picture, mappings and id");
        const cueId = "id" in input ? checkId(input.id) : undefined;
        const preview =
          "preview" in input
            ? await live().preview(readChoice(input.preview), input.deck as "A" | "B" | undefined)
            : null;
        const map = input.projection ? live().output?.projection : null;
        return {
          ...(map && {
            projection: {
              surfaces: map.layers,
              target: map.target,
              active: map.active,
              temporary: map.temporary,
              warning: map.warning,
            },
          }),
          ...(preview && { preview }),
          ...live().read(input.picture === true, cueId, input.deck as "A" | "B" | undefined),
          ...(input.mappings
            ? { mappings: live().mappings(input.deck as "A" | "B" | undefined) }
            : {}),
        };
      },
    },
    {
      name: prefix + "liveCue",
      description:
        "Start Live or queue one change. Use describeFilter for Custom shader uniforms and examples. New Program text needs personal approval in Live. Preview with liveState before cueing. Look takes exactly one preset, saved name or filters. Parameter takes index, option, target and optional beats (0–256). Mapping takes operation add/change/remove, index, option and signal, scope chain (default) or filter, optional weight (-2 to 2, default 0.5), muted and normalized. Use liveState with mappings to list them. Mapping starts a show like other cues unless project=true explicitly edits the project now outside a show. Media takes a preloaded media id, optional in/out/start seconds, loop (default true) and speed. Pad triggers pad 1–8. Editor returns to the editor picture. Each accepts transition beats. Rendering means check liveState by id for success or failure. Use livePassage to submit a timeline at once. List names with liveBin list. Starts running at 120 BPM in 4/4 without audio by default. When defaults to now. Start and stop affect only the clock. Tempo uses bpm, meter uses beatsPerBar. Call midi for connected input ids, then midiClock with device to follow one input. Tempo, tap or auto leaves MIDI sync. On stop or cable loss the show keeps tempo. Use liveSetlist for sections. Hold, ramp and pulse need signal and value. Add beats for ramp or pattern for pulse. Release takes signal. Source clock adds a steady pulse, audio uses the open source in Live. Auto follows source tempo only. lfo feeds a signal under holds with shape, beats (period), phase and depth. unlfo holds its current value until release, preserving any existing override. Play mode hold (default) or rotate through pool (look, media or pad objects in order) every 1–256 bars after the queue empties. A skipped choice leaves the current picture up. Blackout, freeze and safe take on. Remember captures the current result as a safe still. Stage looks, media, parameters, mappings, editor or pads with deck A/B (defaults to dominant deck). Wait for decks.B.ready before mixing. Fader value 0=A, 1=B, optional beats 0–16 from when. Manual fader cancels automation. Transition sets default beats and optional effect. Override with transition (beats) and effect on content, effect on fader. Effect object type fade, wipe (angle degrees and softness 0–1), bayer, luma, slide, glitch or custom (shader text vec3 shade(vec2 p) uses src(p) for A, previous(p) for B and u_progress). Exact code requires personal approval. Check warning for fade fallback. Window, fullscreen and midi check browser prerequisites without prompting. Read liveState for results. Use checkProjection to validate surfaces and projection to cue them on the open output (temporary, last on top, [] resets). Read via liveState projection=true. Supply on, source, normalized output corners [x,y] in source TL TR BR BL order, crop [x,y,width,height], edges [left,top,right,bottom] fade widths and mask [] or 3–12 normalized black polygon points local to that surface. Only a person can scan in Live. Respect takeover.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties,
      },
      execute: (raw) => send(live(), raw, bindings),
    },
  ];
};
