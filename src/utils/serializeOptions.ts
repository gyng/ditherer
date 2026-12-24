import { serializePalette } from "@gyng/ditherer-filters";

/** Options in a form that can be sent to a worker: a palette becomes its name and options. */
export const serializeOptions = (options?: Record<string, unknown>): Record<string, unknown> => {
  const palette = options?.palette as { name?: unknown; getColor?: unknown } | undefined;
  return typeof palette?.name === "string" && typeof palette.getColor === "function"
    ? { ...options, palette: serializePalette(palette as never) }
    : { ...options };
};
