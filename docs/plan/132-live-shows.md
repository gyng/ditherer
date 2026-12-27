# 132: Live shows

Stages 1 and 2 passed coordinator review and Chrome WebMCP checks. The projector continued
playing with the editor frames disabled. The Live and Mixer merge passed review and WebGL checks.

## Stage 3 implementation and checks

Reviewed. Coordinator results were 253 browser tests passed, 15/15 Chrome WebMCP
including a 60 second soak, 6/6 recovery and WebGL passed. A real projector machine
and hours of continuous operation remain untested.

1. Fix the merged panel, unread pad recovery and the seek/edit race. Check all skins and phone accessibility.
2. Exercise loss and restoration on page and worker canvases. Rebuild invalid GPU resources, reject interrupted frames and retry without replacing good pixels.
3. Bound worker and media waits. Measure show filters, skip sustained overruns and probe recovery. Report degradation to the operator and liveState.
4. Run scripted sets in a configurable browser soak and check resource growth. Leave browser runs to the coordinator.

### Stage 3 editor recovery review

1. Reproduce repeated startup and step failures, slow progress, transient crashes and long graphics resets with fake workers and clocks.
2. Give editor and preview workers a deadline per step. Wait for graphics restoration. Retry once, fall back on startup failure and keep known stalls off the UI thread, including export.
3. Check recovery across video frames and edits, and stop retries on disposal.

## WebMCP switch

The same device switch appears in Settings and Live → Setup. Browser checks are in `webmcp.spec.ts` and `modern-ui.spec.ts`.

1. Test one default-on device preference, unsupported hosts, disposal and fresh registration.
2. Revoke old callbacks and cancel unfinished agent work without interrupting the show.
   Keep a person's takeover independent of permission to expose tools.
3. Share the control between Settings and Live. Report the same status in Menu, link to
   keyboard-accessible setup help and verify both routes in the browser suite.

## Live replaces Mixer

1. Test private agent pads and media, explicit adoption, failed reads and large local clips.
2. Keep project mappings and both audio channels compatible with 7889ce2. Share signal and
   clock decisions across sound editing and shows. Only a show owns output and safety resources.
3. Move all Mixer routes to Live and expose validated mapping operations through WebMCP.
   Test saved data, takeover and cleanup. Leave browser verification to the coordinator.

Live is the single docked panel. The former Audio mixer commands and the filter menu open
the Sound tab. The Slideshow Live tab uses the slideshow channel. Opening Live alone
requests no permission. Editing with signals starts no show, output, wake lock or limiter.
Tempo can follow the sound source or a selected MIDI clock. Typing, tapping or a
tempo command takes control. Follow source tempo (`auto`) releases it. The clock
holds the last tempo on source loss.

Read `liveState` with `mappings: true` for targets and connections. Use `liveCue` action
`mapping`, operation `add`, `change` or `remove`, with index, option and signal. Scope defaults
to chain, or use filter. Like other cues this edits the show copy. Only `project: true`
outside a show edits the project immediately. Saved mappings still use the existing format.

The editor runs the show. A separate surface shows only the picture. A person or an external
agent can control it, with or without sound.

## Stages

The coordinator reviews and tests each stage before the next.

1. **Output window.** A second window with only the picture, to put on the projector. The main window
   sends each finished result to it. The projector drives picture scheduling when visible. Blackout, freeze and "back to the safe look"
   act on the output, each on one key and one MIDI pad. Include the independent show clock,
   signals, their panel and WebMCP tools, cue timing and takeover here.
2. **Pads.** A grid of looks and clips. A pad starts by click, key or MIDI note, at once or on the next
   beat or bar. Pads are kept on the device and in a set that can be saved to a file.
   Include the media bin here. List project pictures, added clips and test media. Add URLs and
   data URLs, preload within decoder and memory limits and report thumbnail, dimensions, duration
   and readiness. Cue in/out, loop, speed, position and transition only on a decoded frame.
   Report a late or failed cue and keep playing. Camera and screen need prior opening by a person.
   No agent disk browsing. Keep the project intact.

3. **Staying up.** Reviewed. Recover lost graphics contexts, replace failed workers, skip expensive filters in shows and check resource use over time.

**AI VJ** and slow worker startup passed code review. Rehearse a whole set through WebMCP. Complete look and clip previews,
clocked LFOs and automatic play after the queue. Script silence, late and invalid calls, source loss
and takeover with a fake clock. Each later stage extends this rehearsal and the tools.

A. **VJ kit.** Reviewed. Chrome checks passed for Live, controls, recovery and WebMCP. Program and Custom shader require a person's approval of the exact text in this tab until reload, including agent previews. Bundled examples are trusted. Transform, Strobe and Chroma key join Luma Matte. The GL sweep passed and the filter atlas was regenerated.
B. **Two decks, crossfader and transitions.** Reviewed on M4. Fixes passed Live 13/13, GL including transitions, WebMCP 18/18 and project export 8/8. Projector timings remain open. Includes custom transitions.
C. **Gear.** Reviewed. Live and audio inputs passed 37/37 and WebMCP 19/19. MIDI clock, lights, knobs and setlists.
D. **Mapping.** Reviewed. Pin flat surfaces by hand or align them with a camera. Masks and edge blending apply only on the output. Curved objects remain future work.

**Future idea, outside this plan.** A local helper could bridge Ableton Link, Syphon, Spout or NDI.

## Rules

- The editor stays as simple as it is. All of this lives in one Live panel, opened when wanted.
- What the audience sees never shows a control, a dialog, a cursor or an error.
- Nothing here may slow down the editor while it is off.
- AI as the VJ is a rule for every stage. An external agent can run a complete show through
  a few validated WebMCP tools, including tempo with no sound. Add no model, key or service.
  Only browser gestures or permissions may need a person. Offer the click in Live beforehand
  and return an actionable `{ error }` when needed.
- Mappings read show signals. None, steady beat, microphone, file, shared sound, video and
  MIDI are replaceable feeds. Preserve the clock and overrides through changes or loss.
  Show value and driver. A person, MIDI or agent can hold, ramp over beats, pulse or release
  each metric. Last wins until a person takes over, clearing agent cues and locking it out.
- Every change has a time (now, next beat or bar, in N bars, or at a bar). The app lands
  queued cues, each with an id, editable time and action, cancellation and a readable result.
  After silence finish the queue then hold or follow the selected automatic mode on the clock.
- Cover presets, saved and custom chains, parameters, transitions and lengths, clips, sources,
  pads, decks and crossfader, mappings and LFOs, emergency controls, mapping and setlists as built.
  Read clock, tempo origin, output, queue, bands, frame rate and slow filters cheaply. Offer
  small pictures of the output and prospective looks. Show actions stay out of undo and projects.
- Limit full-frame flashes to three per second by default. Only a person in Live can raise it.

## Stage 1 implementation and checks

1. Test clock arithmetic, signals and cue scheduling across missed frames and tempo changes.
   Editor and show mappings share one signal layer. Audio acquisition stays in audioVizBridge.
2. Copy the final canvas into a clean presentation surface. Keep a safe still and the last
   good result. Test blackout, freeze, transitions, flash limits and teardown.
3. Wire one panel, shortcuts, MIDI input and agent tools to the same session. Test a scripted
   set, permission fallbacks and cleanup. Leave the browser and gear checks to the coordinator.

## Stage 2 implementation and checks

1. Hand picture scheduling to the visible projector. Check for stale callbacks, immediate safety
   cuts during flashing, and learned safety and pad notes on reload.
2. Keep the bin, prepared frames and active look separate from editor state. Check decoding,
   disposal, late and failed cues, beat ramps and cancellation with a scripted agent.
3. Wire the pad grid, device and portable sets, shortcuts and MIDI through the same cue path.
   Exercise a covered editor, set round trip, and live WebMCP calls in coordinator specs.

## Implementation notes

**Output window**

- Every result is drawn to the screen in one layout effect in `components/App/index.tsx`
  (`drawToCanvas(outputCanvasRef.current, ...)`). Copy the canvas there while following the editor.
  `utils/pictureFrames.ts` migrates pending picture callbacks and timers to the visible output
  and back. Without a visible output, show time catches up on the next frame.
- Open it with `window.open` from a click. Where `screen.isExtended` and `getScreenDetails` exist, place
  it on the other screen. Click the output picture for fullscreen.
- Close it with the page, notice when it is closed by hand, pass its key presses on to the shortcuts,
  and keep the screen on with `useStayAwake`.
- The editor dissolve overlays the result. Live mixes completed deck pictures separately. Human blackout, safe recall and freeze bypass the flash limiter on entry.
- The panel is one more entry in `Shell/PanelMenu.tsx`. The places that position its mark on phones
  count the entries (`.panelMark` in `Shell/styles.module.css`).
- New shortcuts go in `utils/shortcuts.ts` with commands of the same id in `Shell/commands.ts`.

- `src/live/show.ts` uses a monotonic clock and one-based bars. The show starts at 120 BPM in
  4/4. A cue time is resolved by the app. Look changes fade over half a beat by default.
  The safe look is a still of the first good result, replaceable during the show.
- `liveCue` queues or edits one cue at a time. `liveState` lists pending cues and reads results
  by id. Both queue and recent result history are bounded at 256. Only the panel can restore
  agent access after takeover. Choose none, clock or audio (the open source in Live).
- Check `test/e2e/live.spec.ts`, `webmcp.spec.ts` and `audio-inputs.spec.ts` on the coordinator.
  Check placement, cursor, fullscreen, wake lock and keys on an actual projector. Check note
  and knob learning, hotplug and release on a controller.

**Pads**

- Live receives note-on through `subscribeShowMidi`. Notes 36–39 default to blackout, freeze,
  safe and takeover. Learn or clear these, sections and pads 1–8 in Setup → MIDI notes. Assignments are unique
  across channels and stay on the device. Note-off and velocity zero do nothing.
- Click or tap a pad, use Alt+1 through Alt+8, or play its note. Launch now, next beat or
  next bar. `liveBin` lists media, saved looks, notes and pads, adds media by URL or data URL,
  preloads and assigns or clears pads. Keep the panel's permission clicks for camera and screen.
- `liveCue` accepts `look` (one preset, saved name or filters), `media`, `pad`, `parameter`
  (zero-based index, option, target and optional ramp beats), and `editor`. Use `@strength`
  for mix percent. Each accepts `when` and optional `transition` beats. Read `liveState` by id
  through pending and rendering to done or failed. A superseded or failed render cannot take
  over output. Without further calls the clock, queued cues and current picture continue.
- Preload video at the requested start second (defaults to in, then zero). Out is exclusive.
  Speed is 0.25–4, looping on and sound off by default. The nearest media cue also requests
  preload. Three decoded slots include the playing picture and open captures. A frame decoded
  after its deadline fails even when the clock catches up later. A missed pad can be retried.
- An agent gets 32 temporary files totaling 64 MiB. Only Keep this set adopts agent changes.
  Restore my pads restores the personal layout. Failed initial reads disable device writes.
  Local files are blobs in a separate IndexedDB database, limited by device storage.
  A .ditherer-live set embeds up to 64 MiB and names files left as local references.
  Reopening those references requires matching device files by id, name and size. Presets and saved looks resolve by name,
  project sources by id in the open project, and captures require opening again.
- Each deck has its own worker and history. Pad looks use up to 1280 pixels on the long side. Return to editor resumes copying the editor result. No project loads or
  history actions run when a cue changes the live picture.

**Staying up**

- The shared GL and CRT canvases use `gl/lifetime.ts` on the page and in each worker.
  Lost frames cannot commit. Restoration resets handles and rebuilds programs on demand.
  The editor asks for a fresh frame. A worker still reporting loss after 3 seconds is replaced.
- A show budgets 1/30 second per filter. Three successive overruns skip the step. A live worker
  has 30 seconds to start. Cold frames allow 5 seconds for input and 10 per step,
  then 1 second per step. A timed-out step skips in a running look. On a pending
  look it fails the cue and leaves the previous picture up.
  Retry after 2, 4, 8, then 16 seconds until affordable. Hide unsuccessful probes.
  The editor chain, undo and exports stay intact. The panel and `liveState.skipped` name the
  affected filters. A null time means a timeout. The audience sees only completed pictures.
- A late clip gets 2 seconds to start or finish seeking while the previous look plays.
  A missing cue fails and a lost live source leaves the last picture up. Preloading has
  a separate 20 second timeout, including a capture whose play request never settles.
- Run `npm run test:e2e:webmcp` for forced context loss, worker replacement, budget recovery
  and an 8 second soak after warmup. For four hours use
  `LIVE_SOAK_SECONDS=14400 npm run test:e2e:webmcp -- -g "Live soak"`.
  Compare each sample with the warmed set. Check page heap and backing storage after GC,
  listeners, timers, video sources, worker count and pooled page and worker textures.
  Also check decoder slots, changing output and release at End show. These counters cannot
  measure native driver memory. Repeat on the projector machine.

## AI VJ rehearsal and implementation

The original public-tool rehearsal led to these changes.

1. Discovery splits presets and bin contents, and the difference between following tempo and playing automatically is unclear. Give the agent the names together and describe the path from preload to show.
2. Each cue needs a separate round trip. A bad last cue or a repeated call can leave a partial or doubled performance. Validate a whole passage against the changing look and clock before accepting it and return its ids.
3. Preview uses the editor source even while a clip is live. Bound still auditions on a separate worker and cache output thumbnails.
4. Pulses cannot sweep a mapping smoothly. Feed beat LFOs into the existing signal layer below manual overrides.
5. The agent cannot tell how long a look has played or how energy is changing. Summarize recent bars and report the next automatic choice. After the queue, hold by default or rotate through an explicit pool. Keep personal and agent ownership separate.
6. Verify a silent set, source loss, retries, failure and takeover with a fake clock and a public-tools browser spec.

### Running a set

- Start with `liveBin` action `list` for names and ids. Preload clips at the desired start.
  Use `liveState` with `picture: true` for the actual output (cached for 250 ms) and
  `preview` with a look, media or pad object for a private still on the current source
  or through the current chain. Both are 160 px JPEGs. Auditions have a separate worker,
  one at a time and at most one per second. They never start playback or acquire a decoder.
- `livePassage` takes a key and 1–32 cues in the format of `liveCue` (128 KiB).
  The last 64 keys per show are safe to retry with the same content. Accept the list
  together after checking dependencies, conflicts and times. Follow each returned id
  through rendering with `liveState`. Readiness and runtime failures still apply per cue.
- In Control signals choose LFO, or use `lfo` and `unlfo`. A sine, triangle, saw or
  square runs from zero to depth. Phase is in cycles, length in beats. Release a
  manual override to hear or see the underlying cycle again. Signal mappings and
  the output flash limit remain in force. Energy reports mean level and bands and
  peak level from samples 100 ms or more apart in the last four sampled bars.
- Play → Automatic play builds an ordered pool from pads and content selected in Media. Use `play` mode `rotate` with `pool` and `every` (bars), or
  `hold` to stop. The first change waits for the queue to finish and the requested
  bar interval. Skip the current choice, empty pads, known slow filters and candidates
  over budget. A failed attempt leaves the picture up until the next interval.
  One spare worker warms the next scheduled look before its bar. Only fresh frames
  reach the output. Automatic trials ignore compilation and reject a step after
  three consecutive overruns. Immediate manual cuts still start on request.
  Takeover and revocation cancel agent rotation, auditions and pending work.
  They hold agent signals and filter ramps at their current values. Removing an
  active LFO also holds its value until released. Personal automatic play continues.
  End show releases show workers and discards unkept agent changes. Personal sets stay on the device.
- Check the AI VJ rehearsal in `webmcp.spec.ts` and phone controls in `live.spec.ts`.

### AI VJ review fixes

1. Reproduce cold shader compilation, sustained overruns and stale cue warnings. Prepare the next scheduled look privately on a worker that can then render it live. Judge automatic choices after compilation using the existing consecutive-overrun budget.
2. Name failed choices, clear stale warnings on a successful cue and check the singular bar label.
3. Test takeover and LFO removal at nonzero values. Hold the instantaneous signal, stop agent parameter ramps and preserve the person's own controls.

### Worker startup review

- Reproduce a delayed script for the first pad, standby and audition. Start loading at
  show entry, allow the editor's startup interval and time each running step separately.
- Check the final paused frame and delayed device reads across End show and Allow agents.

### VJ kit review fixes

1. Reproduce slow first frames separately from script loading. Bound preparation and each cold step, retain warm deadlines, and test that a timed-out pad can play on the next press.
2. Restore code reset through the field label without granting permission to a draft.
3. Trace the Projects menu after a second context closes. Require evidence before changing focus or animation behavior.

## B implementation and checks

1. Compare sequential and parallel full-size renders in a browser probe. Budget the waiting deck from observed frame times.
2. Give each deck independent media, look, history and completed pixels. Route clocked fader moves, takeover and failures through the same session.
3. Mix before output safety. Exercise exact ends, GPU effects and reviewed shader drafts. Keep fade available on failure.
4. Exercise the panel, MIDI, shortcuts, sets, WebMCP passages and soak. Leave real browser timings to the coordinator.

In a dev server console run `await (await import('/src/live/deckProbe.ts')).probe(1280,720,30)`.
Start at 1280×720 and repeat at the projector resolution. Each row times a pair of complete
frames, with the cold pair separate. Compare median and p95 to 33.3 ms. Check the same
looks on the projector with and without a second deck, including output FPS and skipped steps.
The probe excludes display, video decoding and mixing. Repeat with a long two-deck soak
(`LIVE_SOAK_SECONDS=7200 npm run test:e2e:webmcp`).

- Live starts on A. Use Cue pad in Play to prepare the waiting deck privately. Cut, drag, learn a
  MIDI controller or start Auto on the next beat. Hands cancel queued fader moves.
  At a cut the waiting picture stays private even if the live source fails.
- `liveCue` and `livePassage` accept deck A or B on visual actions. Without a deck the
  dominant side wins (B at halfway). Use `liveState` with `deck` and `picture` for a thumbnail.
  After staging B, wait for readiness and send `{action:"fader", value:1, beats:4, when:"nextBar"}`.
  The value is the B share. Timing follows the show clock, including tempo changes and stops.
- Existing numeric `transition` is a length in beats. Optional `effect` names a type
  (fade, wipe, bayer, luma, slide, glitch or custom). The default fade keeps the direct
  canvas path. Explicit effects share one worker with at most one frame in flight.
  Custom shader uses `src(p)`, `previous(p)` for the second input, and `u_progress`.
  Only the bundled texts start approved. Edited or imported text needs personal approval.
  Endpoints bypass the worker. The output flash limiter and safety actions apply after mixing.

### B review and fixes

On a quiet Mac the coordinator saw Live and control-inputs pass 20/20 and WebMCP pass 18/18 including a
60-second soak. The M4 (Metal) probe at 1280×720 measured both looks per frame.

| Preset          | One worker median / p95 (ms) | Two workers median / p95 (ms) |
| --------------- | ---------------------------- | ----------------------------- |
| Gameboy Screen  | 28 / 32                      | 21 / 29                       |
| Amber Terminal  | 33 / 39                      | 36 / 39                       |
| Glass Sculpture | 15 / 17                      | 12 / 14                       |

Keep separate workers. Amber Terminal pairs exceed 33.3 ms, so continue to budget private draws.

1. Exercise luma with both dark and light regions and record failures per transition.
2. Preserve native editor pixels at the endpoints. Pad renders stay at 1280 on the long edge. Cap the extra deck and mix surfaces at 1920 on the long edge and 1920×1080 pixels total. Center both inputs on black at the projector aspect for fades and shaders.
3. For project ZIPs, wait for a committed result belonging to the restored source and settings. Retry lost work, report missing names and test interruption.

### C implementation plan

1. Test a timestamped MIDI clock against jitter, transport, port changes and loss. Follow only the selected input. Keep the show running on its last tempo during silence.
2. Share device access with the editor. Send bounded changes to an explicitly chosen note/CC output, suppress echoes before mapping, and extinguish lights on disconnect or end.
3. Validate named sections and references before play. Schedule their tempo, transitions and pad or look/clip cues on the existing bar queue. Protect personal storage, review code and accept old sets.
4. Add Live controls, shortcuts and agent operations. Exercise fake devices, a scripted set, interruption and teardown. Leave browser and physical checks to the coordinator.

### C gear checks for the coordinator

- Connect MIDI in Live → Setup. Plug in two clock senders at different tempos. BPM must stay put until
  you choose an input under Sound → Clock. In 4/4 try 60, 120 and 174 BPM, quick tempo changes and
  a busy pair of decks. Start should align bar one. Send song position 136 and Continue
  for bar nine, beat three. Stop, silence, unplug and reconnect the selected port. The
  picture and bar clock should coast, with a status. Tap or type BPM to leave sync.
- Use a controller configured for plain notes or CCs, without software MIDI thru. Under
  Setup → Controller lights set its channel, first address, state values and optional ring
  CC, then Apply lights and choose the output. Try empty, assign, queue, play, a missing
  clip, blackout and release. Scrub the crossfader and check for echoes. Disconnect,
  reconnect, then End show. Check zeros on a MIDI monitor before disconnecting the cable.
- Prepare a two-bar section and a manual one. Check references, rehearse with Next,
  Shift+PageUp/Down and Shift+Enter for the selected jump destination. Learn notes for all
  three. Duplicate, reorder, save and reload. Verify review is required for unapproved code.
  Repeat with an agent and take over mid-section. Confirm the stored list survives.
- Run live.spec.ts, audio-inputs.spec.ts and WebMCP, including the scripted setlist.
  Hardware timings, controller-specific colors and long runs still need real equipment.

### D implementation plan

1. Protect MIDI lock through section changes and long runs. Simplify set editing and deck monitoring.
2. Test perspective transforms, camera correspondences and validation. Pin surfaces in the panel and warp only the projector, before safety. Bound GPU resources and keep the flat path unchanged.
3. Add opt-in patterned calibration and local plane fits. Stop capture on all exits. Keep scans local, require explicit display matching and protect personal maps.
4. Exercise set files, agents, hardware probe and GL contracts. Curves would need dense calibration, a mesh with local warps and visibility checks instead of one homography per plane.

### D implementation and projector checks

Reviewed by the coordinator. Section BPM is skipped while following MIDI, including if
sync starts after scheduling. Without Start the first measured pulse phase anchors the
grid. Downbeat moves the anchor. Recheck at fractional BPM after a dropout.

1. Before inviting an audience, open the output, move it to the projector and enter
   fullscreen. Use a grid or a picture with legible text. Verify the flat picture first.
2. In Live → Setup → Projection mapping add a surface. Turn on outlines. Pin the four corners,
   then use arrows and Shift+arrows. Try a fold, Undo, a crop, a black mask and soft
   edges. Duplicate and reorder surfaces. Check deck A and B with moving clips.
3. Save on device. Include the map when saving a set. Resize or move the window and
   check that a mismatch suspends mapping. Confirm alignment on the intended display.
   Browsers expose different screen details, so always check after changing hardware.
4. Fix the camera in place with the full projection in view. Turn the laptop around
   if needed. Choose Camera alignment, select a camera, confirm the patterns and try
   cancelling. Check that the stream stops and the live picture returns. Repeat with
   permission denied, a partially covered surface and a moved camera.
5. Scan again. Read the fit in output pixels. Drag around one plane with at least ten
   dots spread across it. Apply. Select another surface and repeat on a different
   plane from the same scan. Check physical error at the edges as well as the middle.
   Discard the scan. Turn off guides. Try freeze, safe look, blackout and takeover.
6. Run live.spec.ts, audio-inputs.spec.ts, WebMCP and the GL sweep. On the dev server
   compare `await (await import('/src/live/deckProbe.ts')).probe(1280,720,60,0)`
   with 2 and 6 as the last argument, then repeat at 1920×1080. Record renderer,
   median and p95 for both decks and the warp against 33.3 ms. Check a sustained run.

The single WebGL2 pass uses three textures, at most six planes and one polygon of up to
12 points per plane. Mapping uses at most HD pixels. Flat output retains native detail.
Only the operator can show patterns. A stable dark reference, all dots, eight coded
subsets and a repeated reference identify correspondences. The camera stops before
corner editing. The local photo lasts only while the alignment controls are open.
The simulated 1920×1080 tests measured 0.71–0.74 px inlier RMS and up to 5.31 px
grid error under blur, radial distortion, noise, occlusion and 20% outliers.
Real hardware performance, lens error and exposure response still need measuring.

Use `liveState` with `projection:true` for the layout. Use `liveCue` action
`checkProjection` before `projection` with surfaces in draw order. The latter also
works in a passage. An empty list resets to flat. Agent maps are temporary.

### Live panel layout · reviewed

Mapping and tabs passed coordinator review. Chrome WebMCP passed 20/20 and
the WebGL sweep passed 3,548 checks with restoration deferred until after
context loss dispatch. Physical projector and long-run checks remain open.

Keep the monitor, operator, clock reading, warnings and safety keys above four
tabs. Play runs the show, Sound handles tempo and mappings, Media prepares pads
and files, and Setup connects the screen, MIDI and agents. Keep tab contents
mounted so a scan, learn or draft survives navigation. Remember the selection
locally and route the existing audio commands to Sound. Check keyboard control,
touch sizing, contrast and continuity across tab switches.
