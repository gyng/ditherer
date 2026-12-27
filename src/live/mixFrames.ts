type Size = { width: number; height: number };

// No extra deck or mix surface larger than one HD frame, including portrait.
export function boundedSize(width: number, height: number): Size {
  const scale = Math.min(
    1,
    1920 / Math.max(width, height),
    Math.sqrt((1920 * 1080) / (width * height)),
  );
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
}

export function mixSize(a: Size, b: Size, screen?: Size): Size {
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  if (!screen?.width || !screen.height) return boundedSize(width, height);
  // Use the output's aspect, omitting bars shared by both pictures. CSS
  // object-fit:contain puts those bars back outside the canvas.
  const x = a.width / a.height,
    y = b.width / b.height;
  const aspect = Math.max(Math.min(x, y), Math.min(Math.max(x, y), screen.width / screen.height));
  return boundedSize(Math.max(width, height * aspect), Math.max(height, width / aspect));
}

export function fit(source: Size, frame: Size) {
  const scale = Math.min(frame.width / source.width, frame.height / source.height);
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  return {
    width,
    height,
    x: Math.floor((frame.width - width) / 2),
    y: Math.floor((frame.height - height) / 2),
  };
}

export function fitInto(
  to: HTMLCanvasElement,
  source: HTMLCanvasElement,
  frame: Size,
  read = false,
) {
  if (to.width !== frame.width) to.width = frame.width;
  if (to.height !== frame.height) to.height = frame.height;
  const ctx = to.getContext("2d", { willReadFrequently: read })!;
  const { x, y, width, height } = fit(source, frame);
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, to.width, to.height);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(source, x, y, width, height);
  return ctx;
}
