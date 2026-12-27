import { METRIC_KEYS, type AudioVizMetric } from "utils/audioVizBridge";
import type { Show } from "./show";

export const states = ["empty", "loaded", "queued", "live", "failed", "blackout"] as const;
type State = (typeof states)[number];
export type Lights = Record<State, number> & {
  channel: number;
  kind: "note" | "cc";
  first: number;
  ring: number | null;
  ringSource: "fader" | AudioVizMetric;
};
export const defaultLights: Lights = {
  channel: 1,
  kind: "note",
  first: 40,
  ring: null,
  ringSource: "fader",
  empty: 0,
  loaded: 15,
  queued: 45,
  live: 127,
  failed: 5,
  blackout: 1,
};
export function validLights(c: Lights) {
  const inRange = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;
  return (
    !!c &&
    (c.kind === "note" || c.kind === "cc") &&
    (c.ringSource === "fader" || METRIC_KEYS.includes(c.ringSource)) &&
    inRange(c.channel - 1, 15) &&
    typeof c.channel === "number" &&
    inRange(c.first, c.kind === "note" ? 120 : 112) &&
    (c.ring === null ||
      (inRange(c.ring, 119) && (c.kind !== "cc" || c.ring < c.first || c.ring >= c.first + 8))) &&
    states.every((key) => inRange(c[key], 127))
  );
}
export function padLight(s: Show, pad: number, loaded: boolean, live: boolean): State {
  if (s.blackout) return "blackout";
  if (!loaded) return "empty";
  const matches = (c: Show["queue"][number]) => c.request.action === "pad" && c.request.pad === pad;
  if (s.queue.some(matches)) return "queued";
  let result;
  for (let i = s.results.length - 1; i >= 0; i--) {
    if (matches(s.results[i])) {
      result = s.results[i];
      break;
    }
  }
  if (result?.status === "rendering") return "queued";
  if (result?.status === "failed") return "failed";
  return live ? "live" : "loaded";
}
type Message = [number, number, number];
export function lightChanges(
  config: Lights,
  pads: State[],
  value: number,
  sent: Map<number, number>,
) {
  const messages: Message[] = [];
  const cc = 0xb0 + config.channel - 1;
  pads.forEach((state, i) => {
    const id = config.first + i;
    if (config[state] !== sent.get(id))
      messages.push([config.kind === "cc" ? cc : cc - 32, id, config[state]]);
  });
  if (
    config.ring !== null &&
    sent.get(config.ring + (config.kind === "note" ? 128 : 0)) !== Math.round(value * 127)
  )
    messages.push([cc, config.ring, Math.round(value * 127)]);
  return messages;
}

export class LightOutput {
  private port: MIDIOutput | null = null;
  private sent = new Map<number, number>();
  private next = 0;
  private config = defaultLights;
  error = "";
  constructor(private send: (port: MIDIOutput, data: Message) => void) {}
  set(port: MIDIOutput | null, config: Lights) {
    if (
      this.port === port &&
      this.config.kind === config.kind &&
      this.config.channel === config.channel &&
      this.config.first === config.first &&
      this.config.ring === config.ring
    ) {
      this.config = config;
      return;
    }
    this.close();
    this.port = port;
    this.config = config;
    this.error = "";
  }
  due(now: number) {
    return !!this.port && now >= this.next;
  }
  paint(now: number, pads: State[], value: number) {
    if (!this.port || !this.due(now)) return;
    this.next = now + 100;
    const changes = lightChanges(this.config, pads, value, this.sent);
    for (const msg of changes) {
      try {
        this.send(this.port, msg);
        this.sent.set(msg[1] + (this.config.kind === "note" && msg[0] >= 176 ? 128 : 0), msg[2]);
        this.error = "";
      } catch {
        this.error = "Could not send lights. Check the MIDI output.";
        this.next = now + 1000;
        break;
      }
    }
  }
  close() {
    const port = this.port;
    this.port = null;
    if (!port) return;
    for (const [id, value] of this.sent) {
      if (!value) continue;
      try {
        this.send(port, [
          (this.config.kind === "cc" || id >= 128 ? 176 : 144) + this.config.channel - 1,
          id % 128,
          0,
        ]);
      } catch {
        /* An unplugged cable may already be unreachable. */
      }
    }
    this.sent.clear();
    void port.close?.().catch(() => {});
  }
}
