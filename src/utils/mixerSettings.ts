import { useSyncExternalStore } from "react";
import { AUTO_VIZ_MAX_CONNECTIONS, type AutoVizMode } from "./autoViz";
import { getAudioVizSnapshot, updateAudioVizChannel } from "./audioVizBridge";

// Project settings only. Inputs, permissions and the running Live clock stay local.
type MixerSettings = {
  synced: boolean;
  beats: string;
  mode: AutoVizMode;
  repeat: boolean;
  amount: number;
  normalize: boolean;
};
const defaults: MixerSettings = {
  synced: false,
  beats: "4",
  mode: "balanced",
  repeat: false,
  amount: 0,
  normalize: false,
};
let current = defaults;
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
};
export const getMixerSettings = () => current;
export const useMixerSettings = () => useSyncExternalStore(subscribe, getMixerSettings);
export const updateMixerSettings = (patch: Partial<MixerSettings>) => {
  const next = { ...current, ...patch };
  if (patch.normalize !== undefined && getAudioVizSnapshot("chain").normalize !== patch.normalize)
    void updateAudioVizChannel("chain", { normalize: patch.normalize });
  if ((Object.keys(defaults) as (keyof MixerSettings)[]).every((k) => next[k] === current[k]))
    return;
  current = next;
  listeners.forEach((notify) => notify());
};
export const portableMixerSettings = () => {
  const beats = Number(current.beats);
  const valid = Number.isFinite(beats) && beats > 0;
  const { mode, repeat, normalize, amount, synced } = current;
  if (!synced && (!valid || beats === 4) && mode === "balanced" && !repeat && !normalize && !amount)
    return undefined;
  return { synced: synced && valid, beats: valid ? beats : 4, mode, repeat, normalize, amount };
};
export const restoreMixerSettings = (raw: unknown) => {
  const s = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const { mode, beats, amount } = s;
  const valid = typeof beats === "number" && Number.isFinite(beats) && beats > 0;
  updateMixerSettings({
    synced: s.synced === true && valid,
    beats: valid ? String(beats) : defaults.beats,
    mode: mode === "punchy" || mode === "flow" || mode === "chaotic" ? mode : "balanced",
    amount:
      typeof amount === "number" &&
      Number.isInteger(amount) &&
      amount >= 0 &&
      amount <= AUTO_VIZ_MAX_CONNECTIONS
        ? amount
        : 0,
    repeat: s.repeat === true,
    normalize: s.normalize === true,
  });
};
