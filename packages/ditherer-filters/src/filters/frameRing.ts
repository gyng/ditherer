import { opaqueRGBA } from "../utils/opaque";
import { getExistingGLCtx } from "../gl/index";
import { createEntryState } from "../utils/entryState";

export type RingEffect =
  | "Slit Scan"
  | "Time-warp Displacement"
  | "Time Median"
  | "Long Exposure"
  | "POV Bands"
  | "Time Mosaic"
  | "Chronophotography";
const coverage = new WeakMap<ArrayBuffer, boolean>();
export function frameDepth(
  kind: "Slit Scan" | "Time-warp Displacement" | "POV Bands",
  w: number,
  h: number,
  value: number,
) {
  const maxBytes = (kind === "POV Bands" ? 40 : kind === "Slit Scan" ? 128 : 256) * 1024 * 1024;
  const max = Math.max(2, Math.floor(maxBytes / (4 * w * h)));
  if (!Number.isFinite(value)) return 2;
  return Math.min(max, Math.max(2, Math.round(value)));
}

type Ring = {
  entry: string | undefined;
  size: string;
  serial: number;
  elapsed: number;
  newest: number;
  count: number;
  frame: number;
  tex?: WebGLTexture;
  // GL-only frames remain in their texture until another renderer needs them.
  pixels: (ArrayBuffer | undefined)[];
  releaseGPU?: () => void;
  glFrames?: number;
};

function releaseTexture(ring: Ring) {
  if (ring.tex) {
    getExistingGLCtx()?.gl.deleteTexture(ring.tex);
    delete ring.tex;
  }
}
function dispose(ring: Ring | undefined) {
  if (ring) {
    releaseTexture(ring);
    ring.releaseGPU?.();
  }
}
const stateOf = createEntryState<{ current?: Ring }>(
  () => ({}),
  (s) => dispose(s.current),
);

// Call only after a successful draw in a mode that no longer uses the ring.
export function clearFrameRing(kind: RingEffect, place: number, entry?: string) {
  const holder = stateOf({ _chainIndex: place });
  const ring = holder.current;
  if (!ring || ring.entry !== entry || !ring.size.startsWith(`${kind}:`)) return;
  delete holder.current;
  dispose(ring);
}

// While comparing renderers the exact source of a successful canvas draw
// is already in memory. Keep a copy for its next comparison instead of
// forcing a full texture readback on every sample. Never update a frame
// that was replaced while an asynchronous result was in flight.
export function cacheFrameSource(
  kind: string,
  w: number,
  h: number,
  frame: number,
  place: number,
  source: ArrayBuffer,
  entry?: string,
) {
  const holder = stateOf({ _chainIndex: place });
  const ring = holder.current;
  if (
    !ring ||
    ring.entry !== entry ||
    ring.elapsed !== 0 ||
    ring.frame !== frame ||
    !ring.size.startsWith(`${kind}:${w}x${h}x`) ||
    ring.pixels[ring.newest]
  )
    return;
  const serial = ring.serial;
  return () => {
    if (
      holder.current === ring &&
      ring.serial === serial &&
      source.byteLength === 4 * w * h &&
      !ring.pixels[ring.newest]
    ) {
      ring.pixels[ring.newest] = source.slice(0);
    }
  };
}

function readLayer(ring: Ring, slot: number, w: number, h: number) {
  const gl = getExistingGLCtx()?.gl;
  if (!ring.tex || !gl || gl.isContextLost()) return null;
  const fbo = gl.createFramebuffer();
  if (!fbo) return null;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  try {
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, ring.tex, 0, slot);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
    const bytes = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    if (gl.isContextLost()) return null;
    const row = new Uint32Array(w);
    const pixels = new Uint32Array(bytes.buffer);
    for (let y = 0; y < Math.floor(h / 2); y++) {
      const a = w * y,
        b = w * (h - 1 - y);
      row.set(pixels.subarray(a, a + w));
      pixels.copyWithin(a, b, b + w);
      pixels.set(row, b);
    }
    return bytes.buffer;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
  }
}

// A seek, resize or change to the number of slices starts a new scan.
// Drawing the same frame twice replaces its slice. A failed trial never
// changes the committed head, including when it used a different size.
export function frameTurn(
  kind: RingEffect,
  w: number,
  h: number,
  depth: number,
  frame: number,
  place: number,
  interval = 1,
  entry?: string,
) {
  const holder = stateOf({ _chainIndex: place });
  const old = holder.current;
  const size = `${kind}:${w}x${h}x${depth}x${interval}`;
  const ring: Ring =
    old && old.entry === entry && old.size === size && frame !== 0 && frame >= old.frame
      ? old
      : { entry, size, elapsed: 0, serial: 0, frame: -1, newest: -1, count: 0, pixels: [] };
  const repeat = frame === ring.frame && ring.count > 0;
  const elapsed = ring.count ? (ring.elapsed + Number(!repeat)) % interval : 0;
  const capture = elapsed === 0;
  const append = Number(capture && !repeat);
  const newest = (ring.newest + append) % depth;
  const count = Math.min(depth, ring.count + append);
  // A held exposure samples the most recent capture too. On a capture
  // the newest slot is supplied directly by the incoming picture.
  const slots = Array.from(
    { length: count - Number(capture) },
    (_, i) => (newest + depth - Number(capture) - i) % depth,
  );
  return {
    ring,
    newest,
    count,
    slots,
    capture,
    active: () => holder.current === ring,
    read(requireOpaque = false) {
      const history: { slot: number; pixels: ArrayBuffer }[] = [];
      for (const slot of slots) {
        const pixels = ring.pixels[slot] ?? readLayer(ring, slot, w, h);
        if (!pixels) return null;
        if (requireOpaque) {
          const opaque = coverage.get(pixels) ?? opaqueRGBA(pixels);
          coverage.set(pixels, opaque);
          if (!opaque) return null;
        }
        ring.pixels[slot] = pixels;
        history.push({ slot, pixels });
      }
      return history;
    },
    commit(pixels?: ArrayBuffer) {
      if (old !== ring) dispose(old);
      if (capture) ring.pixels[newest] = pixels;
      ring.elapsed = elapsed;
      ring.newest = newest;
      ring.count = count;
      ring.frame = frame;
      ring.serial++;
      if (pixels) {
        releaseTexture(ring);
        ring.glFrames = 0;
      } else if (ring.releaseGPU) {
        // Preserve an allocation across an occasional reference draw, but
        // release it when playback has settled on the GL texture array.
        ring.glFrames = (ring.glFrames ?? 0) + 1;
        if (ring.glFrames >= 3) {
          ring.releaseGPU();
          delete ring.releaseGPU;
        }
      }
      holder.current = ring;
    },
  };
}

export function updateFrameTexture(
  gl: WebGL2RenderingContext,
  turn: ReturnType<typeof frameTurn>,
  input: TexImageSource,
  W: number,
  H: number,
  depth: number,
) {
  const { ring, newest: layer } = turn;
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  if (!ring.tex) {
    const texture = gl.createTexture();
    if (!texture) return null;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      gl.RGBA8,
      W,
      H,
      depth,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    if (turn.slots.length) {
      // WebGL disallows FLIP_Y when a typed array populates a texture
      // layer. Copy the rows ourselves once when leaving compute.
      const data = new Uint32Array(W * H);
      const bytes = new Uint8Array(data.buffer);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      try {
        for (const slot of turn.slots) {
          const pixels = ring.pixels[slot];
          if (!pixels) continue;
          const src = new Uint32Array(pixels);
          for (let y = 0; y < H; y++) data.set(src.subarray(y * W, (y + 1) * W), (H - 1 - y) * W);
          gl.texSubImage3D(
            gl.TEXTURE_2D_ARRAY,
            0,
            0,
            0,
            slot,
            W,
            H,
            1,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            bytes,
          );
        }
      } finally {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      }
    }
    ring.tex = texture;
  }
  const tex = ring.tex;
  if (!turn.capture) return tex;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  gl.texSubImage3D(
    gl.TEXTURE_2D_ARRAY,
    0,
    0,
    0,
    layer,
    W,
    H,
    1,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    input as TexImageSource,
  );

  return tex;
}
