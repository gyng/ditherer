import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import reducer, { initialState } from "reducers/filters";
import type { Drawing } from "utils/drawings";
import { fileNameOf, fitScales, readProjectFile, writeProjectFile } from "utils/projectFile";

const drawing: Drawing = {
  id: "one",
  saved: 1,
  name: "pepper.png",
  title: "My art",
  href: "http://localhost/",
  project: JSON.stringify({ v: 2, chain: [], y: [{ id: "layer", kind: "image" }] }, null, 2),
  scale: 0.5,
  outputScale: 2,
  source: new Blob([new Uint8Array([1, 2, 3])], { type: "video/webm" }),
  images: { "a-1": new Blob([new Uint8Array([4, 5])], { type: "image/png" }) },
  thumbnail: null,
};
const asFile = (blob: Blob | Uint8Array) => new File([blob as BlobPart], "x.ditherer");
const pack = (contents: object) =>
  asFile(
    zipSync({ "project.json": strToU8(JSON.stringify(contents)), source: new Uint8Array([1]) }),
  );
const bytes = async (blob: Blob) => [...new Uint8Array(await blob.arrayBuffer())];

describe("a project file", () => {
  it("has all that is needed to go on, under an id of its own", async () => {
    const { drawings } = await readProjectFile(asFile(await writeProjectFile([drawing])));
    const [read] = drawings;
    expect(read).toMatchObject({
      name: "pepper.png",
      title: "My art",
      project: drawing.project,
      scale: 0.5,
      outputScale: 2,
    });
    expect(read.id).not.toBe(drawing.id);
    expect(read.source.type).toBe("video/webm");
    expect(await bytes(read.source)).toEqual([1, 2, 3]);
    expect(await bytes(read.images["a-1"])).toEqual([4, 5]);
  });

  it("holds several pictures in their order, each with its own work", async () => {
    const second = { ...drawing, id: "two", name: "b.png", scale: 1, images: {} };
    const packed = asFile(await writeProjectFile([drawing, second], 1));
    const { drawings, open } = await readProjectFile(packed);
    expect(open).toBe(1);
    expect(drawings.map(({ name, scale, title }) => [name, scale, title])).toEqual([
      ["pepper.png", 0.5, "My art"],
      ["b.png", 1, "My art"],
    ]);
    expect(new Set(drawings.map(({ set }) => set)).size).toBe(1);
    expect(Object.keys(drawings[0].images)).toEqual(["a-1"]);
    expect(Object.keys(drawings[1].images)).toEqual([]);
  });

  it("refuses what is not one, and says why", async () => {
    const project = { chain: [] };
    await expect(readProjectFile(asFile(new Uint8Array([1, 2])))).rejects.toThrow("damaged");
    await expect(readProjectFile(pack({ some: "zip" }))).rejects.toThrow("not a Ditherer project");
    await expect(readProjectFile(pack({ ditherer: 99, project }))).rejects.toThrow("newer version");
  });

  it("takes only pictures and videos from a file, and sizes that make sense", async () => {
    const {
      drawings: [read],
    } = await readProjectFile(
      pack({ project: { chain: [] }, source: { type: "text/html" }, scale: 1e9 }),
    );
    expect(read.source.type).toBe("image/png");
    expect(read.scale).toBe(1);
  });

  it("is drawn at a size that a browser can still make", () => {
    const large = { width: 2000, height: 1000 };
    expect(fitScales(large, { scale: 2, outputScale: 1 })).toEqual({ scale: 2, outputScale: 1 });
    const { scale, outputScale } = fitScales(large, { scale: 16, outputScale: 16 });
    expect(2000 * scale * outputScale).toBeLessThanOrEqual(8192);
    // One that is larger already is left as it is.
    expect(fitScales({ width: 9000, height: 9 }, { scale: 1, outputScale: 1 }).scale).toBe(1);
  });

  it("is named so that every system takes it", () => {
    expect(fileNameOf('A/B: "C"?')).toBe("A B C.ditherer");
    expect(fileNameOf("//")).toBe("Project.ditherer");
  });
});

it("opens a drawing without filters as a project with a pass-through step", async () => {
  const y = [{ id: "ink", kind: "paint", strokes: [] }];
  const { drawings } = await readProjectFile(pack({ project: { v: 2, chain: [], y } }));
  const loaded = reducer(initialState, {
    type: "LOAD_STATE",
    data: JSON.parse(drawings[0].project),
  });
  expect(loaded.layers).toMatchObject(y);
  expect(loaded.chain.map((entry) => entry.filter.name)).toEqual(["None"]);
});

it("never writes or opens just part of an oversized project", async () => {
  const many = Array.from({ length: 201 }, () => drawing);
  await expect(writeProjectFile(many)).rejects.toThrow("pictures");
  const pictures = many.map(() => ({ project: { v: 2, chain: [] } }));
  await expect(readProjectFile(pack({ pictures }))).rejects.toThrow("pictures");
});

it.each([
  { kind: "image", image: "lost" },
  { kind: "paint", strokes: [{ kind: "stamp", image: "lost", points: [0, 0] }] },
])("recovers the source and intact layers alongside missing pixels", async (layer) => {
  const ink = { id: "ink", kind: "paint", strokes: [] };
  const project = { v: 2, chain: [], y: [layer, ink] };
  const {
    drawings: [read],
  } = await readProjectFile(pack({ project }));
  expect(await bytes(read.source)).toEqual([1]);
  expect(JSON.parse(read.project)).toEqual(project);
  const loaded = reducer(initialState, { type: "LOAD_STATE", data: JSON.parse(read.project) });
  expect(loaded.layers).toMatchObject([layer, ink]);
});

it("keeps a shared library across pictures and rejects layers disguised as looks", async () => {
  const library: import("utils/projectLibrary").ProjectItem[] = [
    { kind: "palette", name: "Ink", colors: [[10, 20, 30, 255]] },
    { kind: "filters", name: "Dots", json: JSON.stringify({ v: 2, chain: [{ n: "Ordered" }] }) },
  ];
  const packed = await writeProjectFile([drawing, drawing], 1, library);
  expect((await readProjectFile(asFile(packed))).library).toEqual(library);
  expect((await readProjectFile(asFile(await writeProjectFile([drawing])))).library).toEqual([]);
  await expect(
    readProjectFile(
      pack({
        ditherer: 1,
        project: { chain: [] },
        library: [
          { ...library[1], json: JSON.stringify({ v: 2, chain: [{ n: "Ordered" }], y: [] }) },
        ],
      }),
    ),
  ).rejects.toThrow(/library/i);
});
