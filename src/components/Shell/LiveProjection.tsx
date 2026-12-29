import { useLiveWarning } from "./liveWarnings";
import { useState, useRef, useEffect, useLayoutEffect } from "react";
import { Button, Field, Select, Switch, TextField, Disclosure } from "@src/ui";
import {
  fitPlane,
  toSurface,
  upright,
  homography,
  project,
  surface,
  unit,
  convex,
  type Surface,
  type Point,
} from "@src/live/projection";
import { sameTarget } from "@src/live/projector";
import { scan } from "@src/live/scan";
import type { Output } from "@src/live/output";
import { withKey } from "utils/shortcuts";
import s from "./LivePanel.module.css";

const clamp = (v: number) => Math.max(0, Math.min(1, v));
function Pins({
  image,
  points,
  move,
  mask = false,
}: {
  image: HTMLCanvasElement;
  points: Point[];
  move: (p: Point[], remember: boolean) => void;
  mask?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; first: boolean } | null>(null);
  useLayoutEffect(() => {
    const c = ref.current!;
    if (!image.width || c.closest("[hidden]")) return;
    c.width = 560;
    c.height = Math.max(1, Math.min(1200, Math.round((560 * image.height) / image.width)));
    const ctx = c.getContext("2d")!;
    ctx.drawImage(image, 0, 0, c.width, c.height);
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x * c.width, y * c.height);
    ctx.closePath();
    ctx.strokeStyle = "black";
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = "white";
    ctx.lineWidth = 2;
    ctx.stroke();
  });
  return (
    <div className={s.board}>
      <canvas ref={ref} role="img" aria-label="Projection setup" />
      {points.map(([x, y], i) => {
        function place(u: number, v: number, first = true) {
          const next = points.slice();
          next[i] = [clamp(u), clamp(v)];
          move(next, first);
        }
        return (
          <Button
            key={i}
            variant="solid"
            className={s.pin}
            style={{ left: x * 100 + "%", top: y * 100 + "%" }}
            aria-label={(mask ? "Mask point " : "Corner ") + (i + 1)}
            onPointerDown={(e) => {
              const b = e.currentTarget.parentElement!.getBoundingClientRect();
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = {
                x: e.clientX - x * b.width,
                y: e.clientY - y * b.height,
                first: true,
              };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const b = e.currentTarget.parentElement!.getBoundingClientRect();
              place((e.clientX - d.x) / b.width, (e.clientY - d.y) / b.height, d.first);
              d.first = false;
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
            onKeyDown={(e) => {
              if (!e.key.startsWith("Arrow")) return;
              e.preventDefault();
              const step = e.shiftKey ? 0.00025 : 0.003;
              place(
                x + (e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0),
                y + (e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0),
              );
            }}
          >
            {i + 1}
          </Button>
        );
      })}
    </div>
  );
}
const inset = (): Point[] => unit.map(([x, y]) => [0.15 + x * 0.7, 0.15 + y * 0.7]);
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
function Camera({ output, apply }: { output: Output; apply: (points: Point[]) => void }) {
  const map = output.projection;
  const [options, devices] = useState<MediaDeviceInfo[]>([]);
  const [device, choose] = useState("");
  const [confirmed, confirm] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof scan>> | null>(null);
  const [region, setRegion] = useState(inset);
  const [note, setNote] = useState("");
  const [warning, warn] = useState("");
  const status = (text: string, problem = false) => {
    setNote(text);
    warn(problem ? text : "");
  };
  useLiveWarning("Setup", warning);
  useEffect(
    () => () => {
      map.scan?.abort();
    },
    [map],
  );
  async function listCameras(allow = false) {
    try {
      const media = navigator.mediaDevices;
      const stream = allow ? await media.getUserMedia({ audio: false, video: true }) : null;
      try {
        const list = (await media.enumerateDevices()).filter(
          (d) => d.kind === "videoinput" && d.deviceId,
        );
        devices(list);
        status(
          list.length ? "" : "Allow camera access to see device names, or try the default camera.",
        );
      } finally {
        stream?.getTracks().forEach((t) => t.stop());
      }
    } catch {
      status("Cannot list cameras. Use the default camera or drag by hand.", true);
    }
  }
  async function start() {
    confirm(false);
    setResult(null);
    try {
      const data = await scan(map, device, status);
      setResult(data);
      setRegion(inset);
      status(
        data.fit
          ? "Overall fit · " + data.fit.rms.toFixed(2) + " px RMS."
          : "No single plane. Select one flat area for a local fit.",
      );
    } catch (e) {
      status(reason(e) + " Try manual corners or another camera.", true);
    }
  }
  if (!navigator.mediaDevices?.getUserMedia)
    return <p>Camera unavailable. Drag corners by hand.</p>;
  return (
    <div className={s.section}>
      <p>
        Frame the projection and keep still. Laptop cameras face you. Turn the laptop or choose
        another camera. Frames stay here and are discarded when you close this setup.
      </p>
      {!map.scan && (
        <>
          <Button onClick={() => void listCameras()}>List cameras</Button>
          {!options.length && (
            <Button onClick={() => void listCameras(true)}>Allow camera to list devices</Button>
          )}
          <Field label="Setup camera">
            <Select
              label="Setup camera"
              options={[
                { value: "", label: "Default" },
                ...options
                  .filter((d) => d.deviceId)
                  .map((d, i) => ({ value: d.deviceId, label: d.label || "Camera " + (i + 1) })),
              ]}
              value={device}
              onChange={choose}
            />
          </Field>
          {confirmed ? (
            <>
              <p>
                Replace the live picture with calibration dots for several seconds? Only scan before
                the audience arrives. The camera stops when scanning ends.
              </p>
              <Button onClick={() => void start()}>Show patterns and scan now</Button>
              <Button onClick={() => confirm(false)}>Cancel</Button>
            </>
          ) : (
            <Button disabled={!map.target || !output.ready} onClick={() => confirm(true)}>
              Set up with camera
            </Button>
          )}
        </>
      )}
      {map.scan && <Button onClick={() => map.scan?.abort()}>Cancel scan</Button>}
      <p role="status">{note}</p>
      {result && (
        <>
          <p>
            Drag around one flat area containing at least ten dots. Repeat for each surface. Scan
            again if the camera or projector moves.
          </p>
          <Pins
            image={result.photo}
            points={region}
            move={(p) => {
              if (convex(p)) setRegion(p);
              else status("Keep corners in order.", true);
            }}
          />
          <Button
            onClick={() => {
              try {
                if (!sameTarget(result.target, map.target))
                  throw new Error("Output changed. Scan again.");
                const fit = fitPlane(result.pairs, result.target, region);
                const corners = region.map((p) => project(fit.matrix, p));
                if (corners.some((p) => p.some((x) => !(x >= -0.005 && x <= 1.005))))
                  throw new Error("Keep all corners within the projection.");
                apply(upright(corners.map(([x, y]) => [clamp(x), clamp(y)])));
                status(
                  "Applied local fit · " + fit.rms.toFixed(2) + " px RMS · " + fit.count + " dots.",
                );
              } catch (e) {
                status(reason(e), true);
              }
            }}
          >
            Apply camera corners
          </Button>
          <Button
            onClick={() => {
              setResult(null);
              status("");
            }}
          >
            Discard scan
          </Button>
        </>
      )}
    </div>
  );
}
export function LiveProjection({ output }: { output: Output }) {
  const map = output.projection,
    list = map.layers;
  const [which, select] = useState(0);
  const [mask, masking] = useState(false);
  const [error, report] = useState("");
  useLiveWarning("Setup", error);
  const i = Math.max(0, Math.min(which, list.length - 1)),
    item = list[i];
  const save = (next: Surface[], remember = true, confirm = false) => {
    try {
      map.edit(next, false, remember, confirm);
      report("");
    } catch (e) {
      report(reason(e));
    }
  };
  const patch = (data: Partial<Surface>, remember = true) =>
    save(
      list.map((p, j) => (i === j ? { ...p, ...data } : p)),
      remember,
    );
  function move(to: number) {
    const next = list.slice();
    next.splice(to, 0, ...next.splice(i, 1));
    save(next);
    select(to);
  }
  const useMask = mask && !!item?.mask.length;
  const toggle = (label: string, value: boolean, change: (v: boolean) => void) => (
    <div className={s.reading}>
      <span>{label}</span>
      <Switch label={label} checked={value} onChange={change} />
    </div>
  );
  useEffect(
    () => () => {
      map.guides = false;
      map.refresh();
    },
    [map],
  );
  return (
    <div className={s.section}>
      <p>Move the output window to the projector and enter fullscreen.</p>
      {map.target && (
        <p>
          Output · {map.target.width} × {map.target.height}
        </p>
      )}
      {map.layout && !!list.length && (
        <p>
          Map · {map.layout.width} × {map.layout.height}
        </p>
      )}

      {map.target && !map.active && !!item && (
        <Button onClick={() => save(list, true, true)}>Use map on this display</Button>
      )}
      <div className={s.buttons}>
        <Button
          disabled={list.length >= 6}
          data-tip={withKey("Add surface", "live-surface")}
          onClick={() => {
            save([...list, surface()]);
            select(list.length);
            masking(false);
          }}
        >
          Add surface
        </Button>
        <Button
          disabled={!map.canUndo}
          data-tip={withKey("Undo mapping", "live-undo-map")}
          onClick={() => map.undo()}
        >
          Undo mapping
        </Button>
        <Button
          disabled={!item}
          data-tip={withKey("Reset mapping", "live-reset-map")}
          onClick={() => save([])}
        >
          Reset mapping
        </Button>
      </div>
      {item && (
        <>
          <Field
            label="Surface"
            hint="Mapping affects only the output window. The last surface draws on top. Drag the numbered corners or use the arrow keys. Hold Shift for smaller steps."
          >
            <Select
              label="Surface"
              value={String(i)}
              onChange={(v) => {
                select(+v);
                masking(false);
              }}
              options={list.map((l, j) => ({
                value: String(j),
                label: j + 1 + " · " + l.source + (l.on ? "" : " · off"),
              }))}
            />
          </Field>
          {toggle("Surface on", item.on, (on) => patch({ on }))}
          {toggle("Outlines on projector", map.guides, (v) => {
            map.guides = v;
            map.refresh();
          })}
          <Pins
            image={output.projected}
            mask={useMask}
            points={
              useMask
                ? item.mask.map((p) => project(homography(unit, item.corners), p))
                : item.corners
            }
            move={(points, remember) => {
              if (useMask)
                patch(
                  {
                    mask: points.map(
                      (p) => project(toSurface(item.corners), p).map(clamp) as Point,
                    ),
                  },
                  remember,
                );
              else patch({ corners: points }, remember);
            }}
          />
          <Field label="Surface source">
            <Select
              label="Surface source"
              value={item.source}
              options={["program", "A", "B"].map((value) => ({
                value,
                label: value === "program" ? "Program" : "Deck " + value,
              }))}
              onChange={(v) => patch({ source: v as Surface["source"] })}
            />
          </Field>
          <div className={s.buttons}>
            <Button disabled={!i} onClick={() => move(i - 1)}>
              Move back
            </Button>
            <Button disabled={i === list.length - 1} onClick={() => move(i + 1)}>
              Move forward
            </Button>
            <Button
              disabled={list.length >= 6}
              onClick={() => {
                save([...list, item]);
                select(list.length);
              }}
            >
              Duplicate surface
            </Button>
            <Button onClick={() => patch({ corners: [...item.corners.slice(1), item.corners[0]] })}>
              Rotate source
            </Button>
            <Button onClick={() => patch(surface())}>Reset surface</Button>
            <Button onClick={() => save(list.filter((_, j) => j !== i))}>Remove surface</Button>
          </div>
          <Disclosure label="Crop, mask and soft edges">
            <p>Fractions of the picture. Soft edges fade to black for overlapping projectors.</p>
            {(["crop", "edges"] as const).map((key) => (
              <div className={s.decks} key={key}>
                {(key === "crop"
                  ? ["Crop left", "Crop top", "Crop width", "Crop height"]
                  : ["Soft left", "Soft top", "Soft right", "Soft bottom"]
                ).map((name, j) => (
                  <Field key={name} label={name}>
                    <TextField
                      key={item[key][j]}
                      label={name}
                      type="number"
                      min={0}
                      step={0.01}
                      max={key === "crop" ? 1 : 0.5}
                      defaultValue={item[key][j]}
                      onBlur={(e) => {
                        const next = item[key].slice();
                        next[j] = e.currentTarget.valueAsNumber;
                        patch({ [key]: next });
                        e.currentTarget.value = String(map.layers[i]?.[key][j] ?? "");
                      }}
                    />
                  </Field>
                ))}
              </div>
            ))}
            {!item.mask.length ? (
              <Button
                onClick={() => {
                  patch({ mask: inset() });
                  masking(true);
                }}
              >
                Add black mask
              </Button>
            ) : (
              <>
                {toggle("Edit mask points", mask, masking)}
                <Button
                  disabled={item.mask.length >= 12}
                  onClick={() => {
                    const a = item.mask[0],
                      b = item.mask[item.mask.length - 1];
                    patch({ mask: [...item.mask, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]] });
                    masking(true);
                  }}
                >
                  Add mask point
                </Button>
                <Button
                  onClick={() =>
                    patch({ mask: item.mask.length <= 3 ? [] : item.mask.slice(0, -1) })
                  }
                >
                  Remove last point
                </Button>
                <Button onClick={() => patch({ mask: [] })}>Remove mask</Button>
              </>
            )}
          </Disclosure>
          <Disclosure label="Camera alignment">
            <Camera
              output={output}
              apply={(corners) => {
                map.edit(
                  list.map((p, j) => (i === j ? { ...p, corners } : p)),
                  false,
                  true,
                  true,
                );
                masking(false);
              }}
            />
          </Disclosure>
        </>
      )}
      {error && <p role="status">{error}</p>}
      {map.temporary && <p>Temporary agent map. Save only if you want to replace your map.</p>}
      <div className={s.buttons}>
        <Button onClick={() => map.keep()}>Save map on device</Button>
        <Button onClick={() => map.restore()}>Restore my map</Button>
      </div>
      {toggle("Include map in set file", map.include, (v) => {
        map.include = v;
      })}
      {map.note && <p>{map.note}</p>}
    </div>
  );
}
