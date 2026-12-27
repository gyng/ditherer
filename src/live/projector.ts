import { surface, readLayout, readSurfaces, type Layout, type Surface } from "./projection";
import { Warp, type Sources } from "./warp";

type Target = Omit<Layout, "surfaces">;
const key = "ditherer.live.projection";
export function sameTarget(a: Target | null, b: Target | null) {
  return !!a && !!b && a.width === b.width && a.height === b.height && a.display === b.display;
}
export function outline(ctx: CanvasRenderingContext2D, layers: Surface[]) {
  const { width, height } = ctx.canvas;
  for (const s of layers) {
    if (!s.on) continue;
    ctx.beginPath();
    for (const [x, y] of s.corners) ctx.lineTo(x * width, y * height);
    ctx.closePath();
    for (const [x, y] of s.corners) {
      ctx.moveTo(x * width - 14, y * height);
      ctx.lineTo(x * width + 14, y * height);
      ctx.moveTo(x * width, y * height - 14);
      ctx.lineTo(x * width, y * height + 14);
    }
    ctx.strokeStyle = "black";
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = "white";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}
export class Projector {
  layout: Layout | null = null;
  personal: Layout | null = null;
  temporary = false;
  guides = false;
  include = false;
  error = "";
  note = "";
  private armed = false;
  private history: { layout: Layout | null; armed: boolean }[] = [];
  private gpu: Warp | null = null;
  private guideCanvas: HTMLCanvasElement | null = null;
  pattern: HTMLCanvasElement | null = null;
  scan: AbortController | null = null;
  constructor(
    private screen: () => Target | null,
    readonly refresh: () => void,
  ) {
    try {
      const data = localStorage.getItem(key);
      if (data) this.layout = this.personal = readLayout(JSON.parse(data));
    } catch {
      this.note = "Could not read the saved map. Save a set file to keep edits.";
    }
  }
  get target() {
    return this.screen();
  }
  get layers() {
    return this.layout?.surfaces ?? [];
  }
  get active() {
    return !!this.layers.length && this.armed && sameTarget(this.layout, this.target);
  }
  get warning() {
    if (this.error) return this.error;
    if (!this.layers.length) return "";
    if (!this.target) return "Open the output window for mapping.";
    if (!sameTarget(this.layout, this.target))
      return "Different display or output size. Check alignment before using this map.";
    return this.armed ? "" : "Confirm this display before using this map.";
  }
  get textures() {
    return this.gpu?.textures ?? 0;
  }
  add() {
    if (!this.scan && this.layers.length < 6) this.edit([...this.layers, surface()]);
  }
  edit(raw: unknown, temporary = false, remember = true, confirm = false) {
    const surfaces = readSurfaces(raw);
    const target = this.target;
    if (temporary && !target) throw new Error("Ask the person to open the output window first.");
    if (this.scan) throw new Error("Finish the camera scan first.");
    if (remember)
      this.history = [...this.history.slice(-29), { layout: this.layout, armed: this.armed }];
    const useTarget = !!target && (confirm || temporary || !this.layers.length || this.active);
    this.layout = {
      ...((useTarget ? target : null) ??
        this.layout ?? { width: 1920, height: 1080, display: "draft" }),
      surfaces,
    };
    this.temporary ||= temporary;
    this.armed = useTarget && !!surfaces.length;
    this.note = "";
    this.error = "";
    if (!surfaces.length) this.release();
    this.refresh();
  }
  get canUndo() {
    return !!this.history.length;
  }
  undo() {
    if (!this.history.length || this.scan) return;
    const prior = this.history.pop()!;
    this.layout = prior.layout;
    this.armed = prior.armed && sameTarget(this.layout, this.target);
    if (!this.layers.length) this.release();
    this.error = "";
    this.refresh();
  }
  keep() {
    try {
      if (this.layers.length) localStorage.setItem(key, JSON.stringify(this.layout));
      else localStorage.removeItem(key);
      this.personal = this.layout;
      this.temporary = false;
      this.note = "Map saved on this device.";
    } catch {
      this.note = "Cannot save here. Include the map in a set file.";
    }
  }
  load(layout: Layout | null) {
    this.detach();
    this.history = [];
    this.layout = layout;
    this.temporary = false;
    this.refresh();
  }
  restore() {
    this.load(this.personal);
    this.armed = !!this.layers.length && sameTarget(this.layout, this.target);
    this.refresh();
  }
  private release() {
    this.gpu?.dispose();
    this.gpu = null;
    this.guideCanvas = null;
    this.guides = false;
  }
  detach() {
    this.scan?.abort();
    this.pattern = null;
    this.armed = false;
    this.error = "";
    this.release();
  }
  checkScreen() {
    if (this.armed && !sameTarget(this.layout, this.target)) {
      this.detach();
      this.refresh();
    }
  }
  render(images: Sources, safe: boolean) {
    if (!this.active) return images.program;
    if (!this.gpu) {
      try {
        this.gpu = new Warp();
      } catch (error) {
        this.armed = false;
        this.error =
          error instanceof Error ? error.message : "WebGL2 unavailable. Using flat output.";
        return images.program;
      }
    }
    const gpu = this.gpu;
    const image = gpu.draw(this.layout!, this.layers, images);
    this.error = "";
    if (!this.guides || safe) return image;
    const c = (this.guideCanvas ??= document.createElement("canvas"));
    if (c.width !== image.width) c.width = image.width;
    if (c.height !== image.height) c.height = image.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    outline(ctx, this.layers);
    return c;
  }
  dispose() {
    this.detach();
    this.history = [];
  }
}
