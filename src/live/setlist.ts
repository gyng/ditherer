import { fields, readPad, slots, type Pad } from "./looks";
import { validateEffect, type Effect } from "./fader";
import { cancel, position, submit, type Driver, type Show, type Request } from "./show";
import type { Choice } from "./automation";

export const sectionKey = "ditherer.live.sections";
export type Section = {
  name: string;
  cues: Choice[];
  bpm?: number;
  bars?: number;
  transition?: number;
  effect?: Effect;
};
export function readSections(raw: unknown): Section[] {
  if (!Array.isArray(raw) || raw.length > 32 || JSON.stringify(raw).length > 262144)
    throw new Error("Use up to 32 sections within 256 KiB");
  let total = 0;
  return raw.map((value, i) => {
    const s = fields(value, ["name", "bpm", "transition", "effect", "bars", "cues"]) as Section;
    if (typeof s.name !== "string" || !s.name.trim() || s.name.length > 64)
      throw new Error("Name section " + (i + 1) + " in 1–64 characters");
    if (s.bpm !== undefined && (!Number.isFinite(s.bpm) || s.bpm < 20 || s.bpm > 300))
      throw new Error("Choose 20–300 BPM");
    if (
      s.transition !== undefined &&
      (!Number.isFinite(s.transition) || s.transition < 0 || s.transition > 16)
    )
      throw new Error("Transition must be 0–16 beats");
    if (s.effect !== undefined) validateEffect(s.effect);
    if (
      !Array.isArray(s.cues) ||
      !s.cues.length ||
      s.cues.length > 16 ||
      (total += s.cues.length) > 128
    )
      throw new Error("Use 1–16 cues per section and up to 128 in all");
    if (
      s.bars !== undefined &&
      (!Number.isInteger(s.bars) || s.bars < s.cues.length || s.bars > 1024)
    )
      throw new Error("Allow at least one bar per cue, up to 1024 bars");
    const cues = s.cues.map((cue) => {
      if (cue?.action !== "pad") return readPad(cue, true);
      fields(cue, ["action", "pad"]);
      if (!slots.includes(cue.pad)) throw new Error("Choose pad 1–8");
      return cue;
    });
    return { ...s, cues };
  });
}

export function checkList(
  sections: Section[],
  pads: (Pad | null)[],
  check: (item: Pad, origin: string) => void,
  review: (e: Effect, origin: string) => void,
) {
  const issues: string[] = [];
  sections.forEach((s, i) => {
    const label = i + 1 + " · " + s.name;
    const inspect = (where: string, check: () => void) => {
      try {
        check();
      } catch (error) {
        issues.push(where + " · " + (error instanceof Error ? error.message : String(error)));
      }
    };
    if (s.effect) inspect(label, () => review(s.effect!, label));
    s.cues.forEach((cue, j) => {
      const item = cue.action === "pad" ? pads[cue.pad - 1] : cue;
      const where = label + " · cue " + (j + 1);
      inspect(where, () => {
        if (!item) throw new Error("Empty pad " + ("pad" in cue ? cue.pad : ""));
        if (item.effect) review(item.effect, where);
        check(item, where);
      });
    });
  });
  return issues;
}

export type Run = { driver: Driver; ids: number[]; starts: { index: number; id: number }[] };
export function withoutRun(s: Show, run: Run | null) {
  if (!run) return s;
  const ids = new Set(run.ids);
  for (const c of s.queue) if (ids.has(c.id)) s = cancel(s, c.id, "person");
  return s;
}
// Stage the entire timed passage atomically. The normal queue handles missed
// frames, tempo changes, preroll, rendering results and agent cancellation.
export function queueSections(
  s: Show,
  list: Section[],
  start: number,
  driver: Driver,
  bar: number,
) {
  if (!list[start]) throw new Error("Choose an existing section");
  if (!Number.isInteger(bar) || bar <= position(s).bar || bar > 1000000)
    throw new Error("Choose a future bar");
  const run: Run = { driver, ids: [], starts: [] };
  const add = (r: Request, at: number) => {
    run.ids.push(s.nextId);
    s = submit(s, { ...r, when: "atBar", bar: at }, driver);
  };
  let transition = s.transition;
  for (let i = start; i < list.length; i++) {
    const section = list[i];
    transition = section.transition ?? transition;
    if (section.bpm !== undefined) add({ action: "tempo", bpm: section.bpm, section: true }, bar);
    if (section.transition !== undefined || section.effect)
      add(
        {
          action: "transition",
          beats: transition,
          ...(section.effect && { effect: section.effect }),
        },
        bar,
      );
    run.starts.push({ index: i, id: s.nextId });
    section.cues.forEach((cue, j) =>
      add(
        {
          ...cue,
          ...(section.transition !== undefined && { transition: section.transition }),
          ...(section.effect && { effect: section.effect }),
        },
        bar + j,
      ),
    );
    if (!section.bars) break;
    bar += section.bars;
  }
  return { show: s, run };
}
