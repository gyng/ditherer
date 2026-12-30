export default [
  ["K-means", { k: 4, sampleRate: 2, colorSpace: "RGB", seed: 78 }],
  ["K-means", { k: 12, sampleRate: 3, colorSpace: "LAB", iterations: 7, seed: 123 }],
  ["Median Cut", { sampleRate: 3, levels: 7, adaptMode: "AVERAGE", colorMode: "LAB" }],
  ["Median Cut", { sampleRate: 1, levels: 5, adaptMode: "FIRST" }],
  ["Octree Quantize", { sampleRate: 3, levels: 2, reduceMode: "MERGE" }],
  ["Octree Quantize", { sampleRate: 1, levels: 32, reduceMode: "POPULARITY" }],
  // A dense RGB palette exposes equidistant swatches on the benchmark ramp.
  ["Octree Quantize", { sampleRate: 1, levels: 64 }],
];
