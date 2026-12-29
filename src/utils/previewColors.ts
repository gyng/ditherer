import { useContext, useMemo } from "react";
import { CalmFilterContext, type FilterState } from "context/filterContextValue";

export type PreviewColors = Pick<
  FilterState,
  "convertGrayscale" | "linearize" | "webglAcceleration" | "wasmAcceleration"
>;
export function previewColors({
  convertGrayscale,
  linearize,
  webglAcceleration,
  wasmAcceleration,
}: PreviewColors): PreviewColors {
  return { convertGrayscale, linearize, webglAcceleration, wasmAcceleration };
}

// A change of processing settings starts a fresh preview. A video frame does not.
export function usePreviewColors(saved?: Partial<PreviewColors>) {
  const state = useContext(CalmFilterContext)?.state;
  const convertGrayscale = saved?.convertGrayscale ?? state?.convertGrayscale ?? false;
  const linearize = saved?.linearize ?? state?.linearize ?? true;
  const webglAcceleration = saved?.webglAcceleration ?? state?.webglAcceleration ?? true;
  const wasmAcceleration = saved?.wasmAcceleration ?? state?.wasmAcceleration ?? true;
  return useMemo(
    () => ({ convertGrayscale, linearize, webglAcceleration, wasmAcceleration }),
    [convertGrayscale, linearize, webglAcceleration, wasmAcceleration],
  );
}
