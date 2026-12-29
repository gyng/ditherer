import { strFromU8, strToU8, unzip, zip, type AsyncZippable } from "fflate";
import { assertProject } from "context/shareStateTypes";
import { readLibrary, type ProjectItem } from "./projectLibrary";
import type { Drawing } from "./drawings";

/**
 * A project in one file: a ZIP with the picture or video, the pictures of layers, and
 * `project.json` with the rest. Another device needs nothing else to go on with it.
 */
export const PROJECT_EXTENSION = ".ditherer";
export const isProjectFile = ({ name }: { name: string }) =>
  name.toLowerCase().endsWith(PROJECT_EXTENSION);

/** One picture is written as the first version was, which has it at the top of the file. */
const VERSION = 2;
/** What a small file could otherwise unpack to. */
const MOST_BYTES = 1e9;
const MOST_PICTURES = 200;
const checkPictureCount = (count: number) => {
  if (count > MOST_PICTURES)
    throw new Error(`A project file can hold at most ${MOST_PICTURES} pictures`);
};
type Contents = {
  name: string;
  scale: number;
  outputScale: number;
  source: { type: string };
  images: Record<string, string>;
  isFrame?: boolean;
  /** As an undo step has it. */
  project: unknown;
};

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** All the pictures of a project, and which of them was open. */
export const writeProjectFile = async (
  drawings: Drawing[],
  open = 0,
  library: ProjectItem[] = [],
): Promise<Blob> => {
  checkPictureCount(drawings.length);
  const total = drawings.reduce(
    (sum, { source, images }) =>
      Object.values(images).reduce((size, image) => size + image.size, sum + source.size),
    0,
  );
  if (total > MOST_BYTES * 0.98) throw new Error("The pictures are too large for one file");
  const files: AsyncZippable = {};
  const pictures: Contents[] = [];
  for (const [index, drawing] of drawings.entries()) {
    const { name, scale, outputScale, source, images, project, thumbnail, isFrame } = drawing;
    const folder = drawings.length > 1 ? `pictures/${index}/` : "";
    pictures.push({
      name,
      scale,
      outputScale,
      source: { type: source.type },
      images: Object.fromEntries(Object.entries(images).map(([id, { type }]) => [id, type])),
      ...(isFrame ? { isFrame } : {}),
      project: JSON.parse(project),
    });
    // Pictures and videos are packed already.
    files[`${folder}source`] = [await bytesOf(source), { level: 0 }];
    if (thumbnail) files[`${folder}thumbnail`] = [await bytesOf(thumbnail), { level: 0 }];
    for (const [id, image] of Object.entries(images))
      files[`${folder}images/${id}`] = [await bytesOf(image), { level: 0 }];
  }
  const [{ title, name }] = drawings;
  const isOne = pictures.length === 1;
  files["project.json"] = strToU8(
    JSON.stringify({
      ditherer: isOne ? 1 : VERSION,
      title: title ?? name,
      ...(library.length ? { library } : {}),
      ...(isOne ? pictures[0] : { open, pictures }),
    }),
  );
  if (total + files["project.json"].length > MOST_BYTES * 0.98)
    throw new Error("This project is too large for one file");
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

const NOT_ONE = "That file is not a Ditherer project";

/** One picture of a file, from what is said about it and the files in its folder. */
const readPicture = (
  contents: unknown,
  files: Record<string, Uint8Array>,
  folder: string,
): Omit<Drawing, "title"> => {
  const source = files[`${folder}source`];
  if (
    !source ||
    !isRecord(contents) ||
    !isRecord(contents.project) ||
    !Array.isArray(contents.project.chain)
  )
    throw new Error(NOT_ONE);
  // Without y the app would treat this as a look and keep the previous picture's layers.
  const saved = contents.project;
  saved.v ??= 2;
  saved.y ??= [];
  if (saved.v !== 2 || !Array.isArray(saved.y)) throw new Error(NOT_ONE);
  const project = JSON.stringify(saved, null, 2);
  if (contents.project.chain.length > 0) assertProject(project);
  const types = isRecord(contents.images) ? contents.images : {};
  const images = Object.fromEntries(
    Object.entries(files).flatMap(([path, bytes]) => {
      const id = path.startsWith(folder)
        ? /^images\/([\w-]+)$/.exec(path.slice(folder.length))?.[1]
        : null;
      return id
        ? [[id, new Blob([new Uint8Array(bytes)], { type: mediaType(types[id]) })] as const]
        : [];
    }),
  );
  const thumbnail = files[`${folder}thumbnail`];
  return {
    // Another one, as this browser may have the project already and gone on with it.
    id: crypto.randomUUID(),
    saved: Date.now(),
    name: textOf(contents.name, "Picture"),
    href: `${window.location.origin}${window.location.pathname}`,
    project,
    scale: scaleOf(contents.scale),
    outputScale: scaleOf(contents.outputScale),
    source: new Blob([new Uint8Array(source)], {
      type: mediaType(isRecord(contents.source) ? contents.source.type : null),
    }),
    images,
    ...(contents.isFrame === true ? { isFrame: true } : {}),
    thumbnail: thumbnail ? new Blob([new Uint8Array(thumbnail)], { type: "image/webp" }) : null,
  };
};

/** Throws a message for people if it is not a project. */
export const readProjectFile = async (
  file: File,
): Promise<{ drawings: Drawing[]; open: number; library: ProjectItem[] }> => {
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
  if (!json) throw new Error(NOT_ONE);
  let contents: unknown;
  try {
    contents = JSON.parse(strFromU8(json));
  } catch {
    throw new Error("That project file is damaged");
  }
  if (!isRecord(contents)) throw new Error(NOT_ONE);
  if (typeof contents.ditherer === "number" && contents.ditherer > VERSION)
    throw new Error("That project is from a newer version. Reload the app to update it");
  const { pictures, open } = contents;
  if (Array.isArray(pictures)) checkPictureCount(pictures.length);
  const read = Array.isArray(pictures)
    ? pictures.map((picture, index) => readPicture(picture, files, `pictures/${index}/`))
    : [readPicture(contents, files, "")];
  if (read.length === 0) throw new Error(NOT_ONE);
  const title = textOf(contents.title, read[0].name);
  const set = crypto.randomUUID();
  return {
    library: await readLibrary(contents.library),
    drawings: read.map((drawing, order) => ({ ...drawing, title, set, order })),
    open: typeof open === "number" && read[open] ? open : 0,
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
