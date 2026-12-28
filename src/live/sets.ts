import { validateEffect, type Effect } from "./fader";
import type { Show } from "./show";
import { readLayout, type Layout } from "./projection";
import { blobToDataUrl, dataUrlToFile } from "@src/webmcp/media";
import { readPad, slots, type Pad, fields } from "./looks";
import { MAX_BYTES, type Addition } from "./media";
import { readSections, type Section } from "./setlist";
export const padKey = "ditherer.live.pads";
export function readPads(raw: unknown) {
  if (!Array.isArray(raw) || raw.length !== slots.length) throw new Error("Expected eight pads");
  return raw.map((item): Pad | null => (item === null ? null : readPad(item, true)));
}
function embedded(files: Addition[]) {
  let left = MAX_BYTES;
  const ids = new Set<string>();
  for (const { id, blob } of files) {
    if (blob.size > left) continue;
    left -= blob.size;
    ids.add(id);
  }
  return ids;
}
export function references(files: Addition[]) {
  const ids = embedded(files);
  return files.filter((f) => !ids.has(f.id)).map((f) => f.name);
}
type Setup = { beatsPerBar: number; transition: number; effect: Effect; bpm?: number };

// Keep clock position, MIDI inputs, show overrides and editable code local.
export const portableSetup = (show: Show): Setup => ({
  beatsPerBar: show.beatsPerBar,
  transition: show.transition,
  effect: show.effect && show.effect.type !== "custom" ? show.effect : { type: "fade" },
  ...(show.tempoFrom === "person" || show.tempoFrom === "tap" ? { bpm: show.bpm } : {}),
});
function readSetup(raw: unknown): Setup {
  const { bpm, beatsPerBar, transition, effect } = fields(raw, [
    "bpm",
    "beatsPerBar",
    "transition",
    "effect",
  ]);
  validateEffect(effect);
  if (
    effect.type === "custom" ||
    typeof beatsPerBar !== "number" ||
    !Number.isInteger(beatsPerBar) ||
    beatsPerBar < 1 ||
    beatsPerBar > 16 ||
    typeof transition !== "number" ||
    !Number.isFinite(transition) ||
    transition < 0 ||
    transition > 16 ||
    (bpm !== undefined &&
      (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm < 20 || bpm > 300))
  )
    throw new Error("Invalid live setup");
  return { beatsPerBar, transition, effect, ...(bpm !== undefined && { bpm }) };
}
export async function pack(
  pads: (Pad | null)[],
  files: Addition[],
  sections: Section[] = [],
  layout: Layout | null = null,
  setup?: Setup,
) {
  const ids = embedded(files);
  const media = await Promise.all(
    files.map(async ({ id, name, blob }) =>
      ids.has(id) ? { id, name, data: await blobToDataUrl(blob) } : { id, name, size: blob.size },
    ),
  );
  return new Blob(
    [
      JSON.stringify({
        ...(layout && { layout }),
        ...(setup && { setup: readSetup(setup) }),
        version: setup ? 5 : layout ? 4 : sections.length ? 3 : ids.size === files.length ? 1 : 2,
        pads,
        media,
        ...((setup || layout || sections.length > 0) && { sections }),
      }),
    ],
    {
      type: "application/json",
    },
  );
}
export async function unpack(file: Blob, local: Addition[] = []) {
  if (file.size > MAX_BYTES * 1.4) throw new Error("Set too large");
  const { version, pads, media, sections, layout, setup } = fields(JSON.parse(await file.text()), [
    "version",
    "pads",
    "media",
    "sections",
    "layout",
    "setup",
  ]);
  if (
    (version !== 1 && version !== 2 && version !== 3 && version !== 4 && version !== 5) ||
    !Array.isArray(media)
  )
    throw new Error("Invalid live set");
  if (version !== 5 && setup !== undefined) throw new Error("Unexpected setup");
  if (version !== 4 && version !== 5 && layout !== undefined)
    throw new Error("Unexpected projection");
  if (version !== 3 && version !== 4 && version !== 5 && sections !== undefined)
    throw new Error("Unexpected sections");
  const list = version === 3 || version === 4 || version === 5 ? readSections(sections) : [];
  const ids = new Set();
  let bytes = 0;
  const files = media.map((entry): Addition => {
    const { id, name, data, size } = fields(entry, ["id", "name", "data", "size"]);
    if (version !== 1 && size !== undefined) {
      const existing = local.find(
        (f) => f.id === id && f.name === name && f.blob.size === size && !f.agent,
      );
      if (!existing || data !== undefined || ids.has(id))
        throw new Error("Missing local reference: " + String(name));
      ids.add(id);
      return existing;
    }
    if (
      typeof id !== "string" ||
      !/^file:[\w-]{1,64}$/.test(id) ||
      ids.has(id) ||
      typeof name !== "string" ||
      name.length > 128 ||
      typeof data !== "string" ||
      !/^data:(image|video)\/[-+.\w]+;base64,/.test(data)
    )
      throw new Error("Invalid set media");
    ids.add(id);
    const blob = dataUrlToFile(data, name);
    bytes += blob.size;
    return { id, name, blob };
  });
  if (bytes > MAX_BYTES) throw new Error("Bin exceeds 64 MiB");
  return {
    pads: readPads(pads),
    files,
    sections: list,
    ...(version === 5 && { setup: readSetup(setup) }),
    ...((version === 4 || (version === 5 && layout !== undefined)) && {
      layout: readLayout(layout),
    }),
  };
}

// Keep blobs away from project storage. One transaction replaces the entire bin.
export function deviceFiles(write?: Addition[]): Promise<Addition[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("ditherer-live", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("bin");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction("bin", write ? "readwrite" : "readonly");
        const store = tx.objectStore("bin");
        const request = write ? store.put(write, "files") : store.get("files");
        tx.oncomplete = () => {
          const files = write ?? request.result;
          if (files === undefined) return resolve([]);
          if (
            !Array.isArray(files) ||
            files.some(
              (file) =>
                !file ||
                !/^file:[\w-]{1,64}$/.test(file.id) ||
                typeof file.name !== "string" ||
                !(file.blob instanceof Blob) ||
                file.agent,
            ) ||
            new Set(files.map((f) => f.id)).size !== files.length
          )
            return reject(new Error("Unreadable device files"));
          resolve(files);
        };
        tx.onabort = () => reject(tx.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}
