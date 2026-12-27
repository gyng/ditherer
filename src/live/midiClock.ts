import { position, type Show } from "./show";

export const emptyClock = () => ({
  token: 0,
  samples: [] as number[],
  stopped: false,
  pending: null as number | null,
  ticks: 0,
  bpm: 0,
  offset: null as number | null,
});
type Clock = ReturnType<typeof emptyClock>;
const silence = (bpm: number) => Math.max(500, (6 * 2500) / bpm);
export function clockStatus(clock: Clock, s: Show, connected: boolean) {
  if (!s.clockInput) return "off";
  if (!connected) return "disconnected";
  if (clock.token !== s.clockInput.token) return "waiting";
  if (clock.stopped) return "stopped";
  const last = clock.samples[clock.samples.length - 1];
  if (last === undefined) return "waiting";
  if (s.now - last > silence(s.bpm)) return "lost";
  return clock.bpm ? "following" : "measuring";
}

// Fit time against pulse number across up to a beat and a half. Repeated
// timestamps in a browser batch still represent distinct 24 PPQN pulses.
function measured(times: number[]) {
  if (times.length < 13) return 0;
  const mid = (times.length - 1) / 2;
  let covariance = 0,
    variance = 0;
  for (let i = 0; i < times.length; i++) {
    covariance += (times[i] - times[0]) * (i - mid);
    variance += (i - mid) ** 2;
  }
  const bpm = (2500 * variance) / covariance;
  return bpm >= 19 && bpm <= 310 ? Math.max(20, Math.min(300, bpm)) : 0;
}

// Keep elapsed beats monotone for ramps. Locate only the musical grid.
// Relative cues stay the same number of bars ahead after a transport seek.
function locate(s: Show, song: number) {
  const current = position(s);
  const firstBar = 1 + Math.floor(song / s.beatsPerBar);
  const firstBeat = s.beats - (song % s.beatsPerBar);
  const shift = firstBar - current.bar;
  return {
    ...s,
    firstBeat,
    firstBar,
    running: true,
    phaseSet: true,
    rotation: s.rotation && { ...s.rotation, nextBar: s.rotation.nextBar + shift },
    queue: s.queue
      .map((c) =>
        c.bar
          ? { ...c, bar: c.bar + shift, due: firstBeat + (c.bar - current.bar) * s.beatsPerBar }
          : { ...c, due: s.beats + 1 - (song % 1) },
      )
      .sort((a, b) => a.due - b.due || a.id - b.id),
  };
}

export function clockMessage(
  clock: Clock,
  show: Show,
  id: string,
  data: ArrayLike<number>,
  stamp: number,
) {
  const selected = show.clockInput;
  if (!selected || selected.id !== id || !Number.isFinite(stamp)) return { clock, show };
  if (selected.token !== clock.token) clock = { ...emptyClock(), token: selected.token };
  const status = data[0];
  if (status === 0xf2 && data.length === 3 && data[1] < 128 && data[2] < 128) {
    const pending = (data[1] + 128 * data[2]) * 6;
    return { clock: { ...clock, pending }, show };
  }
  if (status === 0xfc) return { clock: { ...clock, stopped: true, samples: [], bpm: 0 }, show };
  if (status === 0xfa || status === 0xfb) {
    const ticks = status === 0xfa ? 0 : (clock.pending ?? clock.ticks);
    return {
      clock: {
        ...clock,
        offset: -(selected.shift ?? 0),
        stopped: false,
        pending: null,
        ticks,
        samples: [],
        bpm: 0,
      },
      show: locate(show, ticks / 24),
    };
  }
  if (status !== 0xf8 || clock.stopped || !show.running) return { clock, show };
  const last = clock.samples[clock.samples.length - 1];
  if (last !== undefined && stamp < last) return { clock, show };
  if (last !== undefined && stamp - last > silence(show.bpm))
    clock = { ...clock, samples: [], bpm: 0, offset: null };
  if (clock.pending !== null) {
    show = locate(show, clock.pending / 24);
    clock = { ...clock, ticks: clock.pending, pending: null, offset: -(selected.shift ?? 0) };
  }
  const samples = [...clock.samples.slice(-35), stamp];
  const rate = measured(samples);
  const bpm = rate ? (clock.bpm ? clock.bpm * 0.8 + rate * 0.2 : rate) : clock.bpm;
  if (bpm) {
    // Ease phase error into the grid, never dragging ramp time backwards.
    const lag = (Math.max(0, show.now - stamp) * bpm) / 60000;
    const delta = clock.ticks / 24 + lag + (selected.shift ?? 0) - position(show).phase;
    if (clock.offset === null) clock = { ...clock, offset: -delta };
    const error = delta + (clock.offset ?? 0);
    const correction = Math.max(-0.005, Math.min(0.005, (error - Math.round(error)) * 0.08));
    show = { ...show, bpm: Math.round(bpm * 10) / 10, firstBeat: show.firstBeat - correction };
    if (correction && show.queue.length)
      show.queue = show.queue.map((c) => ({ ...c, due: c.due - correction }));
  }
  return { show, clock: { ...clock, bpm, samples, ticks: clock.ticks + 1 } };
}
