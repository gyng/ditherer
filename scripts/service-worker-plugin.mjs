import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const SOURCE = path.resolve(import.meta.dirname, "../src/pwa/serviceWorker.js");
/** All the app needs to start and work. The other examples are kept once they are opened. */
const EXAMPLES = ["test-assets/video/akiyo.mp4", "test-assets/image/pepper.png"];
const SOURCES = path.resolve(import.meta.dirname, "../src/components");
/** The page asks for these with their version, so that a changed one is never mixed up. */
const VERSIONS = {
  "looks/atlas.webp": "ChainList/lookAtlas.json",
  "looks/filters.webp": "FilterPicker/filterAtlas.json",
};
const addressOf = (file) =>
  VERSIONS[file]
    ? `${file}?${JSON.parse(readFileSync(path.join(SOURCES, VERSIONS[file]), "utf8")).version}`
    : file;
const isKept = (file) =>
  EXAMPLES.includes(file) ||
  file === "index.html" ||
  /^(assets|looks)\/.+(?<!\.map)$/.test(file) ||
  /^(favicon\.svg|icon-\d+\.png|apple-touch-icon\.png|site\.webmanifest)$/.test(file);

/** Writes `sw.js` with the names of the files of a build. */
export const serviceWorker = () => {
  let folder = "";
  return {
    name: "service-worker",
    apply: "build",
    configResolved: ({ root, build }) => {
      folder = path.resolve(root, build.outDir);
    },
    // Last, as it lists what the others wrote.
    closeBundle: {
      order: "post",
      sequential: true,
      handler: () => {
        const files = readdirSync(folder, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) =>
            path
              .relative(folder, path.join(entry.parentPath, entry.name))
              .split(path.sep)
              .join("/"),
          )
          .filter(isKept)
          .sort();
        const source = readFileSync(SOURCE, "utf8");
        const hash = createHash("sha256").update(source);
        for (const file of files) hash.update(file).update(readFileSync(path.join(folder, file)));
        writeFileSync(
          path.join(folder, "sw.js"),
          source
            .replace("__VERSION__", hash.digest("hex").slice(0, 12))
            .replace("__FILES__", JSON.stringify(files.map(addressOf))),
        );
      },
    },
  };
};
