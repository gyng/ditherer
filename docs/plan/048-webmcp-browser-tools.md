# 048 - WebMCP browser tools

## Goal

Expose Ditherer's live browser state and core image-processing actions as
discoverable WebMCP tools, make support visible in the interface, and verify
the real tool lifecycle in a WebMCP-enabled Chrome build.

## Requirements

- Prefer the current `document.modelContext` API while retaining a temporary
  `navigator.modelContext` fallback for older experimental Chrome builds.
- Await tool registration, use `AbortSignal` lifecycle cleanup, and surface
  unsupported, registering, ready, partial, and failed states to the UI.
- Keep the tool set focused and non-overlapping: discover filters/presets,
  inspect and mutate the chain, load media, and export image/video output.
- Validate mutation inputs against the current chain and declared filter
  options so agents receive actionable failures rather than silent no-ops.
- Add a compact WebMCP badge beside the footer links with a keyboard-accessible
  tooltip explaining support state and registered tool count.
- Drive tool discovery and at least one read plus one UI-visible mutation in
  Chrome 150 with WebMCP testing enabled.

## Verification

- Unit contracts for current and legacy registration, cleanup, partial failure,
  strict input validation, and representative tool results.
- Browser coverage for unsupported and enabled badge states.
- A real Chrome WebMCP smoke test using `getTools()` and `executeTool()`.
- Typecheck, lint, production build, and diff integrity checks.

## Revision, December 2026

Eleven tools, in `src/webmcp/` (`tools.ts`, `options.ts` for reading and checking values, `media.ts`).

- **Added** `preview` (a chain drawn small, without changing the editor, with its brightness and
  number of colors for agents that cannot see it), `describeFilter`, `updateFilter` and `undo`.
- **Cut** `applyPreset` and `setFilterOption`. `setChain` takes a preset or a list of filters, and
  `updateFilter` takes several options, on or off, and the strength.
- `listFilters` and `listPresets` match words in any order and return 30 at first. Option definitions
  moved out of `getCurrentChain`, which had become long.
- Chrome replaces a thrown error with "Tool execution failed", so tools return `{ error }`, with near
  names or the allowed values, for the agent to correct itself.
- Tools that change the picture return once the result of that change is on screen
  (`outputChain` in the state), so an export right after is never of the chain before.
- The specification does not say whether an agent sees an image that a tool returns. `preview` and
  `exportImage` return data URLs.
