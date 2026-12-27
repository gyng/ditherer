export const safetyKeys = ["blackout", "freeze", "safe", "takeover"] as const;
export type Safety = (typeof safetyKeys)[number];
export const noteKeys = [
  ...safetyKeys,
  "nextSection",
  "previousSection",
  "jumpSection",
  "pad1",
  "pad2",
  "pad3",
  "pad4",
  "pad5",
  "pad6",
  "pad7",
  "pad8",
] as const;
export type NoteKey = (typeof noteKeys)[number];
export type Notes = Record<NoteKey, number | null>;
export const noteStorage = "ditherer.live.notes";
const defaults: Notes = {
  nextSection: null,
  previousSection: null,
  jumpSection: null,
  blackout: 36,
  freeze: 37,
  safe: 38,
  takeover: 39,
  pad1: null,
  pad2: null,
  pad3: null,
  pad4: null,
  pad5: null,
  pad6: null,
  pad7: null,
  pad8: null,
};
export function assignNote(notes: Notes, key: NoteKey, note: number | null) {
  const next = { ...notes };
  for (const other of noteKeys) if (notes[other] === note) next[other] = null;
  next[key] = note;
  return next;
}
export function readNotes(json: string | null) {
  if (!json) return defaults;
  try {
    const data = JSON.parse(json);
    let notes = defaults;
    for (const key of noteKeys) {
      const n = data[key];
      if (n === null || (Number.isInteger(n) && n >= 0 && n <= 127))
        notes = assignNote(notes, key, n);
    }
    return notes;
  } catch {
    return defaults;
  }
}
export const noteOn = (data: ArrayLike<number>) =>
  data.length >= 3 && (data[0] & 0xf0) === 0x90 && data[2] > 0 ? data[1] : null;
export function midiAction(data: ArrayLike<number>, notes = defaults) {
  const n = noteOn(data);
  return n === null ? null : (noteKeys.find((key) => notes[key] === n) ?? null);
}
