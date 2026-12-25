# 132: Live shows

Status: queued, not started. No code is written yet. Start with stage 1.

Ditherer reacts to sound and has looks, but it cannot be played in front of people yet: the audience
sees the controls, and looks cannot be lined up or started by a pad.

## Stages

Each is reviewed, tested and shipped before the next.

1. **Output window.** A second window with only the picture, to put on the projector. The main window
   draws each result into it, so it needs no second chain. Blackout, freeze and "back to the safe look"
   act on the output, each on one key and one MIDI pad.
2. **Pads.** A grid of looks and clips. A pad starts by click, key or MIDI note, at once or on the next
   beat or bar. Pads are kept on the device and in a set that can be saved to a file.
3. **Staying up.** Lost graphics contexts are restored, a filter over its time budget is skipped, and a
   test runs a show for hours and watches memory.
4. **Two decks and a crossfader.** Two chains run at once. Measure first: if two do not fit in a frame,
   the waiting deck runs at a reduced rate until the fader moves.
5. **Gear.** Tempo from MIDI clock, lights on pads and knobs over MIDI output, LFOs in time with the
   beat as sources in the mixer, and setlists.
6. **Mapping.** Corner pinning, masks and edge blending, applied in the output window only.
7. **Helper app.** Ableton Link and Syphon, Spout or NDI cannot be reached from a web page. A small
   program on the same computer passes them on. Decide its form once 1 to 6 are in use.

## Rules

- The editor stays as simple as it is. All of this lives in one Live panel, opened when wanted.
- What the audience sees never shows a control, a dialog, a cursor or an error.
- Nothing here may slow down the editor while it is off.

## Notes for whoever starts

What is there already: beat detection and tempo by hand or tap, MIDI knobs and faders on settings
(`utils/midi.ts`, `App/useMidiLinks.ts`), a slideshow in fullscreen, and a dithered dissolve between
looks (`Shell/Dissolve.tsx`).

**Output window**

- Every result is drawn to the screen in one layout effect in `components/App/index.tsx`
  (`drawToCanvas(outputCanvasRef.current, ...)`). Copy the canvas to the output window right after it.
- Open it with `window.open` from a click. Where `screen.isExtended` and `getScreenDetails` exist, place
  it on the other screen. Fullscreen needs a click in that window, or Chrome's `fullscreen` popup
  feature together with the window management permission.
- Close it with the page, notice when it is closed by hand, pass its key presses on to the shortcuts,
  and keep the screen on with `useStayAwake`.
- The dissolve is a canvas of its own over the result, so the copy would show hard cuts. The output
  window needs its own transition, which the crossfader of stage 4 can use too.
- The panel is one more entry in `Shell/PanelMenu.tsx`. The places that position its mark on phones
  count the entries (`.panelMark` in `Shell/styles.module.css`).
- New shortcuts go in `utils/shortcuts.ts` with commands of the same id in `Shell/commands.ts`.

**Pads**

- `parseMidiControl` drops notes, so pads need note on and off added there.
- A pad can hold a preset, a saved look, or a chain kept as JSON (`actions.exportState` and
  `importState`). `nextBeat` in `utils/audioVizBridge.ts` waits for a beat, but knows no bars.
- Loading a look adds undo steps. In a show it should not fill the history.

**Staying up**

- Nothing listens for `webglcontextlost`, neither on the page nor in the worker. The context is made in
  `packages/ditherer-filters/src/gl/index.ts`.
- `utils/slowFilterRegistry.ts` only keeps slow filters out of random looks. It never skips one that runs.
