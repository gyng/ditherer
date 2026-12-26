/**
 * The pictures of image layers. Layers name them by id, so that an undo step does not hold the
 * pixels. They stay until the page closes, as undo can bring a layer back.
 */
const images = new Map<string, HTMLCanvasElement>();
const listeners = new Set<(id: string) => void>();

/** Larger pictures that are added are made smaller, as they are stored in project files. */
const MOST = 2048;

export const layerImage = (id: string) => images.get(id) ?? null;

const keep = (
  id: string,
  source: CanvasImageSource,
  width: number,
  height: number,
  most = Number.POSITIVE_INFINITY,
) => {
  const scale = Math.min(1, most / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
  images.set(id, canvas);
  for (const listener of listeners) listener(id);
  return canvas;
};

/** Keeps pixels that were taken from the drawing, every one, as they go back on it. */
export const putLayerImage = (canvas: HTMLCanvasElement) => {
  const id = crypto.randomUUID();
  keep(id, canvas, canvas.width, canvas.height);
  return id;
};

/** Reads a picture and gives the id it is kept by. */
export const addLayerImage = async (file: Blob, stillWanted?: () => boolean) => {
  const bitmap = await createImageBitmap(file);
  try {
    if (stillWanted && !stillWanted())
      throw new Error("The drawing changed while the picture was loading");
    const id = crypto.randomUUID();
    const { width, height } = keep(id, bitmap, bitmap.width, bitmap.height, MOST);
    return { id, width, height };
  } finally {
    bitmap.close();
  }
};

/** One that was kept in this browser, under the id it had. */
export const keepLayerImage = async (id: string, blob: Blob) => {
  if (images.has(id)) return;
  const bitmap = await createImageBitmap(blob);
  try {
    keep(id, bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
};

const blobs = new WeakMap<HTMLCanvasElement, Promise<Blob>>();
/** A missing picture is already lost. A failed encode must leave the last good save intact. */
export const layerImageBlob = (id: string) => {
  const canvas = images.get(id);
  if (!canvas) return Promise.resolve(null);
  const cached = blobs.get(canvas);
  if (cached) return cached;
  const blob = new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => {
      if (value) resolve(value);
      else reject(new Error("Could not save the picture of a layer"));
    }, "image/png");
  });
  blobs.set(canvas, blob);
  void blob.catch(() => blobs.delete(canvas));
  return blob;
};

/** Called when a picture of a project has been read, so that it can be drawn. */
export const onLayerImage = (listener: (id: string) => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const writeLayerImages = (ids: string[]) =>
  Object.fromEntries(
    ids.flatMap((id) => {
      const canvas = images.get(id);
      return canvas ? [[id, canvas.toDataURL("image/png")]] : [];
    }),
  );

/** Reads the pictures of a project file. Only pictures inside the file, never links. */
export const readLayerImages = (saved: unknown) => {
  if (typeof saved !== "object" || saved === null) return;
  for (const [id, url] of Object.entries(saved)) {
    if (
      images.has(id) ||
      typeof url !== "string" ||
      !/^data:image\/(png|jpeg|webp);base64,/.test(url)
    )
      continue;
    const image = new Image();
    image.onload = () => keep(id, image, image.naturalWidth, image.naturalHeight);
    image.src = url;
  }
};
