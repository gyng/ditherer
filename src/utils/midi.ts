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

const isSupported = () =>
  typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";

let status: MidiStatus = isSupported() ? "idle" : "unsupported";
let access: MIDIAccess | null = null;
const controlListeners = new Set<ControlListener>();
const changeListeners = new Set<() => void>();

const setStatus = (next: MidiStatus) => {
  status = next;
  for (const listener of changeListeners) listener();
};

type ShowListener = (data: Uint8Array, device: string, time: number) => void;
const liveInputs = new Set<ShowListener>();
const echoes: { bytes: string; until: number; device: string | undefined }[] = [];
export function sendLight(port: MIDIOutput, data: number[]) {
  // Register before sending: some virtual ports echo synchronously.
  if (echoes.length >= 32) echoes.shift();
  const device = port.name ? midiPorts().inputs.find((p) => p.name === port.name)?.id : undefined;
  const echo = { bytes: data.join(), until: performance.now() + 100, device };
  echoes.push(echo);
  try {
    port.send(data);
  } catch (error) {
    const index = echoes.indexOf(echo);
    if (index >= 0) echoes.splice(index, 1);
    throw error;
  }
}
export function midiPorts() {
  const list = (ports?: MIDIInputMap | MIDIOutputMap) =>
    Array.from<[string, MIDIPort]>(ports?.entries() ?? [])
      .filter(([, p]) => p.state !== "disconnected")
      .map(([id, p]) => ({ id, name: p.name || id }));
  return { inputs: list(access?.inputs), outputs: list(access?.outputs) };
}
export function midiOutput(id: string) {
  const port = access?.outputs?.get(id);
  return port && port.state !== "disconnected" ? port : null;
}
let mixerConnected = false;
const handleMessage = (event: MIDIMessageEvent, id: string) => {
  if (!event.data) return;
  if (echoes.length && event.data.length === 3) {
    const now = performance.now();
    while (echoes.length && echoes[0].until < now) echoes.shift();
    const bytes = event.data.join();
    const index = echoes.findIndex((e) => e.bytes === bytes && (!e.device || e.device === id));
    if (index !== -1) {
      echoes.splice(index, 1);
      return;
    }
  }
  for (const listen of liveInputs) listen(event.data, id, event.timeStamp ?? performance.now());
  const message = parseMidiControl(event.data);
  if (!message) return;
  for (const listener of controlListeners) listener(message.control, message.amount);
};

let listening = new Set<MIDIInput>();
const listenToInputs = () => {
  const connected = new Set<MIDIInput>();
  access?.inputs.forEach((input, id) => {
    if (input.state === "disconnected") return;
    connected.add(input);
    if (!listening.has(input)) input.onmidimessage = (event) => handleMessage(event, id);
  });
  for (const input of listening) {
    if (connected.has(input)) continue;
    input.onmidimessage = null;
    void input.close?.().catch(() => {});
  }

  listening = connected;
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

/** Live can release inputs it opened, while preserving the mixer's connection. */
const disconnectUnused = () => {
  if (!access || mixerConnected || liveInputs.size) return;
  access.onstatechange = null;
  access = null;
  echoes.length = 0;
  listenToInputs();
  setStatus("idle");
};

export const subscribeShowMidi = (listen: ShowListener) => {
  liveInputs.add(listen);
  void connect(true);
  return () => {
    liveInputs.delete(listen);
    disconnectUnused();
  };
};

export const connectMidi = () => connect(false);
const connect = async (show: boolean) => {
  if (!show) mixerConnected = true;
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
    disconnectUnused();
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
