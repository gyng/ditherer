import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import filterModules from "./src/generated/filter-modules.json" with { type: "json" };

const packageRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // Leave new Worker(new URL(...)) for the consumer's bundler. Running
  // Vite's worker transform here would inline every filter and WebGPU
  // into one copied asset, even on devices where WebGPU is disabled.
  plugins: [
    {
      name: "module-worker-launcher",
      generateBundle() {
        const source = readFileSync(path.join(packageRoot, "src/workers/launchWorker.ts"), "utf8");
        this.emitFile({
          type: "asset",
          fileName: "workers/launchWorker.js",
          source: source.replace("./filterWorker.ts", "./filterWorker.js"),
        });
      },
    },
  ],
  // Worker URLs emitted by the client entry must resolve from the installed
  // package, not from an application's server root.
  base: "./",
  build: {
    target: "es2020",
    outDir: path.join(packageRoot, "dist"),
    emptyOutDir: true,
    sourcemap: true,
    lib: {
      entry: {
        index: path.join(packageRoot, "src/index.ts"),
        catalog: path.join(packageRoot, "src/catalog.ts"),
        lazy: path.join(packageRoot, "src/lazy.ts"),
        client: path.join(packageRoot, "src/client.ts"),
        "workers/filterWorker": path.join(packageRoot, "src/workers/filterWorker.ts"),
        worker: path.join(packageRoot, "src/worker.ts"),
        "wasm-bindings": path.join(packageRoot, "src/wasm-bindings.ts"),
        ...Object.fromEntries(
          filterModules.map((name) => [
            `filters/${name}`,
            path.join(packageRoot, `src/filters/${name}.ts`),
          ]),
        ),
      },
      formats: ["es"],
    },
    rollupOptions: {
      external: ["./launchWorker.js"],
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
