// @vitest-environment node
import { expect, it, afterEach } from "vitest";
import { initialState } from "reducers/filters";
import { serializeStateJson, restoreAudioVizFromShareState } from "context/serializeState";
import { getMixerSettings, updateMixerSettings, restoreMixerSettings } from "utils/mixerSettings";

afterEach(() => restoreMixerSettings(null));

it("keeps default links compact and restores only portable mixer options", () => {
  const old = JSON.parse(serializeStateJson(initialState));
  updateMixerSettings({
    synced: true,
    beats: "6.5",
    mode: "flow",
    repeat: true,
    amount: 3,
    normalize: true,
  });
  const saved = JSON.parse(serializeStateJson(initialState));
  expect(saved.y).toBeUndefined();
  expect(saved.r).toBeUndefined();
  restoreAudioVizFromShareState(old);
  expect(JSON.parse(serializeStateJson(initialState))).toEqual(old);
  restoreAudioVizFromShareState(saved);
  expect(getMixerSettings()).toEqual({
    synced: true,
    beats: "6.5",
    mode: "flow",
    repeat: true,
    amount: 3,
    normalize: true,
  });
});
it("ignores invalid settings and hardware requests", () => {
  const defaults = getMixerSettings();
  restoreMixerSettings({
    enabled: true,
    source: "microphone",
    synced: true,
    beats: -1,
    mode: "bogus",
    repeat: 1,
    amount: 1000,
  });
  expect(getMixerSettings()).toEqual(defaults);
});
