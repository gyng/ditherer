import type { FilterState, NewArea } from "context/filterContextValue";
import { MAX_CHAIN_LENGTH } from "reducers/filters";
import { SHAPES, type Finish } from "utils/bling";
import { TIPS } from "utils/brushes";
import { PATTERNS } from "utils/ditherPattern";
import { endFrames, frameNow, MOST_FPS, MOST_FRAMES, START, startFrames } from "utils/frames";
import { addLayerImage } from "utils/layerImages";
import {
  BLENDS,
  boxOf,
  FONTS,
  hasRoom,
  layerName,
  MAX_LAYERS,
  stacked,
  validLayers,
  type Blend,
  type Layer,
  type AreaLayer,
  type PaintLayer,
} from "utils/layers";
import { cutPicture, reframe, rescale } from "utils/reframe";
import { scaled } from "utils/scaled";
import { MOST_TURNS, NO_SYMMETRY, repeated, type Symmetry } from "utils/symmetry";
import { dataUrlToFile } from "./media";
import type { WebMCPBindings, WebMCPTool } from "./tools";

const TOOLS = ["brush", "pencil", "eraser", "line", "box", "fill", "sticker", "cut", "frame"];
const AREA_TOOLS = ["brush", "eraser"];
/** What a new area begins with, as in the app. */
const FIRST_FILTER = "Pixelate";
const FINISHES = ["glitter", "rainbow"];
const MOST_STROKES = 500;
const MOST_POINTS = 5000;
const MOST_SIDE = 8192;

const HEX = /^#[0-9a-f]{6}$/i;
const COLOR_SCHEMA = { type: "string", description: "Hex, such as #ff3b30." };
const PIXELS = "In pixels of the picture, from its top left.";

const sizeOf = ({ inputImage }: FilterState) => {
  if (!inputImage) throw new Error("No picture is open. Use newCanvas or loadMedia first.");
  return [inputImage.width, inputImage.height] as const;
};

const numberOf = (value: unknown, name: string, min: number, max: number) => {
  if (typeof value !== "number" || !(value >= min && value <= max))
    throw new Error(`${name} must be a number from ${min} to ${max}`);
  return value;
};
const colorOf = (value: unknown, name = "color") => {
  if (typeof value !== "string" || !HEX.test(value))
    throw new Error(`${name} must be a hex color such as #ff3b30`);
  return value.toLowerCase();
};
const oneOf = (value: unknown, name: string, names: string[]) => {
  if (typeof value !== "string" || !names.includes(value))
    throw new Error(`${name} must be one of ${names.join(", ")}`);
  return value;
};

/** The layers from the bottom up, in pixels. */
export const describeLayers = (state: FilterState) => {
  const { layers, inputImage } = state;
  if (!inputImage) return [];
  const { width, height } = inputImage;
  return layers.map((layer) => {
    const box =
      layer.kind === "area" || layer.kind === "paint" ? null : boxOf(layer, width, height);
    return {
      id: layer.id,
      name: layerName(layer, layers),
      kind: layer.kind,
      x: Math.round(layer.x * width),
      y: Math.round(layer.y * height),
      ...(box && {
        width: Math.round(box.width * width),
        height: Math.round(box.height * height),
      }),
      ...(layer.kind === "text" && { text: layer.text, color: layer.color, font: layer.font }),
      ...("strokes" in layer && { strokes: layer.strokes.length }),
      opacity: Math.round((layer.opacity ?? 1) * 100),
      ...(layer.blend && { blend: layer.blend }),
      ...(layer.above && { aboveFilters: true }),
      visible: !layer.hidden,
      ...(layer.frame !== undefined && { frame: layer.frame + 1 }),
    };
  });
};

/** Counted from one, as the app shows them. */
export const describeAnimation = (state: FilterState) =>
  state.animation && { ...state.animation, shown: (frameNow(state) ?? 0) + 1 };

const STROKE_SCHEMA = {
  type: "object",
  required: ["tool"],
  properties: {
    tool: { type: "string", enum: TOOLS },
    points: {
      type: "array",
      items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
      description: `[x, y] pairs. ${PIXELS} A line or box takes its two ends, a fill or sticker one point, a cut the corners of what it takes away, and a frame of stickers around the picture none.`,
    },
    color: COLOR_SCHEMA,
    size: {
      type: "number",
      description: "Width in pixels. A pencil colors whole pixels. A box is an outline.",
    },
    tip: {
      type: "string",
      enum: [...Object.keys(TIPS), "pixel"],
      description:
        "Of a brush or eraser. round if left out. smudge drags the paint that is there. pixel is for an eraser that clears whole pixels.",
    },
    opacity: { type: "number", minimum: 1, maximum: 100, description: "Of a brush, in percent." },
    pressure: {
      type: "array",
      items: { type: "number", minimum: 0, maximum: 1 },
      description: "Of a brush or eraser: one for each point, for lines that swell and taper.",
    },
    load: { type: "number", minimum: 0, maximum: 100, description: "Of oil: paint on the brush." },
    mix: { type: "number", minimum: 0, maximum: 100, description: "Of oil: paint it picks up." },
    density: { type: "number", minimum: 0, maximum: 100, description: "Of spray and chalk." },
    turn: { type: "number", description: "Of a sticker, clockwise in degrees." },
    dither: {
      type: "object",
      description: "Of a pencil: colors only some of the pixels, in a pattern.",
      properties: {
        pattern: { type: "string", enum: Object.keys(PATTERNS) },
        shade: { type: "number", minimum: 0, maximum: 100, description: "Percent of the pixels." },
      },
    },
    finish: { type: "string", enum: FINISHES },
    shape: { type: "string", enum: Object.keys(SHAPES), description: "Of a sticker or frame." },
  },
};

const SYMMETRY_SCHEMA = {
  type: "object",
  description: "Repeats every stroke of the call, around the middle of the picture.",
  properties: {
    across: { type: "boolean", description: "Mirrors left and right." },
    down: { type: "boolean", description: "Mirrors top and bottom." },
    turns: { type: "integer", minimum: 1, maximum: MOST_TURNS, description: "As in a mandala." },
    tile: { type: "boolean", description: "What leaves at one edge comes in at the other." },
  },
};
const readSymmetry = (value: unknown): Symmetry => {
  if (value === undefined) return NO_SYMMETRY;
  if (typeof value !== "object" || value === null) throw new Error("symmetry must be an object");
  const { across, down, turns, tile } = value as Record<string, unknown>;
  return {
    across: across === true,
    down: down === true,
    turns: Math.round(numberOf(turns ?? 1, "symmetry.turns", 1, MOST_TURNS)),
    tile: tile === true,
  };
};

const readStroke = (raw: unknown, at: number, layer: Layer, width: number, height: number) => {
  const stroke = (raw ?? {}) as Record<string, unknown>;
  const where = `strokes[${at}].`;
  const tool = oneOf(stroke.tool, `${where}tool`, layer.kind === "area" ? AREA_TOOLS : TOOLS);
  // It goes around the picture, wherever its layer lies.
  const points = tool === "frame" ? [[0, 0]] : stroke.points;
  if (!Array.isArray(points) || points.length === 0 || points.length > MOST_POINTS)
    throw new Error(`${where}points must have 1 to ${MOST_POINTS} [x, y] pairs`);
  if (/^(line|box)$/.test(tool) && points.length !== 2)
    throw new Error(`${where}points must be the two ends of a ${tool}`);
  if (tool === "cut" && points.length < 3)
    throw new Error(`${where}points must be at least three corners`);
  const shares = points.flatMap((point: unknown, index) => {
    if (!Array.isArray(point) || point.length !== 2)
      throw new Error(`${where}points[${index}] must be [x, y]`);
    const x = numberOf(point[0], `${where}points[${index}][0]`, -4 * width, 4 * width);
    const y = numberOf(point[1], `${where}points[${index}][1]`, -4 * height, 4 * height);
    return [x / width - layer.x, y / height - layer.y];
  });
  const size = numberOf(
    stroke.size ?? (tool === "pencil" ? 1 : Math.max(2, width / 50)),
    `${where}size`,
    0.5,
    width,
  );
  const isBrush = tool === "brush" || tool === "eraser";
  const tips = [...Object.keys(TIPS), ...(tool === "eraser" ? ["pixel"] : [])];
  const tip = isBrush ? oneOf(stroke.tip ?? "round", `${where}tip`, tips) : "round";
  const { pressure } = stroke;
  if (
    isBrush &&
    pressure !== undefined &&
    (!Array.isArray(pressure) || pressure.length !== points.length)
  )
    throw new Error(`${where}pressure must have one number for each point`);
  const percent = (name: string) =>
    tool === "brush" && stroke[name] !== undefined
      ? { [name]: numberOf(stroke[name], `${where}${name}`, 0, 100) / 100 }
      : {};
  // The name of a pattern alone will do.
  const dither = (
    typeof stroke.dither === "string" ? { pattern: stroke.dither } : stroke.dither
  ) as { pattern?: unknown; shade?: unknown } | undefined;
  return {
    kind: tool,
    color: colorOf(stroke.color ?? "#000000", `${where}color`),
    size: size / width,
    points: shares,
    // The same numbers give the same picture.
    seed: at + 1,
    ...(tool === "pencil" || tool === "cut" || tip === "pixel" ? { grid: [width, height] } : {}),
    ...(tool === "pencil" && dither
      ? {
          dither: {
            pattern: oneOf(
              dither.pattern ?? "bayer",
              `${where}dither.pattern`,
              Object.keys(PATTERNS),
            ),
            amount: numberOf(dither.shade ?? 50, `${where}dither.shade`, 0, 100) / 100,
          },
        }
      : {}),
    ...(tip === "round" || tip === "pixel" ? {} : { tip }),
    ...(isBrush && Array.isArray(pressure)
      ? {
          pressure: pressure.map((one, index) => numberOf(one, `${where}pressure[${index}]`, 0, 1)),
        }
      : {}),
    ...percent("load"),
    ...percent("mix"),
    ...percent("density"),
    ...(tool === "brush" && stroke.opacity !== undefined
      ? { opacity: numberOf(stroke.opacity, `${where}opacity`, 1, 100) / 100 }
      : {}),
    ...(tool === "fill" ? { at: [layer.x, layer.y] } : {}),
    ...(tool === "sticker" && stroke.turn !== undefined
      ? { turn: (numberOf(stroke.turn, `${where}turn`, -360, 360) * Math.PI) / 180 }
      : {}),
    ...(tool === "sticker" || tool === "frame"
      ? { shape: oneOf(stroke.shape ?? "star", `${where}shape`, Object.keys(SHAPES)) }
      : {}),
    ...(stroke.finish !== undefined
      ? { finish: oneOf(stroke.finish, `${where}finish`, FINISHES) }
      : {}),
  };
};

const findLayer = (layers: Layer[], id: unknown) => {
  const found = layers.find((layer) => layer.id === id);
  if (!found)
    throw new Error(`No layer has the id "${String(id)}". getCurrentChain lists the layers.`);
  return found;
};

export const drawingTools = (bindings: WebMCPBindings, prefix: string): WebMCPTool[] => {
  /** One undo step, and back once it shows. */
  const apply = async (
    layers: Layer[],
    id?: string,
    /** The frame to show with it. */
    frame = bindings.getState().frame,
    animation = bindings.getState().animation,
    newArea?: NewArea,
  ) => {
    const previous = bindings.getState();
    bindings.signal?.throwIfAborted();
    if (newArea) bindings.getActions().setLayers(stacked(layers), false, newArea);
    else if (animation || previous.animation)
      bindings.getActions().setAnimation(animation, stacked(layers), frame);
    else bindings.getActions().setLayers(stacked(layers));
    const rendered = await bindings.waitForResult?.(previous, bindings.signal);
    return {
      ...(id && { layer: id }),
      layers: describeLayers(bindings.getState()),
      rendered: rendered ?? false,
    };
  };
  const checkRoom = (layers: Layer[], frame: number | null) => {
    if (!hasRoom(layers, frame))
      throw new Error(`There are ${MAX_LAYERS} layers already. Remove one with setLayer first.`);
  };
  /** From the number an agent gives. Null if the drawing has no frames. */
  const frameOf = ({ animation, frame, video }: FilterState, value: unknown) => {
    // Over a video the time chooses the frame, so what is drawn is on every one.
    if (value === undefined) return animation && !video ? frame : null;
    if (!animation) throw new Error("There are no frames yet. Start them with setFrames.");
    return Math.round(numberOf(value, "frame", 1, animation.frames)) - 1;
  };
  return [
    {
      name: `${prefix}newCanvas`,
      title: "Start an empty picture",
      description:
        "Open an empty picture to draw on, in place of the one that is open. What was drawn on that stays in Projects. Small sizes such as 64 by 64 suit pixel art.",
      inputSchema: {
        type: "object",
        required: ["width", "height"],
        properties: {
          width: { type: "integer", minimum: 1, maximum: MOST_SIDE },
          height: { type: "integer", minimum: 1, maximum: MOST_SIDE },
          color: { ...COLOR_SCHEMA, description: "Of the paper, in hex. Clear if left out." },
        },
      },
      execute: async (rawArgs) => {
        const args = (rawArgs || {}) as Record<string, unknown>;
        const width = Math.round(numberOf(args.width, "width", 1, MOST_SIDE));
        const height = Math.round(numberOf(args.height, "height", 1, MOST_SIDE));
        const color = args.color === undefined ? null : colorOf(args.color);
        if (!bindings.newCanvas) throw new Error("A new canvas cannot be opened here");
        const { inputImage, outputImage, video } = bindings.getState();
        bindings.newCanvas({ width, height, color });
        await bindings.waitForMediaReady?.({ inputImage, outputImage, video }, bindings.signal);
        return { width, height };
      },
    },
    {
      name: `${prefix}draw`,
      title: "Draw strokes",
      description:
        'Paint on the picture: brushes, pencil, eraser, lines, boxes, fills, stickers and cuts. Send many strokes in one call, as each call is one undo step. The filters apply to what is drawn. With the layer "newArea" the brush marks where other filters apply, which setChain then sets. Look at the result with preview.',
      inputSchema: {
        type: "object",
        required: ["strokes"],
        properties: {
          strokes: { type: "array", minItems: 1, maxItems: MOST_STROKES, items: STROKE_SCHEMA },
          layer: {
            type: "string",
            description:
              'Id of a paint layer or filter area, "new" for a paint layer on top, or "newArea" for a filter area. The topmost paint layer if left out.',
          },
          symmetry: SYMMETRY_SCHEMA,
          frame: {
            type: "integer",
            minimum: 1,
            description: "Of an animation. The one that shows if left out.",
          },
        },
      },
      execute: async (rawArgs) => {
        const args = (rawArgs || {}) as {
          strokes?: unknown;
          layer?: unknown;
          frame?: unknown;
          symmetry?: unknown;
        };
        const state = bindings.getState();
        const frame = frameOf(state, args.frame);
        const [width, height] = sizeOf(state);
        const { strokes } = args;
        if (!Array.isArray(strokes) || strokes.length === 0 || strokes.length > MOST_STROKES)
          throw new Error(`strokes must list 1 to ${MOST_STROKES} strokes`);
        const { layers } = state;
        const symmetry = readSymmetry(args.symmetry);
        const takesPaint = (layer: Layer): layer is PaintLayer | AreaLayer =>
          layer.kind === "paint" || layer.kind === "area";
        const isArea = args.layer === "newArea";
        const target =
          args.layer === undefined
            ? [...layers]
                .reverse()
                .filter((layer): layer is PaintLayer => layer.kind === "paint")
                .find((layer) => layer.frame === (frame ?? undefined))
            : args.layer === "new" || isArea
              ? undefined
              : findLayer(layers, args.layer);
        if (target && !takesPaint(target))
          throw new Error('That layer takes no paint. Give the id of a paint layer, or "new".');
        const first = isArea
          ? bindings.getFilterList().find(({ displayName }) => displayName === FIRST_FILTER)
          : undefined;
        if (isArea && (!first || state.chain.length >= MAX_CHAIN_LENGTH))
          throw new Error(`There are ${MAX_CHAIN_LENGTH} filters already, and an area needs one`);
        const isNew = !target;
        if (isNew) checkRoom(layers, frame);
        const home: PaintLayer | AreaLayer = target ?? {
          id: crypto.randomUUID(),
          kind: isArea ? "area" : "paint",
          x: 0,
          y: 0,
          strokes: [],
          ...(frame === null || isArea ? {} : { frame }),
        };
        const read = strokes.map((stroke, index) => readStroke(stroke, index, home, width, height));
        const [checked] = validLayers([{ ...home, strokes: read }]) as PaintLayer[];
        const added = checked.strokes.flatMap((stroke) =>
          stroke.kind === "frame" ? [stroke] : repeated(stroke, home, symmetry, width / height),
        );
        if (added.length > MOST_STROKES)
          throw new Error(
            `With symmetry that makes ${added.length} strokes, and ${MOST_STROKES} is the most in one call`,
          );
        // The ones before stay the same objects, as those are painted already.
        const next = { ...home, strokes: [...home.strokes, ...added] };
        return apply(
          isNew ? [...layers, next] : layers.map((layer) => (layer.id === next.id ? next : layer)),
          next.id,
          // One that was named may be on another.
          next.frame ?? frame ?? undefined,
          undefined,
          first && { id: next.id, displayName: FIRST_FILTER, filter: first.filter },
        );
      },
    },
    {
      name: `${prefix}setLayer`,
      title: "Add or change a layer",
      description:
        "Add text or a picture as a layer, or move, resize, turn, hide, reorder or remove the layer with an id. Only what is given changes. Paint goes on layers with draw.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "Of the layer to change. A new one if left out." },
          text: { type: "string" },
          font: { type: "string", enum: Object.keys(FONTS) },
          color: COLOR_SCHEMA,
          fontSize: { type: "number", description: "Height of the letters in pixels." },
          url: { type: "string", description: "A picture to add." },
          dataUrl: { type: "string", description: "A picture to add, as a base64 data URL." },
          x: { type: "number", description: `Left side. ${PIXELS}` },
          y: { type: "number", description: `Top. ${PIXELS}` },
          width: { type: "number", description: "Of a picture, in pixels." },
          height: { type: "number", description: "Of a picture. Keeps its shape if left out." },
          turn: { type: "number", description: "Of a picture, clockwise in degrees." },
          flip: { type: "boolean", description: "Of a picture: swaps left and right." },
          finish: { type: "string", enum: ["plain", ...FINISHES], description: "Of text." },
          opacity: { type: "number", minimum: 0, maximum: 100, description: "Percent." },
          blend: { type: "string", enum: ["normal", ...Object.keys(BLENDS)] },
          aboveFilters: {
            type: "boolean",
            description: "Draws the layer on the result, so that no filter changes it.",
          },
          visible: { type: "boolean" },
          frame: {
            type: "integer",
            minimum: 0,
            description: "Of an animation: the only frame it is on, or 0 for every one.",
          },
          position: { type: "integer", minimum: 0, description: "0 is the bottom." },
          remove: { type: "boolean", description: "Takes the layer away." },
        },
      },
      execute: async (rawArgs) => {
        const args = (rawArgs || {}) as Record<string, unknown>;
        const state = bindings.getState();
        const [width, height] = sizeOf(state);
        const known = args.id === undefined ? null : findLayer(state.layers, args.id);
        if (args.remove) {
          if (!known) throw new Error("Give the id of the layer to remove");
          return apply(state.layers.filter(({ id }) => id !== known.id));
        }
        const base = { id: crypto.randomUUID(), x: 0.1, y: 0.1 };
        let layer: Layer;
        if (known) layer = { ...known };
        else {
          checkRoom(state.layers, frameOf(state, undefined));
          const source = args.url ?? args.dataUrl;
          if ((source === undefined) === (args.text === undefined))
            throw new Error("A new layer needs either text, or a url or dataUrl of a picture");
          if (source === undefined && !String(args.text).trim()) throw new Error("text is empty");
          if (source === undefined)
            layer = { ...base, kind: "text", text: "", color: "#000000", size: 0.12, font: "sans" };
          else {
            let file: Blob;
            if (args.url !== undefined) {
              const response = await fetch(String(args.url), { signal: bindings.signal ?? null });
              if (!response.ok) throw new Error(`Failed to fetch the picture: ${response.status}`);
              file = await response.blob();
            } else file = dataUrlToFile(String(args.dataUrl), "layer");
            bindings.signal?.throwIfAborted();
            const added = await addLayerImage(file, () => {
              if (bindings.signal?.aborted) return false;
              const now = bindings.getState();
              return (
                (now.video ?? now.inputImage) === (state.video ?? state.inputImage) &&
                now.layers === state.layers &&
                now.animation === state.animation
              );
            });
            const wide = Math.min(1, added.width / width);
            layer = {
              ...base,
              x: 0,
              y: 0,
              kind: "image",
              image: added.id,
              size: wide,
              ratio: added.height / added.width,
              ...(Math.max(added.width, added.height) <= 128 ? { sharp: true } : {}),
            };
          }
        }
        const only = (name: string, kind: Layer["kind"]) => {
          if (layer.kind !== kind)
            throw new Error(`${name} is for ${kind === "text" ? "text" : "picture"} layers`);
        };
        if (args.x !== undefined) layer.x = numberOf(args.x, "x", -4 * width, 4 * width) / width;
        if (args.y !== undefined) layer.y = numberOf(args.y, "y", -4 * height, 4 * height) / height;
        if (args.opacity !== undefined)
          layer.opacity = numberOf(args.opacity, "opacity", 0, 100) / 100;
        if (args.visible !== undefined) layer.hidden = !args.visible;
        if (args.blend !== undefined) {
          const blend = oneOf(args.blend, "blend", ["normal", ...Object.keys(BLENDS)]);
          if (blend === "normal") delete layer.blend;
          else layer.blend = blend as Blend;
        }
        if (args.aboveFilters !== undefined) {
          if (layer.kind === "area") throw new Error("A filter area cannot lie above the filters");
          if (args.aboveFilters) layer.above = true;
          else delete layer.above;
        }
        for (const name of ["text", "font", "color", "fontSize", "finish"])
          if (args[name] !== undefined) only(name, "text");
        for (const name of ["width", "height", "turn", "flip"])
          if (args[name] !== undefined) only(name, "image");
        if (layer.kind === "text") {
          if (args.text !== undefined) layer.text = String(args.text).slice(0, 2000);
          if (args.font !== undefined)
            layer.font = oneOf(args.font, "font", Object.keys(FONTS)) as typeof layer.font;
          if (args.color !== undefined) layer.color = colorOf(args.color);
          if (args.finish !== undefined) {
            const finish = oneOf(args.finish, "finish", ["plain", ...FINISHES]);
            if (finish === "plain") delete layer.finish;
            else layer.finish = finish as Finish;
          }
          if (args.fontSize !== undefined)
            layer.size = numberOf(args.fontSize, "fontSize", 1, width) / width;
        }
        if (layer.kind === "image") {
          if (args.flip !== undefined) layer.flip = Boolean(args.flip);
          if (args.width !== undefined)
            layer.size = numberOf(args.width, "width", 1, 8 * width) / width;
          if (args.height !== undefined)
            layer.ratio = numberOf(args.height, "height", 1, 8 * height) / (layer.size * width);
          if (args.turn !== undefined)
            layer.turn = (numberOf(args.turn, "turn", -360, 360) * Math.PI) / 180;
        }
        if (args.frame !== undefined) {
          if (args.frame === 0) delete layer.frame;
          else if (layer.kind === "area") throw new Error("A filter area is on every frame");
          else layer.frame = frameOf(state, args.frame) ?? 0;
        }
        const layers = known
          ? state.layers.map((one) => (one.id === layer.id ? layer : one))
          : [...state.layers, layer];
        if (args.position !== undefined) {
          const place = numberOf(args.position, "position", 0, layers.length - 1);
          layers.splice(layers.indexOf(layer), 1);
          layers.splice(Math.round(place), 0, layer);
        }
        return apply(layers, layer.id, layer.frame);
      },
    },
    {
      name: `${prefix}mapGamut`,
      title: "Map wide gamut to sRGB",
      description:
        "Compress out-of-gamut colors on the original still before filtering. Changes the source only if needed, preserving layers. One undo step.",
      inputSchema: {
        type: "object",
        properties: { keepHue: { type: "boolean", description: "Use OKLab hue preservation" } },
      },
      execute: async (args) => {
        if (!bindings.mapGamut) throw new Error("Mapping unavailable");
        const previous = bindings.getState();
        const result = await bindings.mapGamut(
          () => {
            bindings.signal?.throwIfAborted();
            if (bindings.live?.active()) throw new Error("Live is active");
          },
          (args as { keepHue?: boolean })?.keepHue === true,
        );
        if (result.count) await bindings.waitForMediaReady?.(previous, bindings.signal);
        return result;
      },
    },
    {
      name: `${prefix}resizePicture`,
      title: "Crop, extend or scale the picture",
      description:
        "Cut a part out of the still picture that is open, extend it, or scale it. What is drawn goes along. One undo step.",
      inputSchema: {
        type: "object",
        required: ["mode", "width", "height"],
        properties: {
          mode: { type: "string", enum: ["crop", "scale"] },
          preserveLines: {
            type: "boolean",
            description: "Boost fine, high-contrast lines when reducing image dimensions.",
          },
          width: { type: "integer", minimum: 1, maximum: MOST_SIDE },
          height: { type: "integer", minimum: 1, maximum: MOST_SIDE },
          x: {
            type: "integer",
            description: "Of a crop: its left side. Below 0 it reaches beyond the picture.",
          },
          y: { type: "integer", description: "Of a crop: its top." },
          color: { ...COLOR_SCHEMA, description: "Of new parts, in hex. Clear if left out." },
        },
      },
      execute: async (rawArgs) => {
        const args = (rawArgs || {}) as Record<string, unknown>;
        const { inputImage, outputImage, video, layers } = bindings.getState();
        const mode = oneOf(args.mode, "mode", ["crop", "scale"]);
        const width = Math.round(numberOf(args.width, "width", 1, MOST_SIDE));
        const height = Math.round(numberOf(args.height, "height", 1, MOST_SIDE));
        const left = Math.round(numberOf(args.x ?? 0, "x", -MOST_SIDE, MOST_SIDE));
        const top = Math.round(numberOf(args.y ?? 0, "y", -MOST_SIDE, MOST_SIDE));
        const color = args.color === undefined ? null : colorOf(args.color);
        if (!inputImage) throw new Error("No picture is open. Use newCanvas or loadMedia first.");
        if (video) throw new Error("Only a still picture can be cropped or scaled, not a video");
        if (!bindings.replacePicture) throw new Error("The picture cannot be changed here");
        const from = { width: inputImage.width, height: inputImage.height };
        const to = { left, top, width, height };
        if (mode === "scale")
          bindings.replacePicture(
            scaled(inputImage, width, height, args.preserveLines === true),
            rescale(layers, from, to),
          );
        else bindings.replacePicture(cutPicture(inputImage, to, color), reframe(layers, from, to));
        await bindings.waitForMediaReady?.({ inputImage, outputImage, video }, bindings.signal);
        return { width, height, layers: describeLayers(bindings.getState()) };
      },
    },
    {
      name: `${prefix}setProject`,
      title: "Work on a project",
      description:
        "A project keeps several pictures, each with its own filters and layers, in this browser. Give a name to start one with what is open, or to open the kept one of that name. While one is open, loadMedia and newCanvas add pictures to it. Without arguments it lists what is kept.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          picture: { type: "integer", minimum: 1, description: "Goes to that picture." },
          close: {
            type: "boolean",
            description: "Leaves the project. It stays kept, and the picture on the screen.",
          },
        },
      },
      // Names can come from files of others.
      annotations: { untrustedContentHint: true },
      execute: async (rawArgs) => {
        const args = (rawArgs || {}) as { name?: unknown; picture?: unknown; close?: unknown };
        const { projects } = bindings;
        if (!projects) throw new Error("Projects cannot be used here");
        const go = async (id: string) => {
          const { inputImage, outputImage, video } = bindings.getState();
          bindings.signal?.throwIfAborted();
          if (!(await projects.open(id, bindings.signal)))
            throw new Error("That picture could not be opened");
          await bindings.waitForMediaReady?.({ inputImage, outputImage, video }, bindings.signal);
        };
        if (args.close) await projects.close();
        else if (args.name !== undefined) {
          const name = typeof args.name === "string" ? args.name.trim() : "";
          if (!name) throw new Error("name is empty");
          if ((await projects.current())?.name !== name) {
            const kept = (await projects.list()).find((project) => project.name === name);
            if (kept) await go(kept.first);
            else if (await projects.current())
              throw new Error("Another project is open. Close it first with close.");
            else {
              bindings.signal?.throwIfAborted();
              if (!(await projects.save(name))) throw new Error("There is no room to keep it here");
            }
          }
        }
        if (args.picture !== undefined) {
          const open = await projects.current();
          if (!open) throw new Error("No project is open. Give the name of one.");
          const at = Math.round(numberOf(args.picture, "picture", 1, open.pictures.length)) - 1;
          if (at !== open.shown) await go(open.pictures[at].id);
        }
        const now = await projects.current();
        return {
          open: now && {
            name: now.name,
            pictures: now.pictures.map(({ name }) => name),
            shown: now.shown + 1,
            ...(now.libraryItems ? { libraryItems: now.libraryItems } : {}),
          },
          kept: (await projects.list()).map(({ name, pictures }) => ({ name, pictures })),
        };
      },
    },
    {
      name: `${prefix}setFrames`,
      title: "Animate frame by frame",
      description:
        "Give the drawing frames, set how fast they play, or go to one. The first call makes what is painted the first frame. New frames are added at the end and are empty: draw on them with the frame argument of draw. Exports loop through them.",
      inputSchema: {
        type: "object",
        properties: {
          frames: {
            type: "integer",
            minimum: 1,
            maximum: MOST_FRAMES,
            description: "How many. Fewer than before takes away the last ones.",
          },
          fps: { type: "number", minimum: 1, maximum: MOST_FPS, description: "Frames a second." },
          show: { type: "integer", minimum: 1, description: "The frame to show." },
          stop: { type: "boolean", description: "Keeps only the frame that shows." },
        },
      },
      execute: async (rawArgs) => {
        const args = (rawArgs || {}) as Record<string, unknown>;
        const state = bindings.getState();
        sizeOf(state);
        if (state.video && !args.stop)
          throw new Error(
            "Only a still picture can have frames, not a video. Over a video, stop takes them away.",
          );
        const { animation, layers, frame } = state;
        const result = async (made: Promise<Record<string, unknown>>) => ({
          ...(await made),
          animation: describeAnimation(bindings.getState()),
        });
        if (args.stop) {
          if (!animation) throw new Error("There are no frames to stop");
          return result(apply(endFrames(layers, frameNow(state) ?? frame), undefined, 0, null));
        }
        const next = {
          frames:
            args.frames === undefined
              ? (animation ?? START).frames
              : Math.round(numberOf(args.frames, "frames", 1, MOST_FRAMES)),
          fps:
            args.fps === undefined
              ? (animation ?? START).fps
              : numberOf(args.fps, "fps", 1, MOST_FPS),
        };
        const show =
          args.show === undefined
            ? Math.min(frame, next.frames - 1)
            : Math.round(numberOf(args.show, "show", 1, next.frames)) - 1;
        const kept = (animation ? layers : startFrames(layers)).filter(
          (layer) => layer.frame === undefined || layer.frame < next.frames,
        );
        return result(apply(kept, undefined, show, next));
      },
    },
  ];
};
