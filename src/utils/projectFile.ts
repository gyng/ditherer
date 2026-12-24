import { strFromU8, strToU8, unzip, zip, type AsyncZippable } from "fflate";
import { assertProject } from "context/shareStateTypes";
import type { Drawing } from "./drawings";

/**
 * A project in one file: a ZIP with the picture or video, the pictures of layers, and
 * `project.json` with the rest. Another device needs nothing else to go on with it.
 */
export const PROJECT_EXTENSION = ".ditherer";
export const isProjectFile = ({ name }: { name: string }) =>
  name.toLowerCase().endsWith(PROJECT_EXTENSION);

const VERSION = 1;
/** What a small file could otherwise unpack to. */
const MOST_BYTES = 1e9;
type Contents = {
  ditherer: number;
  title: string;
  name: string;
  scale: number;
  outputScale: number;
  source: { type: string };
  images: Record<string, string>;
  /** As an undo step has it. */
  project: unknown;
};

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

export const writeProjectFile = async (drawing: Drawing): Promise<Blob> => {
  const { title, name, scale, outputScale, source, images, project } = drawing;
  const contents: Contents = {
    ditherer: VERSION,
    title: title ?? name,
    name,
    scale,
    outputScale,
    source: { type: source.type },
    images: Object.fromEntries(Object.entries(images).map(([id, { type }]) => [id, type])),
    project: JSON.parse(project),
  };
  const files: AsyncZippable = {
    "project.json": strToU8(JSON.stringify(contents)),
    // Pictures and videos are packed already.
    source: [await bytesOf(source), { level: 0 }],
  };
  for (const [id, image] of Object.entries(images))
    files[`images/${id}`] = [await bytesOf(image), { level: 0 }];
  const packed = await new Promise<Uint8Array>((resolve, reject) =>
    zip(files, (error, data) => (error ? reject(error) : resolve(data))),
  );
  return new Blob([new Uint8Array(packed)], { type: "application/zip" });
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const scaleOf = (value: unknown) =>
  typeof value === "number" && value > 0 && value <= 16 ? value : 1;
const textOf = (value: unknown, otherwise: string) =>
  typeof value === "string" && value.trim() ? value.slice(0, 200) : otherwise;
/** Nothing but a picture or a video may come out of a file from someone else. */
const mediaType = (value: unknown) =>
  typeof value === "string" && /^(image|video)\/[\w.+-]+/.test(value) ? value : "image/png";

/** Throws a message for people if it is not a project. */
export const readProjectFile = async (file: File): Promise<Drawing> => {
  const packed = await bytesOf(file);
  let total = 0;
  const files = await new Promise<Record<string, Uint8Array>>((resolve, reject) =>
    unzip(
      packed,
      {
        filter: ({ originalSize }) => {
          total += originalSize;
          return total <= MOST_BYTES;
        },
      },
      (error, data) => (error ? reject(new Error("That project file is damaged")) : resolve(data)),
    ),
  );
  if (total > MOST_BYTES) throw new Error("That project file is too large to open");
  const json = files["project.json"];
  const { source } = files;
  if (!json || !source) throw new Error("That file is not a Ditherer project");
  let contents: unknown;
  try {
    contents = JSON.parse(strFromU8(json));
  } catch {
    throw new Error("That project file is damaged");
  }
  if (!isRecord(contents) || !isRecord(contents.project) || !Array.isArray(contents.project.chain))
    throw new Error("That file is not a Ditherer project");
  if (typeof contents.ditherer === "number" && contents.ditherer > VERSION)
    throw new Error("That project is from a newer version. Reload the app to update it");
  const project = JSON.stringify(contents.project, null, 2);
  // A project of only a picture and layers has no filters, and is fine.
  if (contents.project.chain.length > 0) assertProject(project);
  const types = isRecord(contents.images) ? contents.images : {};
  const images = Object.fromEntries(
    Object.entries(files).flatMap(([path, bytes]) => {
      const id = /^images\/([\w-]+)$/.exec(path)?.[1];
      return id
        ? [[id, new Blob([new Uint8Array(bytes)], { type: mediaType(types[id]) })] as const]
        : [];
    }),
  );
  const name = textOf(contents.name, "Picture");
  return {
    // Another one, as this browser may have the project already and gone on with it.
    id: crypto.randomUUID(),
    saved: Date.now(),
    name,
    title: textOf(contents.title, name),
    href: `${window.location.origin}${window.location.pathname}`,
    project,
    scale: scaleOf(contents.scale),
    outputScale: scaleOf(contents.outputScale),
    source: new Blob([new Uint8Array(source)], {
      type: mediaType(isRecord(contents.source) ? contents.source.type : null),
    }),
    images,
    thumbnail: null,
  };
};

/** Scales that this picture can be drawn at, as a file from someone else can ask for any. */
export const fitScales = (
  { width, height }: { width: number; height: number },
  { scale, outputScale }: Pick<Drawing, "scale" | "outputScale">,
) => {
  const side = Math.max(width, height);
  const fitted = Math.min(scale, Math.max(1, 8192 / side));
  return { scale: fitted, outputScale: Math.min(outputScale, Math.max(1, 8192 / (side * fitted))) };
};

/** Without what a file name cannot have. */
export const fileNameOf = (title: string) =>
  `${title.replace(/[\\/:*?"<>|\p{Cc}\s]+/gu, " ").trim() || "Project"}${PROJECT_EXTENSION}`;
