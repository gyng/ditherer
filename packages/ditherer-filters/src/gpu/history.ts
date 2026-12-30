export type FrameHistory = {
  id: string;
  needsInput: boolean;
  inputOnly?: boolean;
  input: ArrayBuffer | undefined;
  output: ArrayBuffer | undefined;
};

// GPU slots are a cache, never a substitute for the committed frames.
// Check both inputs on every reuse, including after a seek or failed render.
type Slot = { buffer: GPUBuffer; input?: Uint32Array; output: Uint32Array };
const capacity = 32 * 1024 * 1024;
function same(saved: Uint32Array | undefined, given: ArrayBuffer | undefined) {
  if (!given || !saved || saved.byteLength !== given.byteLength) return false;
  const other = new Uint32Array(given);
  for (let i = 0; i < other.length; i++) if (other[i] !== saved[i]) return false;
  return true;
}

export class FrameCache {
  private slots = new Map<string, Slot>();
  private bytes = 0;
  private remove(id: string) {
    const old = this.slots.get(id);
    if (old) {
      this.slots.delete(id);
      this.bytes -= old.buffer.size;
    }
    return old;
  }
  // Reserve a matching buffer for exclusive use until this request ends.
  borrow(h: FrameHistory, bytes: number) {
    const entry = this.slots.get(h.id);
    if (
      entry &&
      entry.buffer.size === bytes &&
      // The output starts one frame later when the shader also reads input.
      !!entry.input === h.needsInput &&
      same(entry.output, h.output) &&
      (!h.needsInput || same(entry.input, h.input))
    )
      return this.remove(h.id)?.buffer;
    return undefined;
  }
  save(id: string, buffer: GPUBuffer, output: ArrayBuffer, input?: ArrayBuffer) {
    if (buffer.size > capacity) return false;
    this.remove(id)?.buffer.destroy();
    while (this.bytes + buffer.size > capacity || this.slots.size >= 16)
      this.remove(this.slots.keys().next().value!)?.buffer.destroy();
    this.slots.set(id, {
      buffer,
      output: new Uint32Array(output.slice(0)),
      ...(input ? { input: new Uint32Array(input.slice(0)) } : {}),
    });
    this.bytes += buffer.size;
    return true;
  }
}
