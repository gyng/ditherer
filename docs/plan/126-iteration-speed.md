# 126 — Iteration speed

Make tests and checks faster without weakening them, and split the large `App`
component. Work went in order of time saved.

Measured on one 10-core Mac that other projects were also using, before and after
at a load average of about 20 to 40. At a load of 60 to 130 everything took two to
three times longer, so compare runs made side by side.

| Check                                  | Before     | After        |
| -------------------------------------- | ---------- | ------------ |
| App browser specs, 2 workers           | 538 s      | 159 to 241 s |
| Unit tests                             | 76 s       | 45 s         |
| CPU time, unit tests                   | 225 s      | 198 s        |
| Requests for one fresh page load       | 1,402      | 29           |
| One accessibility check (busy machine) | 1.4 to 4 s | 0.1 to 0.6 s |
| `npm run build`                        | 1.4 s      | 1.4 s        |

## Done

1. **Prebuilt browser suite.** Specs run on a build made once per run
   (`test/e2e/vite.config.mjs`). Coverage stays on the dev server, which gives each
   source file its own URL.
2. **axe runs in the page.** The Playwright wrapper opened a second page for each
   check. The rules and tags are the same.
3. **Fewer fixed sleeps.** Specs wait for a condition or move the page's clock. Two
   remain in the slideshow spec, which check that nothing swaps after it ends. The
   sleeps were only about 8 s of a run, so this is for reliability.
4. **Cheaper unit tests.** The tempo tests use a smaller buffer, 24 files no longer
   start jsdom, and one long control test is now one test per kind of control.
5. **`App` split.** 2,306 lines became 423 plus hooks. Undo and video seeking now
   have unit tests that need no app.
6. **Commands.** `check:quick` and `test:e2e`. Browser coverage runs every spec, and
   merging fails when a spec left no coverage.

## Not done

- **More workers.** Four took 478 s and two took 461 s on a busy machine.
- **Sharing one page between tests.** A fresh prebuilt page is ready in about a
  second, and tests that share state can fail because of each other.
- **Splitting the Rust crate.** It is one 2,199-line file. A clean test build takes
  17 s and a repeat run 0.6 s.
- **Faster type check, lint or build.** Each already takes 1 to 6 s.
- **Turning WebGL off for interface specs.** Not measured.

## Second pass

- **No dormant tests.** 17 pixel tests of filters over time could not run in jsdom.
  They are WebGL checks now (`src/gl-smoke/contracts/temporal.ts`), and showed at
  once that Camera Shake moved the picture by a pixel. The 187 empty placeholders
  in the smoke test are gone, so a skipped unit test means something again.
- **Vitest 5, Vite 8.4, TypeScript 7.1, Biome 2.6.** `useBaseline` is off, because
  it rejects properties that the interface uses on purpose.
- **`FilterContext` split.** 2,128 lines became 1,736. Saving and loading state is in
  `serializeState.ts`, and each filter's kept picture in `useOutputCache.ts`.
- **Tried and dropped:** a canvas-only page in place of jsdom for 59 filter test
  files. They all passed, but took as much CPU time as before (about 250 s).

## Left

- Vite watches files by polling, which costs an idle dev server about 10% of a core.
  It is probably needed only under WSL.
- `npm run test:coverage:gate` has not been run since these changes.
- The first test in `vj-mode.spec.ts` fails on a busy machine, before and after this
  work. It swaps looks every 0.25 s, and the page can stall past the 10 s limit.
