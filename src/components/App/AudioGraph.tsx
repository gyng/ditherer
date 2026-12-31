import { t } from "@src/i18n";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Button, Popover } from "@src/ui";
import type {
  AudioVizChannel,
  AudioVizConnection,
  AudioVizMetric,
  AudioVizSnapshot,
} from "utils/audioVizBridge";
import { animate, createSpring, hasMotion } from "@src/ui/spring";
import { LiveMeter, SoundPicker, soundLabel, useLive } from "./AudioSounds";
import s from "./AudioGraph.module.css";

export type GraphSetting = {
  key: string;
  label: string;
  /** The label with its filter, for when it stands alone. */
  name: string;
  /** Set on the first setting of a filter, which gets a heading. */
  filter: string | null;
  value: ReactNode;
};

type Port = { kind: "sound"; id: AudioVizMetric } | { kind: "setting"; id: string };
type LevelOf = (snapshot: AudioVizSnapshot, metric: AudioVizMetric) => number;

/** Something to connect when there is no mix yet. */
const FIRST_SOUNDS: AudioVizMetric[] = ["beat", "bass", "level"];
const DRAG_DISTANCE = 4;

const idOf = (connection: AudioVizConnection) => `${connection.metric} ${connection.target}`;

/** Gives each sound a row near the settings it moves, so lines stay short and cross less. */
export const placeSounds = (
  sounds: AudioVizMetric[],
  connections: AudioVizConnection[],
  rowOf: ReadonlyMap<string, number>,
) => {
  const wanted = sounds.map((sound) => {
    const rows = connections.flatMap((connection) =>
      connection.metric === sound ? [rowOf.get(connection.target) ?? 0] : [],
    );
    return { sound, row: rows.reduce((sum, row) => sum + row, 0) / Math.max(1, rows.length) };
  });
  wanted.sort((a, b) => a.row - b.row);
  let next = 0;
  return new Map(
    wanted.map(({ sound, row }) => {
      const placed = Math.max(next, Math.round(row));
      next = placed + 1;
      return [sound, placed] as const;
    }),
  );
};

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const bend = (x2 - x1) / 2;
  return `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
};

/** A curve that hangs through or swings: `sag` moves its middle, in rows. */
const slack = (x1: number, y1: number, x2: number, y2: number, sag: number) => {
  const bend = (x2 - x1) / 2;
  const by = (sag * 4) / 3;
  return `M${x1} ${y1}C${x1 + bend} ${y1 + by} ${x2 - bend} ${y2 + by} ${x2} ${y2}`;
};

type Loose = {
  /** The port it hangs from. */
  x1: number;
  y1: number;
  x: number;
  y: number;
  /** Over a port that would take it. */
  caught: boolean;
  held: boolean;
};

/** The wire being drawn. It hangs a little, trails behind, and reels in when let go. */
const LooseWire = ({ wire, onGone }: { wire: Loose; onGone: () => void }) => {
  const pathRef = useRef<SVGPathElement>(null);
  const latest = useRef({ wire, onGone });
  useLayoutEffect(() => {
    latest.current = { wire, onGone };
  });
  useLayoutEffect(() => {
    const path = pathRef.current!;
    if (!hasMotion(path)) return;
    const pull = { stiffness: 900, damping: 42 };
    const x = createSpring(latest.current.wire.x, pull);
    const y = createSpring(latest.current.wire.y, pull);
    const sag = createSpring(0, { stiffness: 170, damping: 9 });
    return animate((seconds) => {
      const { wire, onGone } = latest.current;
      x.target = wire.held ? wire.x : wire.x1;
      y.target = wire.held ? wire.y : wire.y1;
      const before = y.value;
      const moving = [x.step(seconds), y.step(seconds)].some(Boolean);
      // The middle is left behind by a quick move, and hangs lower on a short wire.
      const reach = Math.min(1, Math.abs(x.value - wire.x1) / 100);
      sag.target = wire.caught ? 0 : 0.5 * reach * (1.4 - reach);
      sag.value -= (y.value - before) * 0.25;
      sag.step(seconds);
      path.setAttribute("d", slack(wire.x1, wire.y1, x.value, y.value, sag.value));
      if (wire.held || (moving && Math.abs(x.value - wire.x1) > 1)) return true;
      onGone();
      return false;
    });
  }, []);
  useEffect(() => {
    // Without motion there is nothing to reel in.
    if (!wire.held && !hasMotion(pathRef.current!)) onGone();
  }, [wire.held]);
  return (
    <path
      ref={pathRef}
      className={s.stroke}
      strokeWidth={1.5}
      d={curve(wire.x1, wire.y1, wire.x, wire.y)}
    />
  );
};

const Line = ({
  channel,
  connection,
  levelOf,
  from,
  to,
  label,
  selected,
  plucked,
  onSelect,
}: {
  channel: AudioVizChannel;
  connection: AudioVizConnection;
  levelOf: LevelOf;
  /** The rows of its two ends. */
  from: number;
  to: number;
  label: string;
  selected: boolean;
  /** Just connected, so it swings before it comes to rest. */
  plucked: boolean;
  onSelect: (byKeyboard: boolean) => void;
}) => {
  const path = curve(0, from, 100, to);
  const strokeRef = useRef<SVGPathElement>(null);
  useLayoutEffect(() => {
    const stroke = strokeRef.current!;
    if (!plucked || !hasMotion(stroke)) return;
    const swing = createSpring(0.55, { stiffness: 900, damping: 11 });
    swing.target = 0;
    const stop = animate((seconds) => {
      const moving = swing.step(seconds) && Math.abs(swing.value) + Math.abs(swing.velocity) > 0.02;
      stroke.setAttribute("d", moving ? slack(0, from, 100, to, swing.value) : path);
      return moving;
    });
    return () => {
      stop();
      stroke.setAttribute("d", path);
    };
  }, [plucked, path]);
  // Coarse steps, since a line does not need a new shade on every frame.
  const level = useLive(
    channel,
    (snapshot) => Math.round(levelOf(snapshot, connection.metric) * 10) / 10,
  );
  return (
    <g
      className={s.line}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selected}
      onClick={() => onSelect(false)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onSelect(true);
      }}
    >
      <path className={s.hit} d={path} />
      <path
        ref={strokeRef}
        className={s.stroke}
        d={path}
        strokeWidth={1 + Math.min(5, Math.abs(connection.weight) * 3)}
        strokeOpacity={
          connection.muted ? (selected ? 0.6 : 0.2) : selected ? 1 : 0.35 + level * 0.65
        }
        strokeDasharray={connection.weight < 0 ? "6 6" : undefined}
      />
    </g>
  );
};

/** The port under the pointer. */
const portAt = ({ clientX, clientY }: { clientX: number; clientY: number }): Port | null => {
  const { port: kind, id } =
    document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-port]")?.dataset ?? {};
  return kind && id ? ({ kind, id } as Port) : null;
};

/** Sounds on the left, settings on the right, and a line for each connection. */
export const AudioGraph = ({
  channel,
  settings,
  connections,
  levelOf,
  onConnect,
  onAnnounce,
  renderConnection,
}: {
  channel: AudioVizChannel;
  settings: GraphSetting[];
  connections: AudioVizConnection[];
  levelOf: LevelOf;
  onConnect: (metric: AudioVizMetric, setting: GraphSetting) => void;
  onAnnounce: (message: string) => void;
  /** The controls of one connection: its strength and a way to remove it. */
  renderConnection: (connection: AudioVizConnection, name: string) => ReactNode;
}) => {
  /** Sounds that stay when their last line goes. */
  const [added, setAdded] = useState(() =>
    connections.length === 0 ? FIRST_SOUNDS : connections.map((connection) => connection.metric),
  );
  const [picking, setPicking] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** The first end of a new line, waiting for the other one. */
  const [picked, setStart] = useState<Port | null>(null);
  const [wire, setWire] = useState<Loose | null>(null);
  /** The newest line, which swings. */
  const [pluckedId, setPluckedId] = useState<string | null>(null);
  const linesRef = useRef<SVGSVGElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const stopDragRef = useRef<(() => void) | null>(null);

  let rows = 0;
  const rowOf = new Map<string, number>();
  for (const setting of settings) {
    if (setting.filter) rows += 1;
    rowOf.set(setting.key, rows);
    rows += 1;
  }

  const shown = connections.filter((connection) => rowOf.has(connection.target));
  const sounds = [...new Set([...shown.map((connection) => connection.metric), ...added])];
  // What was picked can leave with its filter.
  const start =
    picked && (picked.kind === "sound" ? sounds.includes(picked.id) : rowOf.has(picked.id))
      ? picked
      : null;
  // Rows change only with the sounds, so nothing jumps while lines are drawn.
  const placed = useMemo(
    () => placeSounds(sounds, shown, rowOf),
    [[...sounds].sort().join(), [...rowOf.keys()].join()],
  );
  rows = Math.max(rows, ...[...placed.values()].map((row) => row + 1));

  const selected = shown.find((connection) => idOf(connection) === selectedId);
  const graphRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selectedId || selected) return;
    setSelectedId(null);
    // Its Remove button went with it. The sound is the closest thing left.
    if (document.activeElement !== document.body) return;
    const metric = selectedId.slice(0, selectedId.indexOf(" "));
    graphRef.current
      ?.querySelector<HTMLElement>(`[data-port="sound"][data-id="${metric}"]`)
      ?.focus();
  }, [selectedId, selected]);

  const nameOf = (key: string) => settings.find((setting) => setting.key === key)?.name ?? key;

  const join = (from: Port, to: Port) => {
    const metric = from.kind === "sound" ? from.id : to.kind === "sound" ? to.id : null;
    const key = from.kind === "setting" ? from.id : to.kind === "setting" ? to.id : null;
    const setting = settings.find((item) => item.key === key);
    if (!metric || !setting) return false;
    const connection = { metric, target: setting.key, weight: 0 };
    // Keeps the sound in place if its only line is removed later.
    setAdded((current) => (current.includes(metric) ? current : [...current, metric]));
    setSelectedId(idOf(connection));
    setStart(null);
    if (!shown.some((item) => idOf(item) === idOf(connection))) {
      setPluckedId(idOf(connection));
      onConnect(metric, setting);
    }
    return true;
  };

  // A drag outlives renders, and the mix can change under it.
  const portRow = (port: Port) =>
    port.kind === "sound" ? placed.get(port.id) : rowOf.get(port.id);
  const latestRef = useRef({ join, rows, start, portRow });
  useLayoutEffect(() => {
    latestRef.current = { join, rows, start, portRow };
  });

  useEffect(() => {
    // On the window, to act before the dialog closes on the same key.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const active = document.activeElement;
      if (stopDragRef.current || latestRef.current.start) {
        stopDragRef.current?.();
        setStart(null);
      } else if (editorRef.current?.contains(active) && !(active instanceof HTMLInputElement)) {
        linesRef.current?.querySelector<SVGElement>('[aria-pressed="true"]')?.focus();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      stopDragRef.current?.();
    };
  }, []);

  const select = (connection: AudioVizConnection, byKeyboard: boolean) => {
    setSelectedId(idOf(connection));
    // The controls come after every setting, a long way to go by Tab.
    if (byKeyboard) {
      requestAnimationFrame(() =>
        editorRef.current?.querySelector<HTMLElement>('[role="slider"]')?.focus(),
      );
    }
  };

  const press = (port: Port) => {
    if (start && join(start, port)) return;
    if (start?.kind === port.kind && start.id === port.id) {
      setStart(null);
      return;
    }
    setStart(port);
    onAnnounce(
      port.kind === "sound"
        ? t("{soundLabel} picked. Now pick a setting.", { soundLabel: soundLabel(port.id) })
        : t("{nameOf} picked. Now pick a sound.", { nameOf: nameOf(port.id) }),
    );
  };

  // Touch scrolls the list, so fingers tap both ends instead.
  const drag = (from: Port) => (event: PointerEvent) => {
    if (event.pointerType === "touch" || event.button !== 0) return;
    const { clientX, clientY } = event;
    let dragging = false;
    const move = (next: globalThis.PointerEvent) => {
      const far = Math.hypot(next.clientX - clientX, next.clientY - clientY) > DRAG_DISTANCE;
      if (!dragging && !far) return;
      if (!dragging) setStart(from);
      dragging = true;
      const box = linesRef.current!.getBoundingClientRect();
      const { rows, portRow } = latestRef.current;
      const over = portAt(next);
      const row = over && over.kind !== from.kind ? portRow(over) : undefined;
      const caught = row !== undefined;
      setWire({
        x1: from.kind === "sound" ? 0 : 100,
        y1: (portRow(from) ?? 0) + 0.5,
        x: caught
          ? from.kind === "sound"
            ? 100
            : 0
          : ((next.clientX - box.left) / box.width) * 100,
        y: caught ? row + 0.5 : ((next.clientY - box.top) / box.height) * rows,
        caught,
        held: true,
      });
    };
    const stop = () => {
      stopDragRef.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setWire((current) => current && { ...current, held: false });
    };
    const end = (next: globalThis.PointerEvent) => {
      stop();
      if (!dragging) return;
      const port = next.type === "pointerup" ? portAt(next) : null;
      if (port && latestRef.current.join(from, port)) setWire(null);
      else setStart(null);
    };
    stopDragRef.current = stop;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  const portProps = (port: Port) => ({
    type: "button" as const,
    "data-port": port.kind,
    "data-id": port.id,
    "aria-pressed": start?.kind === port.kind && start.id === port.id,
    onPointerDown: drag(port),
    onClick: () => press(port),
  });

  return (
    <div>
      <Popover
        label={t("Add a sound")}
        open={picking}
        onOpenChange={setPicking}
        trigger={<Button className={s.add}>{t("Add a sound")}</Button>}
      >
        <SoundPicker
          used={sounds}
          channel={channel}
          levelOf={levelOf}
          onPick={(metric) => {
            setAdded((current) => [...current, metric]);
            setPicking(false);
            setSelectedId(null);
            setStart({ kind: "sound", id: metric });
            onAnnounce(
              t("{soundLabel} added. Now pick a setting.", { soundLabel: soundLabel(metric) }),
            );
          }}
        />
      </Popover>
      <div
        ref={graphRef}
        className={s.graph}
        style={{ gridTemplateRows: `repeat(${rows}, var(--ui-row))` }}
      >
        <div className={s.column} role="group" aria-label={t("Sounds")}>
          {sounds.map((metric) => (
            <button
              key={metric}
              {...portProps({ kind: "sound", id: metric })}
              className={s.sound}
              style={{ gridRow: placed.get(metric)! + 1 }}
              data-tip={soundLabel(metric)}
            >
              <span className={s.label}>{soundLabel(metric)}</span>
              <LiveMeter channel={channel} read={(snapshot) => levelOf(snapshot, metric)} />
            </button>
          ))}
        </div>
        <svg
          ref={linesRef}
          className={s.lines}
          viewBox={`0 0 100 ${rows}`}
          preserveAspectRatio="none"
          role="group"
          aria-label={t("Connections")}
        >
          {shown.map((connection) => (
            <Line
              key={idOf(connection)}
              channel={channel}
              connection={connection}
              levelOf={levelOf}
              from={placed.get(connection.metric)! + 0.5}
              to={rowOf.get(connection.target)! + 0.5}
              plucked={idOf(connection) === pluckedId}
              label={t("{sound} moves {setting}, {amount}", {
                sound: soundLabel(connection.metric),
                setting: nameOf(connection.target),
                amount: connection.muted ? t("off") : `${Math.round(connection.weight * 100)}%`,
              })}
              selected={connection === selected}
              onSelect={(byKeyboard) => select(connection, byKeyboard)}
            />
          ))}
          {wire ? <LooseWire wire={wire} onGone={() => setWire(null)} /> : null}
        </svg>
        <div className={s.column} role="group" aria-label={t("Settings")}>
          {settings.map((setting) => {
            const row = rowOf.get(setting.key)!;
            return [
              setting.filter ? (
                <h3
                  key={`${setting.key} filter`}
                  className={s.filter}
                  style={{ gridRow: row }}
                  data-tip={setting.filter}
                >
                  {setting.filter}
                </h3>
              ) : null,
              <button
                key={setting.key}
                {...portProps({ kind: "setting", id: setting.key })}
                className={s.setting}
                data-connected={shown.some((connection) => connection.target === setting.key)}
                style={{ gridRow: row + 1 }}
                data-tip={setting.name}
              >
                <span className={s.label}>{setting.label}</span>
                {setting.value}
              </button>,
            ];
          })}
        </div>
      </div>
      <div ref={editorRef} className={s.editor} data-part="graph-editor">
        {selected ? (
          <>
            <p className={s.note}>
              {t("{soundLabel} moves {nameOf}", {
                soundLabel: soundLabel(selected.metric),
                nameOf: nameOf(selected.target),
              })}
            </p>
            {renderConnection(selected, nameOf(selected.target))}
          </>
        ) : (
          <p className={s.note}>
            {start
              ? start.kind === "sound"
                ? t("Pick a setting for {soundLabel}.", { soundLabel: soundLabel(start.id) })
                : t("Pick a sound for {nameOf}.", { nameOf: nameOf(start.id) })
              : t(
                  "Drag from a sound to a setting, or pick one and then the other. Pick a line to change it.",
                )}
          </p>
        )}
      </div>
    </div>
  );
};
