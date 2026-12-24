/** Web MIDI input: one shared connection that reports every knob and fader. */

export type MidiStatus = "unsupported" | "idle" | "connecting" | "ready" | "blocked";
type ControlListener = (control: string, amount: number) => void;

const CONTROL_CHANGE = 0xb0;
const PITCH_BEND = 0xe0;
/** Controllers from here up are channel commands, such as "all notes off". */
const FIRST_CHANNEL_COMMAND = 120;

/** The control a message comes from and its position from 0 to 1, or null for anything else. */
export const parseMidiControl = (data: ArrayLike<number> | null | undefined) => {
  if (!data || data.length < 3) return null;
  const channel = (data[0] & 0x0f) + 1;
  const kind = data[0] & 0xf0;
  if (kind === CONTROL_CHANGE && data[1] < FIRST_CHANNEL_COMMAND) {
    return { control: `cc:${channel}:${data[1]}`, amount: data[2] / 127 };
  }
  // Motorized faders often send their position as pitch bend.
  if (kind === PITCH_BEND) {
    return { control: `bend:${channel}`, amount: (data[1] + data[2] * 128) / 16383 };
  }
  return null;
};

export const describeMidiControl = (control: string) => {
  const [kind, channel, number] = control.split(":");
  return kind === "bend" ? `MIDI fader ${channel}` : `MIDI ${number}, channel ${channel}`;
};

const isSupported = () => typeof navigator !== "undefined" && "requestMIDIAccess" in navigator;

let status: MidiStatus = isSupported() ? "idle" : "unsupported";
let access: MIDIAccess | null = null;
const controlListeners = new Set<ControlListener>();
const changeListeners = new Set<() => void>();

const setStatus = (next: MidiStatus) => {
  status = next;
  for (const listener of changeListeners) listener();
};

const handleMessage = (event: MIDIMessageEvent) => {
  const message = parseMidiControl(event.data);
  if (!message) return;
  for (const listener of controlListeners) listener(message.control, message.amount);
};

const listenToInputs = () => {
  for (const input of access?.inputs.values() ?? []) input.onmidimessage = handleMessage;
};

export const getMidiStatus = () => status;
export const hasMidiInput = () =>
  [...(access?.inputs.values() ?? [])].some((input) => input.state === "connected");

export const subscribeMidiChanges = (listener: () => void) => {
  changeListeners.add(listener);
  return () => void changeListeners.delete(listener);
};

export const subscribeMidiControls = (listener: ControlListener) => {
  controlListeners.add(listener);
  return () => void controlListeners.delete(listener);
};

/** The browser asks for permission the first time. */
export const connectMidi = async () => {
  if (status !== "idle" && status !== "blocked") return;
  setStatus("connecting");
  try {
    access = await navigator.requestMIDIAccess();
    access.onstatechange = () => {
      listenToInputs();
      setStatus("ready");
    };
    listenToInputs();
    setStatus("ready");
  } catch {
    setStatus("blocked");
  }
};

/** Connects only where that needs no prompt, so opening the app never asks. */
export const reconnectMidi = async () => {
  if (status !== "idle") return;
  try {
    const permission = await navigator.permissions.query({ name: "midi" as PermissionName });
    if (permission.state === "granted") await connectMidi();
  } catch {
    // Some browsers cannot say. The mixer offers to connect instead.
  }
};
