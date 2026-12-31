import { plural, t } from "@src/i18n";
import { hexOf, inksOf, spotPlates, type Rgb } from "./separations";
type Picture = Pick<ImageData, "width" | "height" | "data">;
const pack = ([r, g, b]: number[]) => (r << 16) | (g << 8) | b;
export function inspectColors({ data }: Picture, target?: number[][]) {
  const allowed = target && new Set(target.map(pack));
  const histogram = Array<number>(32).fill(0);
  let low = 0,
    high = 0;
  let visible = 0,
    outside = 0;
  // Switch to dense storage only on high-color photographs.
  const sparse = new Map<number, number>();
  let dense: Uint32Array | undefined;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    visible++;
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2];
    if (Math.min(r, g, b) === 0) low++;
    if (Math.max(r, g, b) === 255) high++;
    histogram[(54 * r + 183 * g + 19 * b) >> 11]++;
    const c = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    if (allowed && !allowed.has(c)) outside++;
    if (dense) dense[c]++;
    else {
      sparse.set(c, (sparse.get(c) ?? 0) + 1);
      if (sparse.size > 131072) {
        dense = new Uint32Array(1 << 24);
        for (const [k, v] of sparse) dense[k] = v;
        sparse.clear();
      }
    }
  }
  let total = 0;
  const top: [number, number][] = [];
  function add(c: number, n: number) {
    total++;
    if (top.length === 64 && n <= top[63][1]) return;
    let i = top.length;
    while (i && top[i - 1][1] < n) i--;
    top.splice(i, 0, [c, n]);
    if (top.length > 64) top.pop();
  }
  if (dense) {
    for (let i = 0; i < dense.length; i++) if (dense[i]) add(i, dense[i]);
  } else for (const [c, n] of sparse) add(c, n);
  return {
    total,
    visible,
    low,
    high,
    histogram,
    outside,
    rows: top.map(([c, count]) => ({
      hex: "#" + c.toString(16).padStart(6, "0"),
      count,
      off: allowed && !allowed.has(c),
    })),
  };
}
const symbols = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function chart(picture: Picture, limit: number) {
  const { width, height, data } = picture;
  const solid = new Uint8ClampedArray(data.length);
  let length = 0;
  for (let i = 0; i < data.length; i += 4)
    if (data[i + 3] >= 128) {
      solid.set(data.subarray(i, i + 4), length);
      length += 4;
    }
  const sample = { data: solid.subarray(0, length), width: length / 4, height: 1 };
  const inks: Rgb[] = length ? inksOf(sample, Math.min(symbols.length, limit)) : [];
  const plates = spotPlates(sample, inks);
  const counts = inks.map(() => 0);
  let next = 0;
  const cells = Array.from({ length: width * height }, (_, i) => {
    if (data[4 * i + 3] < 128) return "";
    const at = plates.findIndex((p) => p.ink[next]);
    next++;
    counts[at]++;
    return symbols[at];
  });
  return {
    width,
    height,
    cells,
    key: inks
      .map((color, i) => ({ symbol: symbols[i], hex: "#" + hexOf(color), count: counts[i] }))
      .filter((k) => k.count),
  };
}
export function printChart(
  { width, height, key, cells }: ReturnType<typeof chart>,
  unit: "Stitches" | "Beads" | "Tiles",
) {
  const name = t(unit === "Tiles" ? "Tiles##of a printed pattern" : unit);
  const pages: string[] = [];
  for (let y = 0; y < height; y += 50)
    for (let x = 0; x < width; x += 40) {
      const cols = Math.min(40, width - x),
        rows = Math.min(50, height - y);
      let table = "<table><tr><th></th>";
      for (let i = 1; i <= cols; i++)
        table += "<th>" + (i === 1 || i % 5 === 0 ? x + i : "") + "</th>";
      for (let j = 0; j < rows; j++) {
        table += "</tr><tr><th>" + (y + j + 1) + "</th>";
        for (let i = 0; i < cols; i++) table += "<td>" + cells[(y + j) * width + x + i] + "</td>";
      }
      pages.push(
        `<section><h2>${name} · ${t("Sheet {n}", { n: pages.length + 1 })}</h2>${t("Columns {columns} · Rows {rows}", { columns: `${x + 1}–${x + cols}`, rows: `${y + 1}–${y + rows}` })}${table}</tr></table></section>`,
      );
    }
  return `<!doctype html><meta charset="utf-8"><title>Ditherer · ${name}</title><style>
 @page{margin:12mm}body{font:14px system-ui;color:#111}section{break-before:page;margin:0 auto;width:179mm}table{border-collapse:collapse;table-layout:fixed;margin-top:5mm}td,th{box-sizing:border-box;width:4.25mm;height:4.25mm;border:1px solid #aaa;padding:0;text-align:center;font:10px monospace}th{border:0;font-size:8px}td:nth-child(10n+1){border-right:2px solid}tr:nth-child(10n+1) td{border-bottom:2px solid}ul{columns:2;list-style:none;padding:0}li{line-height:9mm}svg{vertical-align:middle;margin-right:3mm}</style>
 <h1>${name} · ${width} × ${height}</h1><p>${[t("{total} in all", { total: key.reduce((s, k) => s + k.count, 0) }), plural(pages.length, "{count} sheet", "{count} sheets"), t("Leave empty squares blank. Read sheets left to right, then down.")].join(" · ")}</p>
 <ul>${key.map((k) => `<li><svg width="24" height="24"><rect width="24" height="24" stroke="black" fill="${k.hex}"/></svg><b>${k.symbol}</b>　${k.hex} × ${k.count}</li>`).join("")}</ul>${pages.join("")}`;
}
