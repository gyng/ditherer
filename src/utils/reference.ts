// Cumulative histogram matching, sampled at 33 positions for small saved looks.
function histogram(data: Uint8ClampedArray) {
  const bins = [new Float64Array(256), new Float64Array(256), new Float64Array(256)];
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    const weight = data[i + 3];
    total += weight;
    for (let c = 0; c < 3; c++) bins[c][data[i + c]] += weight;
  }
  if (!total) throw new Error("Choose a picture with visible colors.");
  for (const channel of bins) {
    let count = 0;
    for (let i = 0; i < 256; i++) {
      count += channel[i];
      channel[i] = count / total;
    }
  }
  return bins;
}
export function matchReference(source: Uint8ClampedArray, target: Uint8ClampedArray) {
  const input = histogram(source),
    output = histogram(target);
  return JSON.stringify(
    input.map((channel, c) => {
      let y = 0;
      return Array.from({ length: 33 }, (_, i) => {
        const amount = channel[Math.min(255, i * 8)];
        while (y < 255 && output[c][y] < amount) y++;
        return y;
      });
    }),
  );
}
export function sample(source: CanvasImageSource & { width: number; height: number }) {
  const canvas = document.createElement("canvas");
  const ratio = Math.min(1, 512 / Math.max(source.width, source.height));
  canvas.width = Math.max(1, Math.round(source.width * ratio));
  canvas.height = Math.max(1, Math.round(source.height * ratio));
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}
