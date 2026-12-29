import {
  archivedFilters,
  BRANCH_BLENDS,
  validBranch,
  validMix,
  type BranchBlend,
  type FilterArea,
  type FilterBranch,
  type FilterDefinition,
  type FilterListEntry,
  type FilterMix,
} from "@gyng/ditherer-filters";
import { CHAIN_PRESETS } from "components/ChainList/presets";
import type { BranchChange } from "reducers/branches";
import { MAX_CHAIN_LENGTH } from "reducers/filters";
import { readOptionValue } from "./options";
export type Step = {
  name: string;
  filter: FilterDefinition;
  enabled: boolean;
  mix: FilterMix | null;
  area?: FilterArea;
  branch?: FilterBranch | undefined;
};

export const readLinearLight = (value: unknown) => {
  if (value !== undefined && typeof value !== "boolean")
    throw new Error("linearLight must be a boolean");
  return value;
};
export const BRANCH_PROPERTIES = {
  linearLight: { type: "boolean", description: "Blend branch strength in linear light." },
  from: {
    enum: ["split", "original"],
    description: "The picture it starts from: where it splits off (default), or the original.",
  },
  blend: { enum: ["normal", ...BRANCH_BLENDS], description: "How it is laid over the chain." },
  strength: { type: "number", minimum: 0, maximum: 100, description: "Percent of it that shows." },
};
export const STEPS_SCHEMA = {
  type: "array",
  maxItems: MAX_CHAIN_LENGTH,
  description: "Filters in the order they run.",
  items: {
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string", description: "Filter name from listFilters." },
      options: {
        type: "object",
        description: "Only what differs from the defaults. See describeFilter.",
      },
      enabled: { type: "boolean" },
      linearLight: { type: "boolean", description: "Blend filter strength in linear light." },
      strength: {
        type: "number",
        minimum: 0,
        maximum: 100,
        description: "Percent. 100 if left out.",
      },
      branch: {
        type: "object",
        required: ["name"],
        description:
          "Puts the filter on a branch, whose result is laid over that of the chain. Give the next filters of the same branch only its name.",
        properties: {
          name: { type: "string" },
          beside: {
            type: "integer",
            minimum: 0,
            description:
              "How many filters of the chain right before it run beside it. 0 if left out: it starts from their result.",
          },
          ...BRANCH_PROPERTIES,
        },
      },
    },
  },
};
export const PRESET_SCHEMA = { type: "string", description: "Preset name from listPresets." };

export const byWords = <T>(list: T[], query: string | undefined, text: (item: T) => string) => {
  const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((item) => {
    const haystack = text(item).toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
};

export const readOptions = (
  entry: { displayName: string; filter?: FilterDefinition },
  options: unknown = {},
) => {
  if (typeof options !== "object" || options === null || Array.isArray(options))
    throw new Error("options must be an object of option names and values");
  return Object.fromEntries(
    Object.entries(options).map(([name, value]) => [name, readOptionValue(entry, name, value)]),
  );
};

export const readStrength = (value: unknown) => {
  if (value === undefined) return 1;
  if (typeof value !== "number" || !(value >= 0 && value <= 100))
    throw new Error("strength must be between 0 and 100");
  return value / 100;
};

export const findFilter = (list: FilterListEntry[], name: unknown) => {
  const wanted = String(name ?? "")
    .trim()
    .toLowerCase();
  const matches = (entry: FilterListEntry) => entry.displayName.toLowerCase() === wanted;
  const found = list.find(matches) ?? archivedFilters.find(matches);
  if (found) return found;
  const near = byWords(list, wanted, (entry) => entry.displayName).slice(0, 5);
  const hint = near.length
    ? `Did you mean ${near.map((entry) => entry.displayName).join(", ")}?`
    : "Use listFilters to find names.";
  throw new Error(`No filter is named "${String(name ?? "")}". ${hint}`);
};

export const readBranchChange = (
  given: Record<string, unknown>,
  current?: FilterMix,
): BranchChange => {
  const { from, blend, strength } = given;
  const linearLight = readLinearLight(given.linearLight);
  if (from !== undefined && from !== "split" && from !== "original")
    throw new Error('A branch starts from "split" or "original"');
  if (blend !== undefined && blend !== "normal" && !BRANCH_BLENDS.includes(blend as BranchBlend))
    throw new Error(`A branch blends as normal, ${BRANCH_BLENDS.join(", ")}`);
  return {
    ...(from !== undefined && { from: from === "original" ? "source" : undefined }),
    ...(blend !== undefined && { blend: blend === "normal" ? undefined : (blend as BranchBlend) }),
    ...((strength !== undefined || linearLight !== undefined) && {
      mix: {
        ...current,
        strength: strength === undefined ? (current?.strength ?? 1) : readStrength(strength),
        ...(linearLight !== undefined && { linearLight }),
      },
    }),
  };
};

export type ChainArgs = { preset?: unknown; filters?: unknown };

export const readSteps = (list: FilterListEntry[], { preset, filters }: ChainArgs): Step[] => {
  if ((preset === undefined) === (filters === undefined))
    throw new Error("Provide exactly one of preset or filters");
  let wanted: unknown = filters;
  if (preset !== undefined) {
    const name = String(preset).trim();
    const found = CHAIN_PRESETS.find((candidate) => candidate.name === name);
    if (!found) throw new Error(`Preset not found: ${name}. Use listPresets to find names.`);
    wanted = found.filters;
  }
  if (!Array.isArray(wanted) || wanted.length === 0 || wanted.length > MAX_CHAIN_LENGTH)
    throw new Error(`filters must list 1 to ${MAX_CHAIN_LENGTH} filters`);
  const branches = new Map<string, FilterBranch>();
  let open = "";
  const branchOf = (value: unknown) => {
    if (value === undefined) {
      open = "";
      return undefined;
    }
    const given = (value ?? {}) as Record<string, unknown>;
    const name = typeof given.name === "string" ? given.name.trim() : "";
    if (!name) throw new Error("A branch needs a name");
    const known = branches.get(name);
    if (known && open !== name)
      throw new Error(`The filters of branch "${name}" must follow each other`);
    open = name;
    if (known) return known;
    if (
      given.beside !== undefined &&
      !(Number.isInteger(given.beside) && Number(given.beside) >= 0)
    )
      throw new Error("beside must be a whole number from 0");
    const branch = validBranch({
      id: crypto.randomUUID(),
      beside: given.beside,
      ...readBranchChange(given),
    })!;
    branches.set(name, branch);
    return branch;
  };
  return wanted.map((raw) => {
    const step = (raw ?? {}) as Record<string, unknown>;
    const entry = findFilter(list, step.name);
    const { filter } = entry;
    // A preset's options are already as the filter takes them.
    const options =
      preset === undefined
        ? readOptions(entry, step.options)
        : (step.options as object | undefined);
    return {
      name: entry.displayName,
      filter: { ...filter, options: { ...(filter.defaults ?? filter.options), ...options } },
      enabled: step.enabled !== false,
      mix: validMix(
        preset === undefined
          ? {
              strength: readStrength(step.strength),
              linearLight: readLinearLight(step.linearLight),
            }
          : (step.mix ?? {}),
      ),
      branch:
        preset === undefined ? branchOf(step.branch) : (step.branch as FilterBranch | undefined),
    } as Step;
  });
};
