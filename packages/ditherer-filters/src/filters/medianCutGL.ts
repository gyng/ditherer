import { renderAdaptivePaletteGL } from "../utils/adaptivePaletteGL";

export { glAvailable as medianCutGLAvailable } from "../gl/index";

// Median Cut has a 32-color contract. The shared shader also serves
// Octree Quantize, whose larger palette should not change this limit.
export const MAX_PALETTE = 32;
export const renderMedianCutGL: typeof renderAdaptivePaletteGL = (source, width, height, colors) =>
  colors.length <= MAX_PALETTE ? renderAdaptivePaletteGL(source, width, height, colors) : null;
