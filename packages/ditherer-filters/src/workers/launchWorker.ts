// Published as JavaScript beside the worker entry. Keep the URL static so
// application bundlers can follow the module graph and split lazy imports.
export function launchWorker() {
  return new Worker(new URL("./filterWorker.ts", import.meta.url), { type: "module" });
}
