import type { FilterState } from "context/filterContextValue";
import { frameNow } from "utils/frames";

type CommittedPicture = {
  state: FilterState;
  input: HTMLCanvasElement | null;
  filterError: string | null | undefined;
};

/** Reopening restores the source and then the saved settings. Even a picture
 * with the same size and filters as the last one needs its own completed pass. */
export async function projectResult(
  before: FilterState,
  read: () => CommittedPicture,
  render: (input: HTMLCanvasElement) => void,
  capture: () => Promise<Blob>,
  cancelled: () => boolean,
) {
  const deadline = performance.now() + 30_000;
  let retryAt = 0,
    delay = 500;
  while (!cancelled()) {
    const { state: s, input, filterError } = read();
    const image = s.inputImage;
    const now = performance.now();
    if (
      input &&
      image &&
      image !== before.inputImage &&
      (!s.video || s.video !== before.video) &&
      s.chain !== before.chain &&
      !s.layersDraft &&
      !s.areaDraft &&
      input.width === Math.max(1, Math.floor(image.width * s.scale)) &&
      input.height === Math.max(1, Math.floor(image.height * s.scale))
    ) {
      if (filterError) throw new Error(filterError);
      if (
        s.outputImage &&
        !s.outputReduced &&
        s.outputFrameToken === s.inputFrameToken &&
        s.outputChain === s.chain &&
        s.outputLayers === s.layers &&
        s.outputFrame === frameNow(s)
      ) {
        // Snapshot now, before any other picture can reach the mounted canvas.
        return capture();
      }
      // The runner coalesces requests during a slow pass. A stale or lost
      // result must not require another animation frame to restart the work.
      if (now < deadline && now >= retryAt) {
        render(input);
        retryAt = now + delay;
        delay = Math.min(4000, delay * 2);
      }
    }
    if (now >= deadline) throw new Error("Timed out waiting for the restored picture");
    await new Promise((resolve) => setTimeout(resolve, 32));
  }
  return null;
}
