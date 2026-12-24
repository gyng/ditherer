import { useCallback, useEffect, useRef } from "react";

type Wanted = { frame: HTMLCanvasElement; type: string; quality: number };

const encode = ({ frame, type, quality }: Wanted) =>
  new Promise<Blob | null>((resolve) => frame.toBlob(resolve, type, quality));

/**
 * Shows a picture the way a format that loses detail will save it. A playing video asks for
 * more than can be made, so only the newest is, one at a time.
 */
export const useSavedPreview = (show: (picture: ImageBitmap) => void) => {
  const wantedRef = useRef<Wanted | null>(null);
  const busyRef = useRef(false);
  /** Counts the times that everything asked for so far was dropped. */
  const dropsRef = useRef(0);
  const showRef = useRef(show);
  showRef.current = show;

  /** Something else is shown now, so one that is still being made comes too late. */
  const dropSaved = useCallback(() => {
    dropsRef.current += 1;
    wantedRef.current = null;
  }, []);
  useEffect(() => dropSaved, [dropSaved]);

  const showSaved = useCallback(async (frame: HTMLCanvasElement, type: string, quality: number) => {
    wantedRef.current = { frame, type, quality };
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      while (wantedRef.current) {
        const wanted: Wanted = wantedRef.current;
        const drops = dropsRef.current;
        wantedRef.current = null;
        const blob = await encode(wanted);
        if (!blob || drops !== dropsRef.current) continue;
        const picture = await createImageBitmap(blob);
        if (drops === dropsRef.current) showRef.current(picture);
        picture.close();
      }
    } catch {
      // The picture before it stays.
    } finally {
      busyRef.current = false;
    }
  }, []);

  return { showSaved, dropSaved };
};
