// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  PACKED_APP_CHUNK_BUDGET_BYTES as BUDGET,
  assertPackedAppArtifacts,
  summarizePackedAppArtifacts,
} from "../scripts/packed-app-artifacts.mjs";

describe("packed application artifact validation", () => {
  it("accepts a Ditherer build with the packaged worker and inline WASM payload", () => {
    const files = new Map([
      ["assets/rgba2laba-abc.js", "const wasm = 'data:application/wasm;base64,AGFzbQ=='"],
      ["assets/filterWorker-def.js", 'const renderer=()=>import("./route-123.js")'],
      ["assets/route-123.js", "export function render() {}"],
      ["index.html", "<script type=module src=/assets/rgba2laba-abc.js></script>"],
    ]);

    expect(summarizePackedAppArtifacts(files)).toEqual({
      hasHtmlEntry: true,
      hasWorkerModule: true,
      hasLazyRenderer: true,
      hasWasmPayload: true,
    });
    expect(() => assertPackedAppArtifacts(files)).not.toThrow();
  });

  it("accepts an emitted WASM file and rejects missing package runtime assets", () => {
    const emittedWasm = new Map([
      ["index.html", ""],
      ["assets/filterWorker-def.js", "import(`./route-123.js`)"],
      ["assets/route-123.js", "export function render() {}"],
      ["assets/rgba2laba-abc.wasm", ""],
    ]);
    const missingRuntimeAssets = new Map([
      ["index.html", ""],
      ["assets/index-abc.js", "console.log('app')"],
    ]);

    expect(() => assertPackedAppArtifacts(emittedWasm)).not.toThrow();
    expect(() => assertPackedAppArtifacts(missingRuntimeAssets)).toThrow(
      "packed Ditherer build is missing filter worker module, WASM payload",
    );
  });

  it("rejects a packed application JavaScript chunk above its explicit budget", () => {
    const files = new Map([
      ["index.html", ""],
      ["assets/filterWorker-def.js", "import(`./route-123.js`)"],
      ["assets/route-123.js", "export function render() {}"],
      ["assets/rgba2laba-abc.js", "data:application/wasm;base64,AGFzbQ=="],
      ["assets/index-abc.js", "x".repeat(BUDGET + 1)],
    ]);

    expect(() => assertPackedAppArtifacts(files)).toThrow(
      `packed Ditherer JavaScript chunk assets/index-abc.js is ${BUDGET + 1} bytes (budget ${BUDGET})`,
    );
  });

  it("rejects an eager or missing worker renderer even when another route exists", () => {
    const files = new Map([
      ["index.html", ""],
      ["assets/rgba2laba-abc.wasm", ""],
      ["assets/filterWorker-def.js", 'import "./route-real.js"'],
      ["assets/route-real.js", "export function render() {}"],
    ]);
    expect(() => assertPackedAppArtifacts(files)).toThrow("lazy WebGPU renderer");
    files.set("assets/filterWorker-def.js", 'import("./route-missing.js")');
    expect(() => assertPackedAppArtifacts(files)).toThrow("lazy WebGPU renderer");
  });
});
