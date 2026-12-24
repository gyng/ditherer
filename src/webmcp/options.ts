import { paletteList } from "@gyng/ditherer-filters";
import type { FilterDefinition, FilterOptionDefinition } from "@gyng/ditherer-filters";

const readColor = (optionName: string, value: unknown) => {
  if (Array.isArray(value) && value.length >= 3 && value.every(Number.isFinite)) return value;
  const hex = typeof value === "string" ? /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1] : null;
  if (!hex) throw new Error(`${optionName} must be a color such as "#ff8800" or [255, 136, 0]`);
  const full = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex;
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16));
};

/** An agent only knows a palette's name and options. The filter also needs its functions. */
const readPalette = (optionName: string, value: { name?: unknown; options?: unknown }) => {
  const found = paletteList.find(({ palette }) => palette.name === value.name)?.palette;
  if (!found) {
    const names = paletteList.map(({ palette }) => palette.name).join(", ");
    throw new Error(`${optionName} must name one of these palettes: ${names}`);
  }
  const options = value.options && typeof value.options === "object" ? value.options : {};
  return { ...found, options: { ...found.options, ...options } };
};

export const describeOptionDefinition = (
  definition: FilterOptionDefinition,
): Record<string, unknown> => {
  const result: Record<string, unknown> = {
    type: definition.type,
    label: definition.label,
    description: definition.desc,
    default: definition.default,
  };
  if ("range" in definition) {
    result.range = definition.range;
    result.step = definition.step;
  }
  if ("options" in definition) {
    result.options = definition.options;
  }
  return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined));
};

export const describeOptionValue = (
  value: unknown,
  definition: FilterOptionDefinition | undefined,
): unknown => {
  if (
    definition?.type !== "PALETTE" ||
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return value;
  }

  const palette = value as { name?: unknown; options?: unknown };
  return {
    name: typeof palette.name === "string" ? palette.name : "unknown",
    options: palette.options && typeof palette.options === "object" ? palette.options : {},
  };
};

/** Checks a value an agent gave, and returns it as the filter takes it. */
export const readOptionValue = (
  entry: { displayName: string; filter?: FilterDefinition },
  optionName: string,
  value: unknown,
): unknown => {
  const definitions = entry.filter?.optionTypes || {};
  const definition = definitions[optionName];
  if (!definition) {
    const available = Object.keys(definitions).filter(
      (name) => definitions[name]?.type !== "ACTION",
    );
    throw new Error(
      `Unknown option "${optionName}" for ${entry.displayName}. Available options: ${available.join(", ") || "none"}`,
    );
  }

  switch (definition.type) {
    case "RANGE": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error(`${optionName} must be a finite number`);
      }
      const [min, max] = "range" in definition ? definition.range : [];
      if (typeof min === "number" && typeof max === "number" && (value < min || value > max)) {
        throw new Error(`${optionName} must be between ${min} and ${max}`);
      }
      break;
    }
    case "BOOL":
      if (typeof value !== "boolean") throw new Error(`${optionName} must be a boolean`);
      break;
    case "ENUM": {
      const options =
        "options" in definition
          ? definition.options.flatMap((option) =>
              "options" in option ? option.options : [option],
            )
          : [];
      if (!options.some((option) => Object.is(option.value, value))) {
        throw new Error(
          `${optionName} must be one of: ${options.map((option) => String(option.value)).join(", ")}`,
        );
      }
      break;
    }
    case "STRING":
    case "TEXT":
    case "CURVE":
      if (typeof value !== "string") throw new Error(`${optionName} must be a string`);
      break;
    case "COLOR":
      return readColor(optionName, value);
    case "COLOR_ARRAY":
      if (!Array.isArray(value) || !value.every(Array.isArray)) {
        throw new Error(`${optionName} must be an array of color arrays`);
      }
      break;
    case "PALETTE":
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error(`${optionName} must be a palette object, { name, options }`);
      }
      return readPalette(optionName, value as { name?: unknown; options?: unknown });
    case "ACTION":
    case "THRESHOLD_MAP_PREVIEW":
      throw new Error(`${optionName} is not directly editable`);
    default:
      break;
  }
  return value;
};
