import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openAudioSource, type AudioSourceConfig } from "utils/audioSources";

const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
const context = {
  destination: {},
  createMediaElementSource: vi.fn(node),
  createMediaStreamSource: vi.fn(node),
  close: vi.fn(async () => {}),
};
const createContext = vi.fn(() => context as unknown as AudioContext);
const play = vi.fn();
const pause = vi.fn();

const open = (config: Partial<AudioSourceConfig>) =>
  openAudioSource(
    {
      source: "microphone",
      deviceId: null,
      autoGainInput: false,
      file: null,
      video: null,
      bpm: 120,
      ...config,
    },
    createContext,
  );

const track = () => {
  const copy = { stop: vi.fn() };
  return { stop: vi.fn(), clone: () => copy, copy };
};

const picture = { stop: vi.fn() };

const playingVideo = (tracks: ReturnType<typeof track>[]) =>
  ({
    readyState: 4,
    srcObject: null,
    captureStream: () => ({ getAudioTracks: () => tracks, getTracks: () => [picture, ...tracks] }),
  }) as unknown as HTMLVideoElement;

beforeEach(() => {
  vi.stubGlobal(
    "Audio",
    class {
      play = play;
      pause = pause;
      removeAttribute = vi.fn();
    },
  );
  vi.stubGlobal(
    "MediaStream",
    class {
      constructor(private tracks: unknown[]) {}
      getTracks = () => this.tracks;
      getAudioTracks = () => this.tracks;
    },
  );
  URL.createObjectURL = vi.fn(() => "blob:file");
  URL.revokeObjectURL = vi.fn();
  play.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("plays an audio file until it is closed, then lets go of it", async () => {
  const { opened } = await open({ source: "file", file: new File(["x"], "song.mp3") });
  expect(opened.label).toBe("song.mp3");
  expect(play).toHaveBeenCalledOnce();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();

  opened.close();
  expect(pause).toHaveBeenCalledOnce();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:file");
});

it("says why a file did not play, and leaves nothing open", async () => {
  const file = new File(["x"], "notes.txt");
  play.mockRejectedValueOnce(new DOMException("", "NotSupportedError"));
  await expect(open({ source: "file", file })).rejects.toThrow("could not be played");
  play.mockRejectedValueOnce(new DOMException("", "NotAllowedError"));
  await expect(open({ source: "file", file })).rejects.toThrow("Turn on Listen");
  await expect(open({ source: "file" })).rejects.toThrow("Choose an audio file");
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  expect(context.close).toHaveBeenCalledTimes(3);
});

it("keeps only the sound of a video it captures", async () => {
  const sound = track();
  const { opened } = await open({ source: "video", video: playingVideo([sound]) });
  expect(picture.stop).toHaveBeenCalledOnce();
  expect(sound.stop).toHaveBeenCalledOnce();
  expect(sound.copy.stop).not.toHaveBeenCalled();
  opened.close();
  expect(sound.copy.stop).toHaveBeenCalledOnce();
});

it("listens to a copy of a shared screen's sound, so closing leaves the screen on", async () => {
  const sound = track();
  const srcObject = { getAudioTracks: () => [sound], getTracks: () => [picture, sound] };
  const video = { readyState: 4, srcObject } as unknown as HTMLVideoElement;
  const { opened } = await open({ source: "video", video });
  opened.close();
  expect(sound.copy.stop).toHaveBeenCalledOnce();
  expect(sound.stop).not.toHaveBeenCalled();
  expect(picture.stop).not.toHaveBeenCalled();
});

it("opens no audio context for a missing or silent video", async () => {
  await expect(open({ source: "video" })).rejects.toThrow("Open a video");
  await expect(open({ source: "video", video: playingVideo([]) })).rejects.toThrow("no sound");
  expect(createContext).not.toHaveBeenCalled();
});

it("releases the file URL when the audio node cannot be made", async () => {
  context.createMediaElementSource.mockImplementationOnce(() => {
    throw new Error("no node");
  });
  await expect(open({ source: "file", file: new File(["x"], "song.mp3") })).rejects.toThrow();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:file");
  expect(context.close).toHaveBeenCalledOnce();
});

it("closes the context and captured tracks if a stream cannot be connected", async () => {
  const sound = track();
  context.createMediaStreamSource.mockImplementationOnce(() => {
    throw new Error("no node");
  });
  await expect(open({ source: "video", video: playingVideo([sound]) })).rejects.toThrow("no node");
  expect(sound.copy.stop).toHaveBeenCalledOnce();
  expect(context.close).toHaveBeenCalledOnce();
});
