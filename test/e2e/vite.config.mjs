import path from "node:path";
import { defineConfig } from "vite";
import baseConfig from "../../vite.config.js";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const port = process.env.PLAYWRIGHT_PORT ?? "4173";

/**
 * Builds the app and the browser test pages once per run. Every test starts
 * with an empty browser cache, which costs about 1,400 requests a page on the
 * dev server and 30 here. Editing source during a run does not disturb it.
 */
export default defineConfig({
  ...baseConfig,
  root: repositoryRoot,
  build: {
    ...baseConfig.build,
    // One per port, so runs side by side do not overwrite each other.
    outDir: path.join(repositoryRoot, `node_modules/.cache/ditherer-e2e/${port}`),
    emptyOutDir: true,
    // Readable stack traces in failures.
    minify: false,
    rolldownOptions: {
      ...baseConfig.build.rolldownOptions,
      input: ["index", "gl-smoke", "nc-parity", "wasm-smoke", "test/e2e/webgpu"].map((page) =>
        path.join(repositoryRoot, `${page}.html`),
      ),
    },
  },
});
