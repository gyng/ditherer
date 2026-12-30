// Run with node scripts/report-webgpu-presets.mjs [--json].
// Use the app's own preset resolver and worker planner. No adapter, rendering,
// timing or local browser preferences are involved in this report.
import { createServer } from "vite";

const server = await createServer({
  mode: "test",
  logLevel: "error",
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});

try {
  const { CHAIN_PRESETS } = await server.ssrLoadModule("/src/components/ChainList/presets.ts");
  const { resolvePresetFilter } = await server.ssrLoadModule(
    "/src/components/ChainList/randomLook.ts",
  );
  const { serializeOptions } = await server.ssrLoadModule("/src/utils/serializeOptions.ts");
  const { freshFilter } = await server.ssrLoadModule("/src/components/ChainList/pickerDefaults.ts");
  const gpu = "/packages/ditherer-filters/src/gpu/";
  const { planChain } = await server.ssrLoadModule(gpu + "chain.ts");
  const { mixedSpans } = await server.ssrLoadModule(gpu + "route.ts");
  const { supported } = await server.ssrLoadModule(gpu + "registry.ts");
  const { filterList } = await server.ssrLoadModule(
    "/packages/ditherer-filters/src/filters/index.ts",
  );

  const frame = {
    imageData: new ArrayBuffer(0),
    width: 640,
    height: 360,
    linearize: false,
    frameIndex: 0,
    mediaTime: 0,
    playbackTime: 0,
    isAnimating: true,
    hasVideoInput: true,
    stepOutputs: false,
    webglAcceleration: true,
    webgpu: true,
    wasmAcceleration: true,
    convertGrayscale: false,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
    degaussFrame: -2147483648,
  };
  const eligible = (chain) => !!planChain({ ...frame, chain });
  // A named preset of an algorithm can carry different defaults. Report
  // catalog entries separately from the count of distinct implementations.
  const catalog = filterList
    .filter((entry) => entry.category !== "None")
    .map(({ displayName, filter, category }) => {
      const filterName = filter.name;
      const options = serializeOptions(freshFilter(filter, true).options ?? filter.defaults);
      return {
        displayName,
        category,
        filterName,
        supported: supported.has(filterName),
        defaults: eligible([{ id: "0", displayName, filterName, options }]),
      };
    });
  const looks = CHAIN_PRESETS.map((preset) => {
    const chain = preset.filters.map((entry, i) => {
      const resolved = resolvePresetFilter(entry);
      if (!resolved) throw Error(`Unknown filter ${entry.name} in ${preset.name}`);
      return {
        id: String(i),
        displayName: resolved.displayName,
        filterName: resolved.filter.name,
        options: serializeOptions(resolved.filter.options),
        branch: resolved.branch,
        mix: resolved.mix,
      };
    });
    const full = eligible(chain);
    const spans = full ? [] : mixedSpans(chain, frame.linearize, eligible);
    const blockers = new Set();
    const steps = chain.map(({ branch: _branch, mix, ...entry }) => {
      const { filterName, displayName } = entry;
      const standalone = eligible([entry]);
      if (!full && !standalone)
        blockers.add(supported.has(filterName) ? filterName + " (settings)" : filterName);
      if (!full && standalone && mix && !eligible([{ ...entry, mix }]))
        blockers.add("Strength or mask");
      return { displayName, filterName, standalone };
    });
    if (!full && !blockers.size) {
      const withoutBranches = chain.map(({ branch: _branch, ...entry }) => entry);
      blockers.add(eligible(withoutBranches) ? "Branch" : "Chain combination");
    }
    return { name: preset.name, full, spans, steps, blockers: [...blockers] };
  });

  const steps = looks.flatMap((look) => look.steps);
  const dithers = catalog.filter((e) => e.category === "Dithering");
  const dithering = {
    total: dithers.length,
    defaults: dithers.filter((e) => e.defaults).map((e) => e.displayName),
    conditional: dithers.filter((e) => !e.defaults && e.supported).map((e) => e.displayName),
    reference: dithers.filter((e) => !e.supported).map((e) => e.displayName),
  };
  const summary = {
    supported: supported.size,
    catalog: catalog.length,
    catalogWithSupport: catalog.filter((entry) => entry.supported).length,
    catalogDefaults: catalog.filter((entry) => entry.defaults).length,
    looks: looks.length,
    full: looks.filter((look) => look.full).length,
    mixedOnly: looks.filter((look) => look.spans.length).length,
    withAnyStandaloneStep: looks.filter((look) => look.steps.some((step) => step.standalone))
      .length,
    totalSteps: steps.length,
    standaloneSteps: steps.filter((step) => step.standalone).length,
  };
  const gaps = [...new Set(looks.flatMap((look) => look.blockers))]
    .map((reason) => {
      const blocked = looks.filter((look) => look.blockers.includes(reason));
      return {
        reason,
        looks: blocked.length,
        soleBlocker: blocked.filter((look) => look.blockers.length === 1).length,
      };
    })
    .sort(
      (a, b) =>
        b.soleBlocker - a.soleBlocker || b.looks - a.looks || a.reason.localeCompare(b.reason),
    );
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ summary, dithering, gaps, catalog, looks }, null, 2));
  } else {
    console.log(
      "WebGPU planning for opaque 640 × 360 playback before device timing and pixel checks",
    );
    console.log(
      `${summary.supported} implementations, ${summary.catalogWithSupport}/${summary.catalog} picker entries with support, ${summary.catalogDefaults} at defaults`,
    );
    console.log(
      `${summary.full}/${summary.looks} whole looks and ${summary.mixedOnly} additional mixed chains`,
    );
    console.log(
      `${summary.standaloneSteps}/${summary.totalSteps} steps in isolation across ${summary.withAnyStandaloneStep} looks`,
    );
    console.log(
      `Dithering (${dithering.total} entries) — ${dithering.defaults.length} defaults, ${dithering.conditional.length} conditional, ${dithering.reference.length} reference only`,
    );
    console.log("Most frequent gaps, ranked by looks with no other known blocker");
    console.table(gaps.slice(0, 15));
  }
} finally {
  await server.close();
}
